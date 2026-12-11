begin;

-- Add the new wire type without removing any existing receipt entity types.
do $preflight$
begin
  if exists (
    select 1
    from public.sync_event_receipts
    where entity_type not in (
      'product','customer','supplier','debt','cashAccount','productVariant'
    )
  ) then
    raise exception 'unexpected_sync_event_receipt_entity_type_found; refusing constraint replacement';
  end if;
end;
$preflight$;

alter table public.sync_event_receipts
  drop constraint sync_event_receipts_entity_type_check;

alter table public.sync_event_receipts
  add constraint sync_event_receipts_entity_type_check
  check (entity_type = any (array[
    'product'::text,
    'customer'::text,
    'supplier'::text,
    'debt'::text,
    'cashAccount'::text,
    'productVariant'::text
  ]));

create or replace function public.apply_product_variant_sync_event(
  p_store_id uuid,
  p_local_variant_id uuid,
  p_remote_product_id uuid,
  p_event_key text,
  p_sku text default null,
  p_barcode text default null,
  p_size text default null,
  p_color text default null,
  p_model text default null,
  p_attributes jsonb default '{}'::jsonb,
  p_retail_price bigint default 0,
  p_wholesale_price bigint default 0,
  p_reorder_level numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_remote_variant_id uuid;
  v_product public.products%rowtype;
  v_variant_quantity numeric;
  v_variant_stock_value numeric;
  v_active_variant_count bigint;
  v_existing public.sync_entity_mappings%rowtype;
  v_receipt public.sync_event_receipts%rowtype;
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
  if p_local_variant_id is null or p_remote_product_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8 or length(p_event_key) > 160
     or p_attributes is null or jsonb_typeof(p_attributes) <> 'object'
     or p_retail_price is null or p_retail_price < 0
     or p_wholesale_price is null or p_wholesale_price < 0
     or p_reorder_level is null or p_reorder_level < 0 then
    raise exception 'invalid_product_variant_sync_request' using errcode = '22023';
  end if;

  -- Lock order is always event identity first, then local entity identity.
  -- Same-key retries serialize into an exact receipt replay; different keys
  -- racing for one local UUID serialize and the loser fails closed.
  perform pg_advisory_xact_lock(hashtextextended(
    'productVariant:event:' || p_store_id::text || ':' || p_event_key, 0
  ));
  perform pg_advisory_xact_lock(hashtextextended(
    'productVariant:local:' || p_store_id::text || ':' || p_local_variant_id::text, 0
  ));

  v_request_hash := md5(jsonb_build_object(
    'event_type','productVariant.created',
    'store_id',p_store_id,
    'local_variant_id',p_local_variant_id,
    'remote_product_id',p_remote_product_id,
    'sku',nullif(trim(p_sku),''),
    'barcode',nullif(trim(p_barcode),''),
    'size',nullif(trim(p_size),''),
    'color',nullif(trim(p_color),''),
    'model',nullif(trim(p_model),''),
    'attributes',p_attributes,
    'retail_price',p_retail_price,
    'wholesale_price',p_wholesale_price,
    'reorder_level',p_reorder_level
  )::text);

  select * into v_receipt
  from public.sync_event_receipts
  where store_id=p_store_id and event_key=p_event_key
  for update;

  if found then
    if v_receipt.event_type <> 'productVariant.created'
       or v_receipt.entity_type <> 'productVariant'
       or v_receipt.local_entity_id <> p_local_variant_id
       or v_receipt.request_hash <> v_request_hash then
      raise exception 'product_variant_event_idempotency_conflict' using errcode = 'P0001';
    end if;
    return v_receipt.result;
  end if;

  select * into v_existing
  from public.sync_entity_mappings
  where store_id=p_store_id
    and entity_type='productVariant'
    and local_entity_id=p_local_variant_id
  for update;

  if found then
    if v_existing.source_event_key = p_event_key then
      raise exception 'product_variant_mapping_missing_receipt' using errcode = '55000';
    end if;
    raise exception 'product_variant_local_identity_already_mapped' using errcode = '23505';
  end if;

  -- Follow the same parent-before-variant lock order used by sale/purchase RPCs.
  -- This serializes variant creation against stock-changing operations.
  select * into v_product
  from public.products p
  where p.id=p_remote_product_id
    and p.store_id=p_store_id
    and not p.archived
    and p.unit='piece'
  for update;

  if not found then
    raise exception 'variant_parent_product_unavailable_or_has_legacy_stock' using errcode = '23514';
  end if;

  perform pv.id
  from public.product_variants pv
  where pv.store_id=p_store_id
    and pv.product_id=p_remote_product_id
    and not pv.archived
  order by pv.id
  for update;

  select count(*), coalesce(sum(pv.quantity),0), coalesce(sum(pv.stock_value),0)
    into v_active_variant_count, v_variant_quantity, v_variant_stock_value
  from public.product_variants pv
  where pv.store_id=p_store_id
    and pv.product_id=p_remote_product_id
    and not pv.archived;

  if v_product.quantity <> trunc(v_product.quantity)
     or v_variant_quantity <> trunc(v_variant_quantity)
     or v_variant_quantity <> v_product.quantity
     or v_variant_stock_value <> v_product.stock_value then
    raise exception 'variant_parent_stock_does_not_match_active_variant_aggregate'
      using errcode = '23514';
  end if;

  insert into public.product_variants(
    store_id,product_id,sku,barcode,size,color,model,attributes,
    quantity,stock_value,unit_cost,retail_price,wholesale_price,reorder_level,archived
  ) values (
    p_store_id,p_remote_product_id,nullif(trim(p_sku),''),nullif(trim(p_barcode),''),
    nullif(trim(p_size),''),nullif(trim(p_color),''),nullif(trim(p_model),''),
    p_attributes,0,0,0,p_retail_price,p_wholesale_price,p_reorder_level,false
  ) returning id into v_remote_variant_id;

  insert into public.sync_entity_mappings(
    store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
  ) values (
    p_store_id,'productVariant',p_local_variant_id,v_remote_variant_id,p_event_key,v_user_id
  );

  v_result := jsonb_build_object(
    'ok',true,
    'eventType','productVariant.created',
    'entityType','productVariant',
    'localId',p_local_variant_id,
    'remoteId',v_remote_variant_id
  );

  insert into public.sync_event_receipts(
    store_id,event_key,event_type,entity_type,local_entity_id,
    remote_entity_id,result,request_hash,created_by
  ) values (
    p_store_id,p_event_key,'productVariant.created','productVariant',
    p_local_variant_id,v_remote_variant_id,v_result,v_request_hash,v_user_id
  );

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'sync.product_variant_created','productVariant',v_remote_variant_id,
    jsonb_build_object(
      'local_variant_id',p_local_variant_id,
      'remote_product_id',p_remote_product_id,
      'event_key',p_event_key
    ),p_event_key
  );

  return v_result;
end;
$function$;

alter function public.apply_product_variant_sync_event(
  uuid,uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric
) owner to postgres;

revoke all on function public.apply_product_variant_sync_event(
  uuid,uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric
) from public, anon;

grant execute on function public.apply_product_variant_sync_event(
  uuid,uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric
) to authenticated;

commit;
notify pgrst, 'reload schema';
