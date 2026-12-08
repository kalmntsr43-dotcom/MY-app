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
set search_path to 'pg_catalog','public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_local_product_id uuid;
  v_remote_variant_id uuid;
  v_existing public.sync_entity_mappings%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'variant_management_role_not_allowed';
  end if;
  if p_local_variant_id is null or p_remote_product_id is null
     or p_event_key is null or length(trim(p_event_key)) < 8 or length(p_event_key) > 160
     or coalesce(jsonb_typeof(p_attributes),'') <> 'object'
     or p_retail_price < 0 or p_wholesale_price < 0 or p_reorder_level < 0 then
    raise exception 'invalid_product_variant_sync_request';
  end if;
  select * into v_existing
  from public.sync_entity_mappings
  where store_id=p_store_id and entity_type='productVariant'
    and local_entity_id=p_local_variant_id
  for update;
  if found then
    return jsonb_build_object('ok',true,'entityType','productVariant',
      'localId',p_local_variant_id,'remoteId',v_existing.remote_entity_id);
  end if;
  if not exists (
    select 1 from public.products p
    where p.id=p_remote_product_id and p.store_id=p_store_id and not p.archived
      and p.quantity=0 and p.stock_value=0
  ) then raise exception 'variant_parent_product_unavailable_or_has_legacy_stock'; end if;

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
  return jsonb_build_object('ok',true,'entityType','productVariant',
    'localId',p_local_variant_id,'remoteId',v_remote_variant_id);
end;
$function$;

revoke all on function public.apply_product_variant_sync_event(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric) from public;
grant execute on function public.apply_product_variant_sync_event(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric) to authenticated;
