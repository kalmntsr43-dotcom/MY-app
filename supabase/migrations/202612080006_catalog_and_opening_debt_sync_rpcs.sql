-- Phase 10.9: trusted, client-ID-preserving RPCs for catalog entities and opening debts.
-- Git-only migration. Validate and integration-test in isolated PostgreSQL before applying.
begin;

create or replace function public.sync_catalog_entity(
  p_store_id uuid,
  p_event_type text,
  p_entity jsonb,
  p_opening_movement jsonb,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_entity_id uuid;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_entity_type text;
  v_now timestamptz := now();
  v_quantity numeric(20,0);
  v_stock_value bigint;
  v_opening_id uuid;
  v_opening_key text;
  v_existing_mapping public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_manager_or_owner(p_store_id) then
    raise exception 'catalog_role_not_allowed';
  end if;
  if jsonb_typeof(p_entity) <> 'object' then raise exception 'invalid_catalog_entity'; end if;
  if length(trim(coalesce(p_idempotency_key,''))) < 8
     or length(p_idempotency_key) > 160 then raise exception 'invalid_idempotency_key'; end if;

  v_entity_id := nullif(p_entity->>'id','')::uuid;
  if v_entity_id is null or nullif(p_entity->>'storeId','')::uuid is distinct from p_store_id then
    raise exception 'catalog_entity_store_or_id_mismatch';
  end if;

  if p_event_type in ('product.created','product.updated','product.archived') then
    v_entity_type := 'product';
  elsif p_event_type = 'customer.created' then
    v_entity_type := 'customer';
  elsif p_event_type = 'supplier.created' then
    v_entity_type := 'supplier';
  else
    raise exception 'unsupported_catalog_event';
  end if;

  if p_event_type <> 'product.created' and p_opening_movement is not null then
    raise exception 'opening_movement_only_allowed_on_product_create';
  end if;

  v_request_hash := md5(jsonb_build_object(
    'store_id',p_store_id,'event_type',p_event_type,
    'entity',p_entity,'opening_movement',p_opening_movement
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'catalog_' || v_entity_type,
    v_request_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id = p_store_id and idempotency_key = p_idempotency_key
  for update;

  if v_existing_hash <> v_request_hash then
    raise exception 'idempotency_key_reused_with_different_payload';
  end if;
  if v_existing_status = 'completed' then return v_existing_result; end if;

  select * into v_existing_mapping
  from public.sync_entity_mappings
  where store_id = p_store_id and entity_type = v_entity_type
    and local_entity_id = v_entity_id
  for update;

  if found and v_existing_mapping.remote_entity_id <> v_entity_id then
    raise exception 'catalog_mapping_conflict';
  end if;

  if v_entity_type = 'product' then
    if length(trim(coalesce(p_entity->>'name',''))) not between 1 and 200
       or coalesce(p_entity->>'unit','') not in ('piece','gram') then
      raise exception 'invalid_product_fields';
    end if;
    v_quantity := coalesce((p_entity->>'quantity')::numeric,0);
    v_stock_value := coalesce((p_entity->>'stockValue')::bigint,0);
    if v_quantity < 0 or v_quantity <> trunc(v_quantity)
       or v_stock_value < 0 then raise exception 'invalid_product_stock'; end if;

    if p_event_type = 'product.created' then
      -- Serialize barcode checks within one store to avoid concurrent duplicate inserts.
      perform pg_advisory_xact_lock(hashtextextended(p_store_id::text, 0));
      if exists(select 1 from public.products where id = v_entity_id or (store_id = p_store_id and (
        (nullif(p_entity->>'barcode','') is not null and barcode = p_entity->>'barcode') or
        (nullif(p_entity->>'unitBarcode','') is not null and (barcode = p_entity->>'unitBarcode' or unit_barcode = p_entity->>'unitBarcode' or carton_barcode = p_entity->>'unitBarcode')) or
        (nullif(p_entity->>'cartonBarcode','') is not null and (barcode = p_entity->>'cartonBarcode' or unit_barcode = p_entity->>'cartonBarcode' or carton_barcode = p_entity->>'cartonBarcode'))
      ))) then raise exception 'product_id_or_barcode_already_exists'; end if;

      insert into public.products(
        id,store_id,name,barcode,unit_barcode,carton_barcode,category,quantity,unit,
        units_per_carton,stock_value,last_known_cost,retail_price,wholesale_price,
        retail_price_half_kg,retail_price_quarter_kg,reorder_level,archived,
        size,color,serial_number,warranty,created_at,updated_at
      ) values (
        v_entity_id,p_store_id,trim(p_entity->>'name'),
        nullif(p_entity->>'barcode',''),nullif(p_entity->>'unitBarcode',''),
        nullif(p_entity->>'cartonBarcode',''),nullif(p_entity->>'category',''),
        v_quantity,p_entity->>'unit',
        coalesce((p_entity->>'unitsPerCarton')::numeric,1),v_stock_value,
        coalesce((p_entity->>'lastKnownCost')::bigint,0),
        coalesce((p_entity->>'retailPrice')::bigint,0),
        coalesce((p_entity->>'wholesalePrice')::bigint,0),
        nullif(p_entity->>'retailPriceHalfKg','')::bigint,
        nullif(p_entity->>'retailPriceQuarterKg','')::bigint,
        coalesce((p_entity->>'reorderLevel')::numeric,0),
        coalesce((p_entity->>'archived')::boolean,false),
        nullif(p_entity->>'size',''),nullif(p_entity->>'color',''),
        nullif(p_entity->>'serialNumber',''),nullif(p_entity->>'warranty',''),
        coalesce(nullif(p_entity->>'createdAt','')::timestamptz,v_now),
        coalesce(nullif(p_entity->>'updatedAt','')::timestamptz,v_now)
      );

      if v_quantity > 0 then
        if jsonb_typeof(p_opening_movement) <> 'object'
           or nullif(p_opening_movement->>'id','') is null
           or (p_opening_movement->>'productId')::uuid <> v_entity_id
           or (p_opening_movement->>'quantityChange')::numeric <> v_quantity
           or (p_opening_movement->>'costImpact')::bigint <> v_stock_value
           or p_opening_movement->>'type' <> 'opening' then
          raise exception 'opening_stock_movement_mismatch';
        end if;
        v_opening_id := (p_opening_movement->>'id')::uuid;
        v_opening_key := p_idempotency_key || ':opening-stock';
        insert into public.stock_movements(
          id,store_id,product_id,date_key,movement_type,quantity_change,cost_impact,
          reference_id,note,idempotency_key,created_by,created_at
        ) values (
          v_opening_id,p_store_id,v_entity_id,
          (p_opening_movement->>'dateKey')::date,'opening',v_quantity,v_stock_value,
          v_entity_id,nullif(p_opening_movement->>'note',''),v_opening_key,
          v_user_id,coalesce(nullif(p_opening_movement->>'createdAt','')::timestamptz,v_now)
        );
        insert into public.sync_entity_mappings(
          store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
        ) values (
          p_store_id,'stockMovement',v_opening_id,v_opening_id,p_idempotency_key,v_user_id
        ) on conflict (store_id,entity_type,local_entity_id) do nothing;
      elsif p_opening_movement is not null then
        raise exception 'unexpected_zero_stock_opening_movement';
      end if;

    else
      if not found then
        raise exception 'catalog_entity_mapping_required';
      end if;
      update public.products
      set name=trim(p_entity->>'name'),
          barcode=nullif(p_entity->>'barcode',''),
          unit_barcode=nullif(p_entity->>'unitBarcode',''),
          carton_barcode=nullif(p_entity->>'cartonBarcode',''),
          category=nullif(p_entity->>'category',''),
          units_per_carton=coalesce((p_entity->>'unitsPerCarton')::numeric,1),
          last_known_cost=coalesce((p_entity->>'lastKnownCost')::bigint,0),
          retail_price=coalesce((p_entity->>'retailPrice')::bigint,0),
          wholesale_price=coalesce((p_entity->>'wholesalePrice')::bigint,0),
          retail_price_half_kg=nullif(p_entity->>'retailPriceHalfKg','')::bigint,
          retail_price_quarter_kg=nullif(p_entity->>'retailPriceQuarterKg','')::bigint,
          reorder_level=coalesce((p_entity->>'reorderLevel')::numeric,0),
          archived=case when p_event_type='product.archived' then true
                        else coalesce((p_entity->>'archived')::boolean,false) end,
          size=nullif(p_entity->>'size',''),color=nullif(p_entity->>'color',''),
          serial_number=nullif(p_entity->>'serialNumber',''),
          warranty=nullif(p_entity->>'warranty',''),updated_at=v_now
      where id=v_entity_id and store_id=p_store_id;
      if not found then raise exception 'product_not_found_for_update'; end if;
    end if;

  elsif v_entity_type = 'customer' then
    if length(trim(coalesce(p_entity->>'name',''))) = 0 then raise exception 'invalid_customer_name'; end if;
    if exists(select 1 from public.customers where id=v_entity_id) then
      raise exception 'customer_id_already_exists';
    end if;
    insert into public.customers(
      id,store_id,name,phone,credit_limit,balance,created_at,updated_at
    ) values (
      v_entity_id,p_store_id,trim(p_entity->>'name'),nullif(p_entity->>'phone',''),
      coalesce((p_entity->>'creditLimit')::bigint,0),0,
      coalesce(nullif(p_entity->>'createdAt','')::timestamptz,v_now),
      coalesce(nullif(p_entity->>'updatedAt','')::timestamptz,v_now)
    );

  elsif v_entity_type = 'supplier' then
    if length(trim(coalesce(p_entity->>'name',''))) = 0 then raise exception 'invalid_supplier_name'; end if;
    if exists(select 1 from public.suppliers where id=v_entity_id) then
      raise exception 'supplier_id_already_exists';
    end if;
    insert into public.suppliers(
      id,store_id,name,phone,balance,created_at,updated_at
    ) values (
      v_entity_id,p_store_id,trim(p_entity->>'name'),nullif(p_entity->>'phone',''),0,
      coalesce(nullif(p_entity->>'createdAt','')::timestamptz,v_now),
      coalesce(nullif(p_entity->>'updatedAt','')::timestamptz,v_now)
    );
  end if;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,v_entity_type,v_entity_id,v_entity_id,p_idempotency_key,v_user_id
  ) on conflict (store_id,entity_type,local_entity_id) do nothing;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,p_event_type,v_entity_type,v_entity_id,
    jsonb_build_object('client_id_preserved',true),p_idempotency_key
  );

  update public.operation_requests
  set result_id=v_entity_id,status='completed',completed_at=v_now
  where store_id=p_store_id and idempotency_key=p_idempotency_key;
  return v_entity_id;
end;
$$;

create or replace function public.sync_opening_debt(
  p_store_id uuid,
  p_party_type text,
  p_party_id uuid,
  p_debt jsonb,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_debt_id uuid;
  v_amount bigint;
  v_date_key date;
  v_request_hash text;
  v_existing_hash text;
  v_existing_status text;
  v_existing_result uuid;
  v_now timestamptz := now();
  v_entity_type text;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if not public.is_store_manager_or_owner(p_store_id) then
    raise exception 'opening_debt_role_not_allowed';
  end if;
  if p_party_type is null or p_party_type not in ('customer','supplier') then raise exception 'invalid_debt_party_type'; end if;
  if jsonb_typeof(p_debt) <> 'object' then raise exception 'invalid_opening_debt'; end if;
  if (p_debt->>'storeId')::uuid is distinct from p_store_id then raise exception 'debt_store_mismatch'; end if;

  v_debt_id := (p_debt->>'id')::uuid;
  v_amount := (p_debt->>'originalAmount')::bigint;
  v_date_key := (p_debt->>'dateKey')::date;
  if v_amount <= 0 or (p_debt->>'remainingAmount')::bigint <> v_amount
     or coalesce((p_debt->>'settled')::boolean,false) then
    raise exception 'invalid_opening_debt_amount';
  end if;
  v_entity_type := p_party_type;

  if not exists(
    select 1 from public.sync_entity_mappings
    where store_id=p_store_id and entity_type=v_entity_type
      and local_entity_id=p_party_id and remote_entity_id=p_party_id
  ) then raise exception 'opening_debt_party_not_synced'; end if;

  v_request_hash := md5(jsonb_build_object(
    'store_id',p_store_id,'party_type',p_party_type,
    'party_id',p_party_id,'debt',p_debt
  )::text);

  insert into public.operation_requests(
    store_id,idempotency_key,operation_type,request_hash,status,created_by
  ) values (
    p_store_id,p_idempotency_key,'opening_debt',v_request_hash,'processing',v_user_id
  ) on conflict (store_id,idempotency_key) do nothing;

  select request_hash,status,result_id into v_existing_hash,v_existing_status,v_existing_result
  from public.operation_requests
  where store_id=p_store_id and idempotency_key=p_idempotency_key
  for update;
  if v_existing_hash <> v_request_hash then raise exception 'idempotency_key_reused_with_different_payload'; end if;
  if v_existing_status='completed' then return v_existing_result; end if;

  if p_party_type='customer' then
    update public.customers set balance=balance+v_amount,updated_at=v_now
    where id=p_party_id and store_id=p_store_id;
  else
    update public.suppliers set balance=balance+v_amount,updated_at=v_now
    where id=p_party_id and store_id=p_store_id;
  end if;
  if not found then raise exception 'opening_debt_party_not_found'; end if;

  insert into public.debts(
    id,store_id,party_type,customer_id,supplier_id,reference_id,
    original_amount,remaining_amount,date_key,settled,created_at,updated_at
  ) values (
    v_debt_id,p_store_id,p_party_type,
    case when p_party_type='customer' then p_party_id end,
    case when p_party_type='supplier' then p_party_id end,
    (p_debt->>'referenceId')::uuid,v_amount,v_amount,v_date_key,false,
    coalesce(nullif(p_debt->>'createdAt','')::timestamptz,v_now),
    coalesce(nullif(p_debt->>'updatedAt','')::timestamptz,v_now)
  );

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'debt',v_debt_id,v_debt_id,p_idempotency_key,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'debt.opening_created','debt',v_debt_id,
    jsonb_build_object('party_type',p_party_type,'amount',v_amount),
    p_idempotency_key
  );

  update public.operation_requests
  set result_id=v_debt_id,status='completed',completed_at=v_now
  where store_id=p_store_id and idempotency_key=p_idempotency_key;
  return v_debt_id;
end;
$$;

revoke all on function public.sync_catalog_entity(uuid,text,jsonb,jsonb,text) from public,anon;
grant execute on function public.sync_catalog_entity(uuid,text,jsonb,jsonb,text) to authenticated;
revoke all on function public.sync_opening_debt(uuid,text,uuid,jsonb,text) from public,anon;
grant execute on function public.sync_opening_debt(uuid,text,uuid,jsonb,text) to authenticated;

commit;
