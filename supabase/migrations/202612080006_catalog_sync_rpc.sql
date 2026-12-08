-- Phase 10.9: idempotent catalog sync RPC using client-generated stable UUIDs.
-- Git-only migration. Do not apply before isolated PostgreSQL integration tests.

begin;

create table if not exists public.sync_event_receipts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  event_key text not null check (length(trim(event_key)) between 8 and 160),
  event_type text not null check (length(trim(event_type)) between 1 and 64),
  entity_type text not null check (entity_type in ('product','customer','supplier')),
  local_entity_id uuid not null,
  remote_entity_id uuid not null,
  result jsonb not null,
  request_hash text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, event_key)
);

alter table public.sync_event_receipts enable row level security;
alter table public.sync_event_receipts force row level security;
revoke all on public.sync_event_receipts from anon, authenticated;

create or replace function public.apply_catalog_sync_event(
  p_store_id uuid,
  p_event_type text,
  p_local_id uuid,
  p_event_key text,
  p_entity jsonb,
  p_opening_movement jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_receipt public.sync_event_receipts%rowtype;
  v_mapping public.sync_entity_mappings%rowtype;
  v_product public.products%rowtype;
  v_customer public.customers%rowtype;
  v_supplier public.suppliers%rowtype;
  v_movement_id uuid;
  v_result jsonb;
  v_request_hash text;
  v_entity_type text;
  v_name text;
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if p_store_id is null or p_local_id is null
     or p_entity is null or jsonb_typeof(p_entity) <> 'object'
     or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then
    raise exception 'invalid_catalog_sync_request';
  end if;
  if not public.is_store_manager_or_owner(p_store_id) then
    raise exception 'store_manager_required';
  end if;

  case p_event_type
    when 'product.created','product.updated','product.archived' then
      v_entity_type := 'product';
    when 'customer.created' then
      v_entity_type := 'customer';
    when 'supplier.created' then
      v_entity_type := 'supplier';
    else
      raise exception 'unsupported_catalog_event_type';
  end case;

  if (p_entity->>'id')::uuid is distinct from p_local_id
     or (p_entity->>'storeId')::uuid is distinct from p_store_id then
    raise exception 'catalog_entity_identity_mismatch';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'event_type',p_event_type,'entity',p_entity,
    'opening_movement',p_opening_movement
  )::text);

  select * into v_receipt
  from public.sync_event_receipts
  where store_id = p_store_id and event_key = p_event_key;
  if found then
    if v_receipt.event_type <> p_event_type
       or v_receipt.entity_type <> v_entity_type
       or v_receipt.local_entity_id <> p_local_id
       or v_receipt.request_hash <> v_request_hash then
      raise exception 'idempotency_key_reused_for_different_catalog_event';
    end if;
    return v_receipt.result;
  end if;

  -- Client-generated UUIDs are retained as server primary keys. The mapping is
  -- still recorded atomically so dependent operation events use one protocol.
  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,v_entity_type,p_local_id,p_local_id,p_event_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  select * into v_mapping
  from public.sync_entity_mappings
  where store_id = p_store_id
    and entity_type = v_entity_type
    and local_entity_id = p_local_id
  for update;

  if not found or v_mapping.remote_entity_id <> p_local_id then
    raise exception 'catalog_entity_mapping_conflict';
  end if;

  if v_entity_type = 'product' then
    v_name := nullif(trim(p_entity->>'name'),'');
    if v_name is null or length(v_name) > 200 then
      raise exception 'invalid_product_name';
    end if;

    if p_event_type in ('product.created','product.updated') then
      -- Serialize barcode validation per store so concurrent devices cannot
      -- create the same barcode in different catalog records.
      perform pg_advisory_xact_lock(hashtextextended(p_store_id::text, 0));
      if exists (
        select 1 from public.products p
        where p.store_id = p_store_id and p.id <> p_local_id
          and (
            (nullif(trim(p_entity->>'barcode'),'') is not null and
              nullif(trim(p_entity->>'barcode'),'') in (p.barcode,p.unit_barcode,p.carton_barcode))
            or
            (nullif(trim(p_entity->>'unitBarcode'),'') is not null and
              nullif(trim(p_entity->>'unitBarcode'),'') in (p.barcode,p.unit_barcode,p.carton_barcode))
            or
            (nullif(trim(p_entity->>'cartonBarcode'),'') is not null and
              nullif(trim(p_entity->>'cartonBarcode'),'') in (p.barcode,p.unit_barcode,p.carton_barcode))
          )
      ) then raise exception 'product_barcode_already_exists'; end if;
    end if;

    if p_event_type = 'product.created' then
      if coalesce((p_entity->>'quantity')::numeric,0) < 0
         or coalesce((p_entity->>'quantity')::numeric,0) <> trunc(coalesce((p_entity->>'quantity')::numeric,0))
         or coalesce((p_entity->>'stockValue')::bigint,0) < 0
         or coalesce((p_entity->>'lastKnownCost')::bigint,0) < 0
         or coalesce((p_entity->>'retailPrice')::bigint,0) < 0
         or coalesce((p_entity->>'wholesalePrice')::bigint,0) < 0
         or coalesce((p_entity->>'unitsPerCarton')::numeric,0) <= 0
         or coalesce((p_entity->>'reorderLevel')::numeric,0) < 0
         or coalesce(p_entity->>'unit','') not in ('piece','gram') then
        raise exception 'invalid_product_numeric_or_unit_field';
      end if;

      insert into public.products(
        id,store_id,name,barcode,unit_barcode,carton_barcode,category,
        quantity,unit,units_per_carton,stock_value,last_known_cost,
        retail_price,wholesale_price,retail_price_half_kg,
        retail_price_quarter_kg,reorder_level,archived,size,color,
        serial_number,warranty,created_at,updated_at
      ) values (
        p_local_id,p_store_id,v_name,
        nullif(trim(p_entity->>'barcode'),''),
        nullif(trim(p_entity->>'unitBarcode'),''),
        nullif(trim(p_entity->>'cartonBarcode'),''),
        nullif(trim(p_entity->>'category'),''),
        coalesce((p_entity->>'quantity')::numeric,0),
        p_entity->>'unit',
        (p_entity->>'unitsPerCarton')::numeric,
        coalesce((p_entity->>'stockValue')::bigint,0),
        coalesce((p_entity->>'lastKnownCost')::bigint,0),
        coalesce((p_entity->>'retailPrice')::bigint,0),
        coalesce((p_entity->>'wholesalePrice')::bigint,0),
        nullif(p_entity->>'retailPriceHalfKg','')::bigint,
        nullif(p_entity->>'retailPriceQuarterKg','')::bigint,
        coalesce((p_entity->>'reorderLevel')::numeric,0),
        coalesce((p_entity->>'archived')::boolean,false),
        nullif(p_entity->>'size',''),nullif(p_entity->>'color',''),
        nullif(p_entity->>'serialNumber',''),nullif(p_entity->>'warranty',''),
        coalesce(nullif(p_entity->>'createdAt','')::timestamptz,now()),now()
      );

      if coalesce((p_entity->>'quantity')::numeric,0) > 0 then
        if p_opening_movement is null
           or jsonb_typeof(p_opening_movement) <> 'object'
           or (p_opening_movement->>'productId')::uuid <> p_local_id
           or p_opening_movement->>'type' <> 'opening'
           or (p_opening_movement->>'quantityChange')::numeric <> (p_entity->>'quantity')::numeric
           or (p_opening_movement->>'costImpact')::bigint <> (p_entity->>'stockValue')::bigint then
          raise exception 'opening_stock_movement_mismatch';
        end if;

        v_movement_id := (p_opening_movement->>'id')::uuid;
        insert into public.stock_movements(
          id,store_id,product_id,date_key,movement_type,quantity_change,
          cost_impact,reference_id,note,idempotency_key,created_by
        ) values (
          v_movement_id,p_store_id,p_local_id,
          (p_opening_movement->>'dateKey')::date,'opening',
          (p_opening_movement->>'quantityChange')::numeric,
          (p_opening_movement->>'costImpact')::bigint,
          nullif(p_opening_movement->>'referenceId','')::uuid,
          nullif(p_opening_movement->>'note',''),
          'catalog-opening:' || p_event_key,v_user_id
        );

        insert into public.sync_entity_mappings(
          store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
        ) values (
          p_store_id,'stockMovement',v_movement_id,v_movement_id,p_event_key,v_user_id
        ) on conflict (store_id,entity_type,local_entity_id) do nothing;
      elsif p_opening_movement is not null then
        raise exception 'unexpected_opening_stock_movement';
      end if;

    elsif p_event_type = 'product.updated' then
      update public.products
      set name = v_name,
          barcode = nullif(trim(p_entity->>'barcode'),''),
          unit_barcode = nullif(trim(p_entity->>'unitBarcode'),''),
          carton_barcode = nullif(trim(p_entity->>'cartonBarcode'),''),
          category = nullif(trim(p_entity->>'category'),''),
          last_known_cost = coalesce((p_entity->>'lastKnownCost')::bigint,last_known_cost),
          retail_price = coalesce((p_entity->>'retailPrice')::bigint,retail_price),
          wholesale_price = coalesce((p_entity->>'wholesalePrice')::bigint,wholesale_price),
          retail_price_half_kg = nullif(p_entity->>'retailPriceHalfKg','')::bigint,
          retail_price_quarter_kg = nullif(p_entity->>'retailPriceQuarterKg','')::bigint,
          reorder_level = coalesce((p_entity->>'reorderLevel')::numeric,reorder_level),
          units_per_carton = coalesce((p_entity->>'unitsPerCarton')::numeric,units_per_carton),
          archived = coalesce((p_entity->>'archived')::boolean,archived),
          size = nullif(p_entity->>'size',''),
          color = nullif(p_entity->>'color',''),
          serial_number = nullif(p_entity->>'serialNumber',''),
          warranty = nullif(p_entity->>'warranty',''),
          updated_at = now()
      where id = p_local_id and store_id = p_store_id;
      if not found then raise exception 'product_not_found_for_update'; end if;

    else
      update public.products
      set archived = true, updated_at = now()
      where id = p_local_id and store_id = p_store_id;
      if not found then raise exception 'product_not_found_for_archive'; end if;
    end if;

  elsif v_entity_type = 'customer' then
    v_name := nullif(trim(p_entity->>'name'),'');
    if v_name is null then raise exception 'invalid_customer_name'; end if;
    if p_event_type <> 'customer.created' then raise exception 'unsupported_customer_event'; end if;
    insert into public.customers(
      id,store_id,name,phone,credit_limit,balance,created_at,updated_at
    ) values (
      p_local_id,p_store_id,v_name,nullif(trim(p_entity->>'phone'),''),
      coalesce((p_entity->>'creditLimit')::bigint,0),0,
      coalesce(nullif(p_entity->>'createdAt','')::timestamptz,now()),now()
    );

  elsif v_entity_type = 'supplier' then
    v_name := nullif(trim(p_entity->>'name'),'');
    if v_name is null then raise exception 'invalid_supplier_name'; end if;
    if p_event_type <> 'supplier.created' then raise exception 'unsupported_supplier_event'; end if;
    insert into public.suppliers(
      id,store_id,name,phone,balance,created_at,updated_at
    ) values (
      p_local_id,p_store_id,v_name,nullif(trim(p_entity->>'phone'),''),
      0,coalesce(nullif(p_entity->>'createdAt','')::timestamptz,now()),now()
    );
  end if;

  v_result := jsonb_build_object(
    'ok',true,'eventType',p_event_type,'entityType',v_entity_type,
    'localId',p_local_id,'remoteId',p_local_id,
    'openingMovementId',case when p_opening_movement is not null then p_opening_movement->>'id' else null end
  );

  insert into public.sync_event_receipts(
    store_id,event_key,event_type,entity_type,local_entity_id,
    remote_entity_id,result,request_hash,created_by
  ) values (
    p_store_id,p_event_key,p_event_type,v_entity_type,
    p_local_id,p_local_id,v_result,v_request_hash,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sync.catalog_applied',v_entity_type,p_local_id,
    jsonb_build_object('event_type',p_event_type,'event_key',p_event_key),
    p_event_key
  );

  return v_result;
end;
$$;

revoke all on function public.apply_catalog_sync_event(uuid,text,uuid,text,jsonb,jsonb) from public, anon;
grant execute on function public.apply_catalog_sync_event(uuid,text,uuid,text,jsonb,jsonb) to authenticated;

commit;
