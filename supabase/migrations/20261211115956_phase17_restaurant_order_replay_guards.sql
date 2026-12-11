-- Harden restaurant order retries: reject key reuse with changed payload and replay status updates safely.
begin;
alter table public.restaurant_orders add column if not exists request_hash text;

CREATE OR REPLACE FUNCTION public.create_restaurant_order(p_store_id uuid, p_idempotency_key text, p_customer_label text, p_table_label text, p_note text, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_order public.restaurant_orders%rowtype;
  v_line jsonb;
  v_addon jsonb;
  v_item public.restaurant_menu_items%rowtype;
  v_portion public.restaurant_portions%rowtype;
  v_addon_row public.restaurant_addons%rowtype;
  v_line_id uuid;
  v_line_total bigint;
  v_addon_total bigint;
  v_total bigint := 0;
  v_order_no bigint;
  v_qty integer;
  v_line_count integer := 0;
  v_request_hash text;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 160
     or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines)=0
     or length(coalesce(p_customer_label,''))>160
     or length(coalesce(p_table_label,''))>80
     or length(coalesce(p_note,''))>2000 then raise exception 'invalid_restaurant_order'; end if;

  v_request_hash := md5(jsonb_build_object(
    'customerLabel', nullif(btrim(coalesce(p_customer_label,'')),''),
    'tableLabel', nullif(btrim(coalesce(p_table_label,'')),''),
    'note', nullif(btrim(coalesce(p_note,'')),''),
    'lines', p_lines
  )::text);

  perform pg_advisory_xact_lock(hashtextextended(p_store_id::text || ':restaurant-order-number',0));

  select * into v_order from public.restaurant_orders
   where store_id=p_store_id and idempotency_key=p_idempotency_key for update;
  if found then
    if v_order.request_hash is not null and v_order.request_hash <> v_request_hash then
      raise exception 'restaurant_order_idempotency_payload_mismatch';
    end if;
    return jsonb_build_object('ok',true,'orderId',v_order.id,'orderNumber',v_order.order_number,'totalYer',v_order.total_yer,'replayed',true);
  end if;
  select coalesce(max(order_number),0)+1 into v_order_no
    from public.restaurant_orders where store_id=p_store_id;

  insert into public.restaurant_orders(store_id,order_number,idempotency_key,request_hash,customer_label,table_label,note,status,total_yer)
  values(p_store_id,v_order_no,p_idempotency_key,v_request_hash,nullif(btrim(p_customer_label),''),nullif(btrim(p_table_label),''),nullif(btrim(p_note),''),'new',0)
  returning * into v_order;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_line_count := v_line_count+1;
    if v_line_count>200 then raise exception 'restaurant_order_too_many_lines'; end if;
    select * into v_item from public.restaurant_menu_items
     where id=(v_line->>'menuItemId')::uuid and store_id=p_store_id and active for share;
    if not found then raise exception 'restaurant_menu_item_unavailable'; end if;
    select * into v_portion from public.restaurant_portions
     where id=(v_line->>'portionId')::uuid and store_id=p_store_id
       and menu_item_id=v_item.id and active for share;
    if not found then raise exception 'restaurant_portion_unavailable'; end if;
    v_qty := coalesce((v_line->>'quantity')::integer,1);
    if v_qty<>1 then raise exception 'restaurant_portion_quantity_must_be_one'; end if;
    v_addon_total:=0;
    if jsonb_typeof(coalesce(v_line->'addons','[]'::jsonb))<>'array' then raise exception 'invalid_restaurant_addons'; end if;
    for v_addon in select value from jsonb_array_elements(coalesce(v_line->'addons','[]'::jsonb))
    loop
      select * into v_addon_row from public.restaurant_addons
       where id=(v_addon->>'addonId')::uuid and store_id=p_store_id
         and menu_item_id=v_item.id and active for share;
      if not found then raise exception 'restaurant_addon_unavailable'; end if;
      v_addon_total:=v_addon_total+v_addon_row.price_yer;
      if v_addon_total>9000000000000000 then raise exception 'restaurant_total_overflow'; end if;
    end loop;
    v_line_total:=v_portion.price_yer+v_addon_total;
    if v_line_total<0 or v_line_total>9000000000000000 then raise exception 'restaurant_total_overflow'; end if;
    v_total:=v_total+v_line_total;
    if v_total>9000000000000000 then raise exception 'restaurant_total_overflow'; end if;
    v_line_id:=coalesce(nullif(v_line->>'id','')::uuid,gen_random_uuid());
    insert into public.restaurant_order_lines(store_id,order_id,menu_item_id,portion_id,item_name_snapshot,portion_label_snapshot,quantity,unit_price_yer,line_total_yer)
    values(p_store_id,v_order.id,v_item.id,v_portion.id,v_item.name,v_portion.label,1,v_portion.price_yer,v_line_total)
    returning id into v_line_id;
    for v_addon in select value from jsonb_array_elements(coalesce(v_line->'addons','[]'::jsonb))
    loop
      select * into v_addon_row from public.restaurant_addons
       where id=(v_addon->>'addonId')::uuid and store_id=p_store_id and menu_item_id=v_item.id;
      insert into public.restaurant_order_line_addons(store_id,order_line_id,menu_item_id,addon_id,addon_label_snapshot,unit_price_yer)
      values(p_store_id,v_line_id,v_item.id,v_addon_row.id,v_addon_row.label,v_addon_row.price_yer);
    end loop;
  end loop;
  update public.restaurant_orders set total_yer=v_total,updated_at=now() where id=v_order.id;
  return jsonb_build_object('ok',true,'orderId',v_order.id,'orderNumber',v_order_no,'totalYer',v_total,'replayed',false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_restaurant_order_status(p_store_id uuid, p_order_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_order public.restaurant_orders%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_status not in ('preparing','ready','delivered','cancelled') then raise exception 'invalid_restaurant_order_status'; end if;
  select * into v_order from public.restaurant_orders
   where id=p_order_id and store_id=p_store_id for update;
  if not found then raise exception 'restaurant_order_not_found'; end if;
  if v_order.status=p_status then
    return jsonb_build_object('ok',true,'orderId',v_order.id,'status',v_order.status,'replayed',true);
  end if;
  if not ((v_order.status='new' and p_status in ('preparing','cancelled'))
       or (v_order.status='preparing' and p_status in ('ready','cancelled'))
       or (v_order.status='ready' and p_status in ('delivered','cancelled'))) then
    raise exception 'restaurant_order_status_transition_denied';
  end if;
  update public.restaurant_orders set status=p_status,updated_at=now()
   where id=p_order_id returning * into v_order;
  return jsonb_build_object('ok',true,'orderId',v_order.id,'status',v_order.status,'replayed',false);
end;
$function$;

commit;
notify pgrst,'reload schema';
