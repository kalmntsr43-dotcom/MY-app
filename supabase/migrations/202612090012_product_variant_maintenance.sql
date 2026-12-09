create or replace function public.update_product_variant_sync_event(
  p_store_id uuid,
  p_remote_variant_id uuid,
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
  v_variant public.product_variants%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'variant_management_role_not_allowed';
  end if;
  if p_remote_variant_id is null or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 or coalesce(jsonb_typeof(p_attributes),'') <> 'object'
     or p_retail_price < 0 or p_wholesale_price < 0 or p_reorder_level < 0 then
    raise exception 'invalid_product_variant_update';
  end if;
  select * into v_variant from public.product_variants
   where id=p_remote_variant_id and store_id=p_store_id for update;
  if not found then raise exception 'product_variant_not_found'; end if;
  if v_variant.archived then raise exception 'product_variant_archived'; end if;
  update public.product_variants set
    sku=nullif(trim(p_sku),''), barcode=nullif(trim(p_barcode),''),
    size=nullif(trim(p_size),''), color=nullif(trim(p_color),''), model=nullif(trim(p_model),''),
    attributes=p_attributes, retail_price=p_retail_price,
    wholesale_price=p_wholesale_price, reorder_level=p_reorder_level,
    updated_at=now()
  where id=p_remote_variant_id and store_id=p_store_id;
  return jsonb_build_object('ok',true,'entityType','productVariant',
    'localId',null,'remoteId',p_remote_variant_id);
end;
$function$;

create or replace function public.archive_product_variant_sync_event(
  p_store_id uuid,
  p_remote_variant_id uuid,
  p_event_key text
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog','public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_variant public.product_variants%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then
    raise exception 'variant_management_role_not_allowed';
  end if;
  if p_remote_variant_id is null or p_event_key is null or length(trim(p_event_key)) < 8
     or length(p_event_key) > 160 then raise exception 'invalid_product_variant_archive'; end if;
  select * into v_variant from public.product_variants
   where id=p_remote_variant_id and store_id=p_store_id for update;
  if not found then raise exception 'product_variant_not_found'; end if;
  if v_variant.quantity <> 0 or v_variant.stock_value <> 0 then
    raise exception 'product_variant_has_stock';
  end if;
  update public.product_variants set archived=true, updated_at=now()
   where id=p_remote_variant_id and store_id=p_store_id;
  return jsonb_build_object('ok',true,'entityType','productVariant',
    'localId',null,'remoteId',p_remote_variant_id);
end;
$function$;

revoke all on function public.update_product_variant_sync_event(uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric) from public;
revoke all on function public.archive_product_variant_sync_event(uuid,uuid,text) from public;
grant execute on function public.update_product_variant_sync_event(uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric) to authenticated;
grant execute on function public.archive_product_variant_sync_event(uuid,uuid,text) to authenticated;
