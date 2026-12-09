begin;

alter table public.damages
  add column if not exists lot_allocations jsonb not null default '[]'::jsonb;
alter table public.stock_counts
  add column if not exists lot_allocations jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='damages_lot_allocations_array_check' and conrelid='public.damages'::regclass) then
    alter table public.damages add constraint damages_lot_allocations_array_check
      check (jsonb_typeof(lot_allocations) = 'array') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname='stock_counts_lot_allocations_array_check' and conrelid='public.stock_counts'::regclass) then
    alter table public.stock_counts add constraint stock_counts_lot_allocations_array_check
      check (jsonb_typeof(lot_allocations) = 'array') not valid;
  end if;
end;
$$;

create index if not exists sale_lines_lot_allocations_gin_idx
  on public.sale_lines using gin (lot_allocations jsonb_path_ops);
create index if not exists sale_return_lines_lot_allocations_gin_idx
  on public.sale_return_lines using gin (lot_allocations jsonb_path_ops);
create index if not exists damages_lot_allocations_gin_idx
  on public.damages using gin (lot_allocations jsonb_path_ops);
create index if not exists stock_counts_lot_allocations_gin_idx
  on public.stock_counts using gin (lot_allocations jsonb_path_ops);

create or replace function public.assert_inventory_lot_allocations(
  p_store_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_allocations jsonb,
  p_max_quantity bigint,
  p_exclude_damage_id uuid default null,
  p_exclude_count_id uuid default null
) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_item jsonb;
  v_purchase_id uuid;
  v_purchase_line_id uuid;
  v_quantity bigint;
  v_line_quantity bigint;
  v_sold bigint;
  v_customer_returns bigint;
  v_supplier_returns bigint;
  v_damage_used bigint;
  v_count_used bigint;
  v_total bigint := 0;
  v_seen uuid[] := '{}';
