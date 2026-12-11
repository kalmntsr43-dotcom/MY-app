-- Restaurant RPC write boundary. Initial version as first applied; retry lock ordering is corrected in the following migration.
begin;
alter table public.restaurant_orders add column if not exists idempotency_key text;
create unique index if not exists restaurant_orders_store_idempotency_uidx
  on public.restaurant_orders(store_id, idempotency_key)
  where idempotency_key is not null;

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
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 160
     or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines)=0
     or length(coalesce(p_customer_label,''))>160
     or length(coalesce(p_table_label,''))>80
     or length(coalesce(p_note,''))>2000 then raise exception 'invalid_restaurant_order'; end if;

  select * into v_order from public.restaurant_orders
   where store_id=p_store_id and idempotency_key=p_idempotency_key for update;
  if found then
    return jsonb_build_object('ok',true,'orderId',v_order.id,'orderNumber',v_order.order_number,'totalYer',v_order.total_yer,'replayed',true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_store_id::text || ':restaurant-order-number',0));
  select coalesce(max(order_number),0)+1 into v_order_no
    from public.restaurant_orders where store_id=p_store_id;

  insert into public.restaurant_orders(store_id,order_number,idempotency_key,customer_label,table_label,note,status,total_yer)
  values(p_store_id,v_order_no,p_idempotency_key,nullif(btrim(p_customer_label),''),nullif(btrim(p_table_label),''),nullif(btrim(p_note),''),'new',0)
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

CREATE OR REPLACE FUNCTION public.save_restaurant_menu_item(p_store_id uuid, p_item_id uuid, p_name text, p_category_name text, p_portions jsonb, p_addons jsonb, p_active boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_item public.restaurant_menu_items%rowtype;
  v_row jsonb;
  v_id uuid;
  v_label text;
  v_price bigint;
  v_seen uuid[] := array[]::uuid[];
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if p_item_id is null or length(btrim(coalesce(p_name,''))) not between 1 and 160
     or length(btrim(coalesce(p_category_name,''))) not between 1 and 100
     or jsonb_typeof(p_portions) <> 'array' or jsonb_array_length(p_portions)=0
     or jsonb_typeof(coalesce(p_addons,'[]'::jsonb)) <> 'array' then
    raise exception 'invalid_restaurant_menu_item';
  end if;

  insert into public.restaurant_menu_items(id,store_id,name,category_name,active)
  values(p_item_id,p_store_id,btrim(p_name),btrim(p_category_name),coalesce(p_active,true))
  on conflict (id) do update set
    name=excluded.name, category_name=excluded.category_name,
    active=excluded.active, updated_at=now()
  where restaurant_menu_items.store_id=excluded.store_id
  returning * into v_item;
  if not found then raise exception 'restaurant_menu_item_identity_conflict'; end if;

  for v_row in select value from jsonb_array_elements(p_portions)
  loop
    v_id := (v_row->>'id')::uuid;
    v_label := btrim(coalesce(v_row->>'label',''));
    v_price := (v_row->>'priceYer')::bigint;
    if v_id is null or length(v_label) not between 1 and 80 or v_price < 0 then
      raise exception 'invalid_restaurant_portion';
    end if;
    if v_id = any(v_seen) then raise exception 'duplicate_restaurant_portion'; end if;
    v_seen := array_append(v_seen,v_id);
    insert into public.restaurant_portions(id,store_id,menu_item_id,label,price_yer,active,sort_order)
    values(v_id,p_store_id,p_item_id,v_label,v_price,coalesce((v_row->>'active')::boolean,true),coalesce((v_row->>'sortOrder')::integer,0))
    on conflict (id) do update set
      label=excluded.label,price_yer=excluded.price_yer,active=excluded.active,
      sort_order=excluded.sort_order,updated_at=now()
    where restaurant_portions.store_id=excluded.store_id
      and restaurant_portions.menu_item_id=excluded.menu_item_id;
    if not found then raise exception 'restaurant_portion_identity_conflict'; end if;
  end loop;
  update public.restaurant_portions set active=false,updated_at=now()
    where store_id=p_store_id and menu_item_id=p_item_id and not (id=any(v_seen));

  v_seen := array[]::uuid[];
  for v_row in select value from jsonb_array_elements(coalesce(p_addons,'[]'::jsonb))
  loop
    v_id := (v_row->>'id')::uuid;
    v_label := btrim(coalesce(v_row->>'label',''));
    v_price := coalesce((v_row->>'priceYer')::bigint,0);
    if v_id is null or length(v_label) not between 1 and 100 or v_price < 0 then
      raise exception 'invalid_restaurant_addon';
    end if;
    if v_id = any(v_seen) then raise exception 'duplicate_restaurant_addon'; end if;
    v_seen := array_append(v_seen,v_id);
    insert into public.restaurant_addons(id,store_id,menu_item_id,label,price_yer,active,sort_order)
    values(v_id,p_store_id,p_item_id,v_label,v_price,coalesce((v_row->>'active')::boolean,true),coalesce((v_row->>'sortOrder')::integer,0))
    on conflict (id) do update set
      label=excluded.label,price_yer=excluded.price_yer,active=excluded.active,
      sort_order=excluded.sort_order,updated_at=now()
    where restaurant_addons.store_id=excluded.store_id
      and restaurant_addons.menu_item_id=excluded.menu_item_id;
    if not found then raise exception 'restaurant_addon_identity_conflict'; end if;
  end loop;
  update public.restaurant_addons set active=false,updated_at=now()
    where store_id=p_store_id and menu_item_id=p_item_id
      and (cardinality(v_seen)=0 or not (id=any(v_seen)));

  return jsonb_build_object('ok',true,'itemId',p_item_id);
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
  if not ((v_order.status='new' and p_status in ('preparing','cancelled'))
       or (v_order.status='preparing' and p_status in ('ready','cancelled'))
       or (v_order.status='ready' and p_status in ('delivered','cancelled'))) then
    raise exception 'restaurant_order_status_transition_denied';
  end if;
  update public.restaurant_orders set status=p_status,updated_at=now()
   where id=p_order_id returning * into v_order;
  return jsonb_build_object('ok',true,'orderId',v_order.id,'status',v_order.status);
end;
$function$;

revoke all on function public.save_restaurant_menu_item(uuid,uuid,text,text,jsonb,jsonb,boolean) from public, anon;
revoke all on function public.create_restaurant_order(uuid,text,text,text,text,jsonb) from public, anon;
revoke all on function public.set_restaurant_order_status(uuid,uuid,text) from public, anon;
grant execute on function public.save_restaurant_menu_item(uuid,uuid,text,text,jsonb,jsonb,boolean) to authenticated;
grant execute on function public.create_restaurant_order(uuid,text,text,text,text,jsonb) to authenticated;
grant execute on function public.set_restaurant_order_status(uuid,uuid,text) to authenticated;
commit;
notify pgrst,'reload schema';