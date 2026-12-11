-- Allow archived variants to be reactivated only as part of a stock-restoring sale return/cancellation sync.
begin;

create or replace function public.apply_product_variant_maintenance_sync_event(
  p_store_id uuid,
  p_local_variant_id uuid,
  p_remote_variant_id uuid,
  p_remote_product_id uuid,
  p_event_key text,
  p_event_type text,
  p_expected_base jsonb,
  p_variant jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_receipt public.sync_event_receipts%rowtype;
  v_variant public.product_variants%rowtype;
  v_variant_mapping public.sync_entity_mappings%rowtype;
  v_product_mapping public.sync_entity_mappings%rowtype;
  v_request_hash text;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'variant_management_role_not_allowed' using errcode = '42501';
  end if;
  if p_local_variant_id is null or p_remote_variant_id is null
     or p_remote_product_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8 or length(p_event_key) > 160
     or p_event_type not in ('productVariant.updated','productVariant.archived')
     or coalesce(jsonb_typeof(p_expected_base),'') <> 'object'
     or coalesce(jsonb_typeof(p_variant),'') <> 'object'
     or (p_expected_base->>'id')::uuid is distinct from p_local_variant_id
     or (p_variant->>'id')::uuid is distinct from p_local_variant_id
     or (p_expected_base->>'storeId')::uuid is distinct from p_store_id
     or (p_variant->>'storeId')::uuid is distinct from p_store_id
     or (p_expected_base->>'productId')::uuid is null
     or (p_variant->>'productId')::uuid is distinct from (p_expected_base->>'productId')::uuid
     or (p_variant->>'quantity')::numeric is distinct from (p_expected_base->>'quantity')::numeric
     or (p_variant->>'stockValue')::bigint is distinct from (p_expected_base->>'stockValue')::bigint
     or (p_variant->>'unitCost')::bigint is distinct from (p_expected_base->>'unitCost')::bigint
     or coalesce(jsonb_typeof(p_variant->'attributes'),'') <> 'object'
     or coalesce((p_variant->>'retailPrice')::bigint,-1) < 0
     or coalesce((p_variant->>'wholesalePrice')::bigint,-1) < 0
     or coalesce((p_variant->>'reorderLevel')::numeric,-1) < 0 then
    raise exception 'invalid_product_variant_maintenance_request' using errcode = '22023';
  end if;

  if (p_event_type = 'productVariant.updated' and coalesce((p_variant->>'archived')::boolean,true))
     or (p_event_type = 'productVariant.archived' and not coalesce((p_variant->>'archived')::boolean,false)) then
    raise exception 'invalid_product_variant_maintenance_state' using errcode = '22023';
  end if;

  -- Serialize retries by event key, then serialize distinct events for this local variant.
  perform pg_advisory_xact_lock(hashtextextended(
    'productVariant:maintenance:event:' || p_store_id::text || ':' || p_event_key, 0
  ));
  perform pg_advisory_xact_lock(hashtextextended(
    'productVariant:maintenance:local:' || p_store_id::text || ':' || p_local_variant_id::text, 0
  ));

  v_request_hash := md5(jsonb_build_object(
    'event_type',p_event_type,
    'local_variant_id',p_local_variant_id,
    'remote_variant_id',p_remote_variant_id,
    'remote_product_id',p_remote_product_id,
    'expected_base',p_expected_base,
    'variant',p_variant
  )::text);

  select * into v_receipt
  from public.sync_event_receipts
  where store_id=p_store_id and event_key=p_event_key
  for update;

  if found then
    if v_receipt.event_type <> p_event_type
       or v_receipt.entity_type <> 'productVariant'
       or v_receipt.local_entity_id <> p_local_variant_id
       or v_receipt.remote_entity_id <> p_remote_variant_id
       or v_receipt.request_hash <> v_request_hash then
      raise exception 'product_variant_event_idempotency_conflict' using errcode = 'P0001';
    end if;
    return v_receipt.result;
  end if;

  select * into v_variant_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id
    and entity_type='productVariant'
    and local_entity_id=p_local_variant_id
  for update;
  if not found or v_variant_mapping.remote_entity_id <> p_remote_variant_id then
    raise exception 'product_variant_mapping_conflict' using errcode = 'P0001';
  end if;

  select * into v_product_mapping
  from public.sync_entity_mappings
  where store_id=p_store_id
    and entity_type='product'
    and local_entity_id=(p_expected_base->>'productId')::uuid
  for update;
  if not found or v_product_mapping.remote_entity_id <> p_remote_product_id then
    raise exception 'product_variant_parent_mapping_conflict' using errcode = 'P0001';
  end if;

  select * into v_variant
  from public.product_variants
  where id=p_remote_variant_id
    and store_id=p_store_id
    and product_id=p_remote_product_id
  for update;
  if not found then
    raise exception 'product_variant_not_found' using errcode = 'P0002';
  end if;

  -- Compare the full editable base, including stock/cost invariants. A stale
  -- device can never overwrite a newer catalog edit or stock movement.
  if v_variant.sku is distinct from nullif(trim(p_expected_base->>'sku'),'')
     or v_variant.barcode is distinct from nullif(trim(p_expected_base->>'barcode'),'')
     or v_variant.size is distinct from nullif(trim(p_expected_base->>'size'),'')
     or v_variant.color is distinct from nullif(trim(p_expected_base->>'color'),'')
     or v_variant.model is distinct from nullif(trim(p_expected_base->>'model'),'')
     or v_variant.attributes is distinct from coalesce(p_expected_base->'attributes','{}'::jsonb)
     or v_variant.quantity is distinct from (p_expected_base->>'quantity')::numeric
     or v_variant.stock_value is distinct from (p_expected_base->>'stockValue')::bigint
     or v_variant.unit_cost is distinct from (p_expected_base->>'unitCost')::bigint
     or v_variant.retail_price is distinct from (p_expected_base->>'retailPrice')::bigint
     or v_variant.wholesale_price is distinct from (p_expected_base->>'wholesalePrice')::bigint
     or v_variant.reorder_level is distinct from (p_expected_base->>'reorderLevel')::numeric
     or v_variant.archived is distinct from coalesce((p_expected_base->>'archived')::boolean,false) then
    raise exception 'product_variant_conflict' using errcode = '40001';
  end if;

  if p_event_type = 'productVariant.updated' then
    -- A return or sale cancellation may restore stock to a previously archived
    -- option. Permit only an exact-base reactivation after the reversal has
    -- already restored a positive quantity; ordinary edits to archived rows
    -- remain blocked.
    if v_variant.archived and not (
      coalesce((p_expected_base->>'archived')::boolean,false)
      and not coalesce((p_variant->>'archived')::boolean,true)
      and coalesce((p_variant->>'quantity')::numeric,0) > 0
    ) then
      raise exception 'product_variant_archived' using errcode = 'P0001';
    end if;
    update public.product_variants set
      sku=nullif(trim(p_variant->>'sku'),''),
      barcode=nullif(trim(p_variant->>'barcode'),''),
      size=nullif(trim(p_variant->>'size'),''),
      color=nullif(trim(p_variant->>'color'),''),
      model=nullif(trim(p_variant->>'model'),''),
      attributes=p_variant->'attributes',
      retail_price=(p_variant->>'retailPrice')::bigint,
      wholesale_price=(p_variant->>'wholesalePrice')::bigint,
      reorder_level=(p_variant->>'reorderLevel')::numeric,
      archived=coalesce((p_variant->>'archived')::boolean,false),
      updated_at=now()
    where id=p_remote_variant_id and store_id=p_store_id;
  else
    if v_variant.quantity <> 0 or v_variant.stock_value <> 0 then
      raise exception 'product_variant_has_stock' using errcode = '23514';
    end if;
    update public.product_variants
    set archived=true, updated_at=now()
    where id=p_remote_variant_id and store_id=p_store_id;
  end if;

  v_result := jsonb_build_object(
    'ok',true,
    'eventType',p_event_type,
    'entityType','productVariant',
    'localId',p_local_variant_id,
    'remoteId',p_remote_variant_id
  );

  insert into public.sync_event_receipts(
    store_id,event_key,event_type,entity_type,local_entity_id,
    remote_entity_id,result,request_hash,created_by
  ) values (
    p_store_id,p_event_key,p_event_type,'productVariant',
    p_local_variant_id,p_remote_variant_id,v_result,v_request_hash,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,
    case when p_event_type='productVariant.updated'
      then 'sync.product_variant_updated' else 'sync.product_variant_archived' end,
    'productVariant',p_remote_variant_id,
    jsonb_build_object('local_variant_id',p_local_variant_id,'event_key',p_event_key),
    p_event_key
  );

  return v_result;
end;
$function$;

alter function public.apply_product_variant_maintenance_sync_event(
  uuid,uuid,uuid,uuid,text,text,jsonb,jsonb
) owner to postgres;

revoke all on function public.apply_product_variant_maintenance_sync_event(
  uuid,uuid,uuid,uuid,text,text,jsonb,jsonb
) from public, anon;

grant execute on function public.apply_product_variant_maintenance_sync_event(
  uuid,uuid,uuid,uuid,text,text,jsonb,jsonb
) to authenticated;

commit;
notify pgrst, 'reload schema';