begin
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' or p_max_quantity < 0 then
    raise exception 'invalid_inventory_lot_allocations';
  end if;

  for v_item in select value from jsonb_array_elements(p_allocations)
  loop
    if jsonb_typeof(v_item) <> 'object'
       or coalesce(v_item->>'purchase_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(v_item->>'purchase_line_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(v_item->>'quantity','') !~ '^[1-9][0-9]*$' then
      raise exception 'invalid_inventory_lot_allocation_item';
    end if;
    v_purchase_id := (v_item->>'purchase_id')::uuid;
    v_purchase_line_id := (v_item->>'purchase_line_id')::uuid;
    v_quantity := (v_item->>'quantity')::bigint;
    if v_purchase_line_id = any(v_seen) then raise exception 'duplicate_inventory_lot_allocation'; end if;
    v_seen := array_append(v_seen, v_purchase_line_id);

    select pl.quantity into v_line_quantity
    from public.purchase_lines pl
    join public.purchases p on p.id=pl.purchase_id and p.store_id=pl.store_id
    where pl.id=v_purchase_line_id and pl.purchase_id=v_purchase_id
      and pl.store_id=p_store_id and pl.product_id=p_product_id
      and pl.variant_id is not distinct from p_variant_id
      and p.status='confirmed'
    for update of pl;
    if not found then raise exception 'inventory_lot_reference_mismatch'; end if;

    select coalesce(sum((a.item->>'quantity')::bigint),0) into v_sold
    from public.sale_lines sl
    join public.sales s on s.id=sl.sale_id and s.store_id=sl.store_id
    cross join lateral jsonb_array_elements(coalesce(sl.lot_allocations,'[]'::jsonb)) a(item)
    where s.status='confirmed'
      and sl.lot_allocations @> jsonb_build_array(jsonb_build_object('purchase_line_id',v_purchase_line_id::text))
      and (a.item->>'purchase_line_id')::uuid=v_purchase_line_id;

    select coalesce(sum((a.item->>'quantity')::bigint),0) into v_customer_returns
    from public.sale_return_lines srl cross join lateral jsonb_array_elements(coalesce(srl.lot_allocations,'[]'::jsonb)) a(item)
    where srl.lot_allocations @> jsonb_build_array(jsonb_build_object('purchase_line_id',v_purchase_line_id::text))
      and (a.item->>'purchase_line_id')::uuid=v_purchase_line_id;

    select coalesce(sum(prl.quantity),0) into v_supplier_returns
    from public.purchase_return_lines prl where prl.purchase_line_id=v_purchase_line_id;

    select coalesce(sum((a.item->>'quantity')::bigint),0) into v_damage_used
    from public.damages d cross join lateral jsonb_array_elements(coalesce(d.lot_allocations,'[]'::jsonb)) a(item)
    where d.id is distinct from p_exclude_damage_id
      and d.lot_allocations @> jsonb_build_array(jsonb_build_object('purchase_line_id',v_purchase_line_id::text))
      and (a.item->>'purchase_line_id')::uuid=v_purchase_line_id;

    select coalesce(sum((a.item->>'quantity')::bigint),0) into v_count_used
    from public.stock_counts sc cross join lateral jsonb_array_elements(coalesce(sc.lot_allocations,'[]'::jsonb)) a(item)
    where sc.difference < 0 and sc.id is distinct from p_exclude_count_id
      and sc.lot_allocations @> jsonb_build_array(jsonb_build_object('purchase_line_id',v_purchase_line_id::text))
      and (a.item->>'purchase_line_id')::uuid=v_purchase_line_id;

    if v_line_quantity - v_sold + v_customer_returns - v_supplier_returns - v_damage_used - v_count_used < v_quantity then
      raise exception 'inventory_lot_quantity_exceeded';
    end if;
    v_total := v_total + v_quantity;
    if v_total > p_max_quantity then raise exception 'inventory_lot_allocation_exceeds_adjustment'; end if;
  end loop;
end;
$function$;

-- Add overloads rather than replacing the established RPC signatures. Existing
-- clients continue to work; the updated worker supplies the additional JSONB arg.
create or replace function public.apply_inventory_damage_sync_event(
  p_store_id uuid,p_local_damage_id uuid,p_local_stock_movement_id uuid,
  p_local_product_id uuid,p_date_key date,p_quantity bigint,p_expected_cost bigint,
  p_note text,p_event_key text,p_lot_allocations jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare v_result jsonb; v_remote_id uuid; v_product_id uuid; v_existing_allocations jsonb;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  select remote_entity_id into v_remote_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='damage' and local_entity_id=p_local_damage_id;
  if v_remote_id is not null then
    select lot_allocations into v_existing_allocations from public.damages where id=v_remote_id and store_id=p_store_id;
    if v_existing_allocations is distinct from p_lot_allocations then raise exception 'damage_lot_allocation_replay_conflict'; end if;
  end if;
  select remote_entity_id into v_product_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='product' and local_entity_id=p_local_product_id;
  if v_product_id is null then raise exception 'damage_product_not_synced'; end if;
  perform public.assert_inventory_lot_allocations(p_store_id,v_product_id,null,p_lot_allocations,p_quantity,v_remote_id,null);
  v_result := public.apply_inventory_damage_sync_event(
    p_store_id,p_local_damage_id,p_local_stock_movement_id,p_local_product_id,
    p_date_key,p_quantity,p_expected_cost,p_note,p_event_key
  );
  v_remote_id := (v_result->>'remoteId')::uuid;
  update public.damages set lot_allocations=p_lot_allocations
  where id=v_remote_id and store_id=p_store_id;
  if not found then raise exception 'damage_lot_allocation_persistence_failed'; end if;
  return v_result;
end;
$function$;

create or replace function public.apply_inventory_damage_variant_sync_event(
  p_store_id uuid,p_local_damage_id uuid,p_local_stock_movement_id uuid,
  p_local_product_id uuid,p_local_variant_id uuid,p_date_key date,p_quantity bigint,
  p_expected_cost bigint,p_note text,p_event_key text,p_lot_allocations jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare v_result jsonb; v_remote_id uuid; v_product_id uuid; v_variant_id uuid; v_existing_allocations jsonb;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  select remote_entity_id into v_remote_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='damage' and local_entity_id=p_local_damage_id;
  if v_remote_id is not null then
    select lot_allocations into v_existing_allocations from public.damages where id=v_remote_id and store_id=p_store_id;
    if v_existing_allocations is distinct from p_lot_allocations then raise exception 'variant_damage_lot_allocation_replay_conflict'; end if;
  end if;
  select remote_entity_id into v_product_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='product' and local_entity_id=p_local_product_id;
  select remote_entity_id into v_variant_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='productVariant' and local_entity_id=p_local_variant_id;
  if v_product_id is null or v_variant_id is null then raise exception 'damage_variant_not_synced'; end if;
  perform public.assert_inventory_lot_allocations(p_store_id,v_product_id,v_variant_id,p_lot_allocations,p_quantity,v_remote_id,null);
  v_result := public.apply_inventory_damage_variant_sync_event(
    p_store_id,p_local_damage_id,p_local_stock_movement_id,p_local_product_id,
    p_local_variant_id,p_date_key,p_quantity,p_expected_cost,p_note,p_event_key
  );
  v_remote_id := (v_result->>'remoteId')::uuid;
  update public.damages set lot_allocations=p_lot_allocations
  where id=v_remote_id and store_id=p_store_id;
  if not found then raise exception 'variant_damage_lot_allocation_persistence_failed'; end if;
  return v_result;
end;
$function$;

create or replace function public.apply_stock_count_sync_event(
  p_store_id uuid,p_local_count_id uuid,p_local_stock_movement_id uuid,
  p_local_product_id uuid,p_date_key date,p_actual_quantity bigint,
  p_expected_system_quantity bigint,p_expected_difference bigint,
  p_expected_cost_impact bigint,p_event_key text,p_note text,p_lot_allocations jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare v_result jsonb; v_remote_id uuid; v_product_id uuid; v_existing_allocations jsonb;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  select remote_entity_id into v_remote_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockCount' and local_entity_id=p_local_count_id;
  if v_remote_id is not null then
    select lot_allocations into v_existing_allocations from public.stock_counts where id=v_remote_id and store_id=p_store_id;
    if v_existing_allocations is distinct from p_lot_allocations then raise exception 'stock_count_lot_allocation_replay_conflict'; end if;
  end if;
  select remote_entity_id into v_product_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='product' and local_entity_id=p_local_product_id;
  if v_product_id is null then raise exception 'stock_count_product_not_synced'; end if;
  perform public.assert_inventory_lot_allocations(
    p_store_id,v_product_id,null,p_lot_allocations,greatest(0,-p_expected_difference),null,v_remote_id
  );
  if p_expected_difference >= 0 and jsonb_array_length(p_lot_allocations) <> 0 then
    raise exception 'positive_stock_count_cannot_consume_purchase_lots';
  end if;
  v_result := public.apply_stock_count_sync_event(
    p_store_id,p_local_count_id,p_local_stock_movement_id,p_local_product_id,p_date_key,
    p_actual_quantity,p_expected_system_quantity,p_expected_difference,p_expected_cost_impact,p_event_key,p_note
  );
  v_remote_id := (v_result->>'remoteId')::uuid;
  update public.stock_counts set lot_allocations=p_lot_allocations
  where id=v_remote_id and store_id=p_store_id;
  if not found then raise exception 'stock_count_lot_allocation_persistence_failed'; end if;
  return v_result;
end;
$function$;

create or replace function public.apply_stock_count_variant_sync_event(
  p_store_id uuid,p_local_count_id uuid,p_local_stock_movement_id uuid,
  p_local_product_id uuid,p_local_variant_id uuid,p_date_key date,
  p_actual_quantity bigint,p_expected_system_quantity bigint,p_expected_difference bigint,
  p_expected_cost_impact bigint,p_event_key text,p_note text,p_lot_allocations jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare v_result jsonb; v_remote_id uuid; v_product_id uuid; v_variant_id uuid; v_existing_allocations jsonb;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  select remote_entity_id into v_remote_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockCount' and local_entity_id=p_local_count_id;
  if v_remote_id is not null then
    select lot_allocations into v_existing_allocations from public.stock_counts where id=v_remote_id and store_id=p_store_id;
    if v_existing_allocations is distinct from p_lot_allocations then raise exception 'variant_stock_count_lot_allocation_replay_conflict'; end if;
  end if;
  select remote_entity_id into v_product_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='product' and local_entity_id=p_local_product_id;
  select remote_entity_id into v_variant_id from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='productVariant' and local_entity_id=p_local_variant_id;
  if v_product_id is null or v_variant_id is null then raise exception 'stock_count_variant_not_synced'; end if;
  perform public.assert_inventory_lot_allocations(
    p_store_id,v_product_id,v_variant_id,p_lot_allocations,greatest(0,-p_expected_difference),null,v_remote_id
  );
  if p_expected_difference >= 0 and jsonb_array_length(p_lot_allocations) <> 0 then
    raise exception 'positive_stock_count_cannot_consume_purchase_lots';
  end if;
  v_result := public.apply_stock_count_variant_sync_event(
    p_store_id,p_local_count_id,p_local_stock_movement_id,p_local_product_id,p_local_variant_id,
    p_date_key,p_actual_quantity,p_expected_system_quantity,p_expected_difference,
    p_expected_cost_impact,p_event_key,p_note
  );
  v_remote_id := (v_result->>'remoteId')::uuid;
  update public.stock_counts set lot_allocations=p_lot_allocations
  where id=v_remote_id and store_id=p_store_id;
  if not found then raise exception 'variant_stock_count_lot_allocation_persistence_failed'; end if;
  return v_result;
end;
$function$;

revoke all on function public.assert_inventory_lot_allocations(uuid,uuid,uuid,jsonb,bigint,uuid,uuid) from public,anon,authenticated;
revoke all on function public.apply_inventory_damage_sync_event(uuid,uuid,uuid,uuid,date,bigint,bigint,text,text,jsonb) from public,anon;
revoke all on function public.apply_inventory_damage_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,text,text,jsonb) from public,anon;
revoke all on function public.apply_stock_count_sync_event(uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text,jsonb) from public,anon;
revoke all on function public.apply_stock_count_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text,jsonb) from public,anon;
grant execute on function public.apply_inventory_damage_sync_event(uuid,uuid,uuid,uuid,date,bigint,bigint,text,text,jsonb) to authenticated;
grant execute on function public.apply_inventory_damage_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,text,text,jsonb) to authenticated;
grant execute on function public.apply_stock_count_sync_event(uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text,jsonb) to authenticated;
grant execute on function public.apply_stock_count_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text,jsonb) to authenticated;


create or replace function public.prevent_return_of_adjusted_purchase_lot()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare v_purchase_date date;
begin
  select p.date_key into v_purchase_date
  from public.purchase_returns pr
  join public.purchases p on p.id=pr.purchase_id and p.store_id=pr.store_id
  where pr.id=new.purchase_return_id and pr.store_id=new.store_id;
  if not found then raise exception 'purchase_return_source_not_found'; end if;

  if exists (
    select 1 from public.damages d
    where d.store_id=new.store_id and d.product_id=new.product_id
      and d.date_key >= v_purchase_date
      and (
        coalesce(jsonb_array_length(d.lot_allocations),0)=0
        or exists (
          select 1 from jsonb_array_elements(d.lot_allocations) a(item)
          where a.item->>'purchase_line_id'=new.purchase_line_id::text
        )
      )
  ) or exists (
    select 1 from public.stock_counts sc
    where sc.store_id=new.store_id and sc.product_id=new.product_id
      and sc.difference < 0 and sc.date_key >= v_purchase_date
      and (
        coalesce(jsonb_array_length(sc.lot_allocations),0)=0
        or exists (
          select 1 from jsonb_array_elements(sc.lot_allocations) a(item)
          where a.item->>'purchase_line_id'=new.purchase_line_id::text
        )
      )
  ) then
    raise exception 'purchase_lot_consumed_by_inventory_adjustment';
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_prevent_return_of_adjusted_purchase_lot on public.purchase_return_lines;
create trigger trg_prevent_return_of_adjusted_purchase_lot
before insert or update of purchase_line_id on public.purchase_return_lines
for each row execute function public.prevent_return_of_adjusted_purchase_lot();

create or replace function public.prevent_cancel_purchase_after_inventory_adjustment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if old.status = 'confirmed' and new.status = 'cancelled' then
    if exists (
      select 1 from public.purchase_lines pl
      where pl.store_id=old.store_id and pl.purchase_id=old.id
        and (
          exists (
            select 1 from public.damages d
            where d.store_id=pl.store_id and d.product_id=pl.product_id
              and d.variant_id is not distinct from pl.variant_id
              and d.date_key >= old.date_key
              and (
                coalesce(jsonb_array_length(d.lot_allocations),0)=0
                or exists (
                  select 1 from jsonb_array_elements(d.lot_allocations) a(item)
                  where a.item->>'purchase_line_id'=pl.id::text
                )
              )
          )
          or exists (
            select 1 from public.stock_counts sc
            where sc.store_id=pl.store_id and sc.product_id=pl.product_id
              and sc.variant_id is not distinct from pl.variant_id
              and sc.date_key >= old.date_key and sc.difference < 0
              and (
                coalesce(jsonb_array_length(sc.lot_allocations),0)=0
                or exists (
                  select 1 from jsonb_array_elements(sc.lot_allocations) a(item)
                  where a.item->>'purchase_line_id'=pl.id::text
                )
              )
          )
        )
    ) then
      raise exception 'purchase_has_consumed_inventory_lot';
    end if;
  end if;
  return new;
end;
$function$;

commit;
