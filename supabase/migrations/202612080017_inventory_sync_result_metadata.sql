-- Phase 10.19: return canonical inventory results from sync wrappers.
-- Append-only correction to the wrappers introduced in migration 015.
-- Git-only migration; validate against an isolated PostgreSQL schema before applying.
begin;

begin;

create or replace function public.apply_inventory_damage_sync_event(
  p_store_id uuid,
  p_local_damage_id uuid,
  p_local_stock_movement_id uuid,
  p_product_id uuid,
  p_date_key date,
  p_quantity bigint,
  p_event_key text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_damage_id uuid;
  v_remote_movement_id uuid;
  v_mapping public.sync_entity_mappings%rowtype;
  v_cost bigint;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_local_damage_id is null or p_local_stock_movement_id is null
     or p_product_id is null or p_event_key is null
     or length(trim(p_event_key)) < 8 or length(p_event_key) > 160 then
    raise exception 'invalid_inventory_damage_sync_request';
  end if;

  v_remote_damage_id := public.post_inventory_damage(
    p_store_id,p_product_id,p_date_key,p_quantity,p_event_key,p_note
  );

  select id into v_remote_movement_id
  from public.stock_movements
  where store_id=p_store_id and reference_id=v_remote_damage_id
    and idempotency_key=p_event_key and movement_type='damage'
  for update;
  if not found then raise exception 'damage_stock_movement_not_found'; end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'damage',p_local_damage_id,v_remote_damage_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='damage' and local_entity_id=p_local_damage_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_damage_id then
    raise exception 'damage_identity_mapping_conflict';
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'stockMovement',p_local_stock_movement_id,
    v_remote_movement_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockMovement'
    and local_entity_id=p_local_stock_movement_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_movement_id then
    raise exception 'damage_stock_movement_mapping_conflict';
  end if;

  select cost into v_cost from public.damages
  where id=v_remote_damage_id and store_id=p_store_id;
  if not found then raise exception 'damage_record_not_found_after_post'; end if;

  return jsonb_build_object(
    'ok',true,'entityType','damage',
    'localId',p_local_damage_id,'remoteId',v_remote_damage_id,
    'stockMovementRemoteId',v_remote_movement_id,
    'cost',v_cost
  );
end;
$$;

create or replace function public.apply_stock_count_sync_event(
  p_store_id uuid,
  p_local_count_id uuid,
  p_local_stock_movement_id uuid,
  p_product_id uuid,
  p_date_key date,
  p_actual_quantity bigint,
  p_event_key text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_remote_count_id uuid;
  v_remote_movement_id uuid;
  v_mapping public.sync_entity_mappings%rowtype;
  v_system_quantity bigint;
  v_actual_quantity bigint;
  v_difference bigint;
  v_cost_impact bigint;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_local_count_id is null or p_local_stock_movement_id is null
     or p_product_id is null or p_event_key is null
     or length(trim(p_event_key)) < 8 or length(p_event_key) > 160 then
    raise exception 'invalid_stock_count_sync_request';
  end if;

  v_remote_count_id := public.post_stock_count(
    p_store_id,p_product_id,p_date_key,p_actual_quantity,p_event_key,p_note
  );

  select id into v_remote_movement_id
  from public.stock_movements
  where store_id=p_store_id and reference_id=v_remote_count_id
    and idempotency_key=p_event_key and movement_type='count'
  for update;
  if not found then raise exception 'stock_count_movement_not_found'; end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'stockCount',p_local_count_id,v_remote_count_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockCount' and local_entity_id=p_local_count_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_count_id then
    raise exception 'stock_count_identity_mapping_conflict';
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'stockMovement',p_local_stock_movement_id,
    v_remote_movement_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='stockMovement'
    and local_entity_id=p_local_stock_movement_id
  for update;
  if not found or v_mapping.remote_entity_id <> v_remote_movement_id then
    raise exception 'stock_count_movement_mapping_conflict';
  end if;

  select system_quantity,actual_quantity,difference
    into v_system_quantity,v_actual_quantity,v_difference
  from public.stock_counts
  where id=v_remote_count_id and store_id=p_store_id;
  if not found then raise exception 'stock_count_record_not_found_after_post'; end if;

  select cost_impact into v_cost_impact
  from public.stock_movements
  where id=v_remote_movement_id and store_id=p_store_id;
  if not found then raise exception 'stock_count_movement_cost_not_found'; end if;

  return jsonb_build_object(
    'ok',true,'entityType','stockCount',
    'localId',p_local_count_id,'remoteId',v_remote_count_id,
    'stockMovementRemoteId',v_remote_movement_id,
    'systemQuantity',v_system_quantity,
    'actualQuantity',v_actual_quantity,
    'difference',v_difference,
    'costImpact',v_cost_impact
  );
end;
$$;

revoke all on function public.apply_inventory_damage_sync_event(uuid,uuid,uuid,uuid,date,bigint,text,text) from public,anon;
grant execute on function public.apply_inventory_damage_sync_event(uuid,uuid,uuid,uuid,date,bigint,text,text) to authenticated;
revoke all on function public.apply_stock_count_sync_event(uuid,uuid,uuid,uuid,date,bigint,text,text) from public,anon;
grant execute on function public.apply_stock_count_sync_event(uuid,uuid,uuid,uuid,date,bigint,text,text) to authenticated;

commit;


commit;
