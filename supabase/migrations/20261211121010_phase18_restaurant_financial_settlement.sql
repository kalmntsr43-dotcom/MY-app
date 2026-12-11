-- Phase 18: restaurant financial settlement and safe cancellation/refund.
-- Restaurant menu/order records remain separate from inventory products.
-- The sales header is used for financial reporting; restaurant order lines remain
-- the immutable detail source and never decrement grocery/product inventory.
begin;

alter table public.sales
  add column if not exists source_type text not null default 'inventory',
  add column if not exists restaurant_order_id uuid,
  add column if not exists source_request_hash text;

alter table public.sales
  drop constraint if exists sales_source_type_check;
alter table public.sales
  add constraint sales_source_type_check
  check (source_type in ('inventory','restaurant'));

alter table public.sales
  add constraint sales_source_reference_check
  check (
    (source_type='inventory' and restaurant_order_id is null)
    or (source_type='restaurant' and restaurant_order_id is not null and source_request_hash is not null)
  );

alter table public.sales
  add constraint sales_store_restaurant_order_fkey
  foreign key (store_id,restaurant_order_id)
  references public.restaurant_orders(store_id,id)
  on delete restrict;

create unique index sales_restaurant_order_unique_idx
  on public.sales(store_id,restaurant_order_id);

create table public.restaurant_order_refunds (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  order_id uuid not null,
  sale_id uuid,
  refund_amount bigint not null default 0 check (refund_amount >= 0),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  idempotency_key text not null,
  request_hash text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id,id),
  unique (store_id,order_id),
  unique (store_id,idempotency_key),
  foreign key (store_id,order_id)
    references public.restaurant_orders(store_id,id) on delete restrict,
  foreign key (store_id,sale_id)
    references public.sales(store_id,id) on delete restrict
);

create index restaurant_order_refunds_order_idx
  on public.restaurant_order_refunds(store_id,order_id);
create index restaurant_order_refunds_sale_idx
  on public.restaurant_order_refunds(store_id,sale_id);
create index restaurant_order_refunds_created_by_idx
  on public.restaurant_order_refunds(created_by);

alter table public.restaurant_order_refunds enable row level security;
create policy restaurant_order_refunds_member_read
  on public.restaurant_order_refunds for select to authenticated
  using (public.is_store_member(store_id));
revoke all on public.restaurant_order_refunds from anon,authenticated;
grant select on public.restaurant_order_refunds to authenticated;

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
  if not exists (select 1 from public.stores s where s.id=p_store_id and s.activity='restaurant') then raise exception 'restaurant_activity_required'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager') then raise exception 'restaurant_menu_management_role_not_allowed'; end if;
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
  v_seen_addons uuid[] := array[]::uuid[];
  v_request_hash text;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if not exists (select 1 from public.stores s where s.id=p_store_id and s.activity='restaurant') then raise exception 'restaurant_activity_required'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager','cashier') then raise exception 'restaurant_order_role_not_allowed'; end if;
  if coalesce(jsonb_typeof(p_lines),'') <> 'array' then raise exception 'invalid_restaurant_order'; end if;
  if jsonb_array_length(p_lines)=0 then raise exception 'invalid_restaurant_order'; end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 160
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
    if v_qty < 1 or v_qty > 999 then raise exception 'invalid_restaurant_portion_quantity'; end if;
    v_addon_total:=0;
    if jsonb_typeof(coalesce(v_line->'addons','[]'::jsonb))<>'array' then raise exception 'invalid_restaurant_addons'; end if;
    v_seen_addons := array[]::uuid[];
    for v_addon in select value from jsonb_array_elements(coalesce(v_line->'addons','[]'::jsonb))
    loop
      select * into v_addon_row from public.restaurant_addons
       where id=(v_addon->>'addonId')::uuid and store_id=p_store_id
         and menu_item_id=v_item.id and active for share;
      if not found then raise exception 'restaurant_addon_unavailable'; end if;
      if v_addon_row.id = any(v_seen_addons) then raise exception 'duplicate_restaurant_order_addon'; end if;
      v_seen_addons := array_append(v_seen_addons,v_addon_row.id);
      v_addon_total:=v_addon_total+v_addon_row.price_yer;
      if v_addon_total>9000000000000000 then raise exception 'restaurant_total_overflow'; end if;
    end loop;
    if (v_portion.price_yer::numeric + v_addon_total::numeric) * v_qty > 9000000000000000 then raise exception 'restaurant_total_overflow'; end if;
    v_line_total:=((v_portion.price_yer::numeric + v_addon_total::numeric) * v_qty)::bigint;
    if v_line_total<0 or v_line_total>9000000000000000 then raise exception 'restaurant_total_overflow'; end if;
    v_total:=v_total+v_line_total;
    if v_total>9000000000000000 then raise exception 'restaurant_total_overflow'; end if;
    v_line_id:=coalesce(nullif(v_line->>'id','')::uuid,gen_random_uuid());
    insert into public.restaurant_order_lines(store_id,order_id,menu_item_id,portion_id,item_name_snapshot,portion_label_snapshot,quantity,unit_price_yer,line_total_yer)
    values(p_store_id,v_order.id,v_item.id,v_portion.id,v_item.name,v_portion.label,v_qty,v_portion.price_yer,v_line_total)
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
  if not exists (select 1 from public.stores s where s.id=p_store_id and s.activity='restaurant') then raise exception 'restaurant_activity_required'; end if;
  if coalesce(public.current_store_role(p_store_id),'') not in ('owner','manager','cashier') then raise exception 'restaurant_order_role_not_allowed'; end if;
  if p_status='cancelled' then raise exception 'use_cancel_restaurant_order'; end if;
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

create or replace function public.settle_restaurant_order(
  p_store_id uuid,
  p_order_id uuid,
  p_date_key date,
  p_cash_paid bigint,
  p_customer_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog','public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_order public.restaurant_orders%rowtype;
  v_sale public.sales%rowtype;
  v_credit bigint;
  v_request_hash text;
  v_idempotency_key text;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if not exists (select 1 from public.stores s where s.id=p_store_id and s.activity='restaurant') then raise exception 'restaurant_activity_required'; end if;
  v_role := coalesce(public.current_store_role(p_store_id),'');
  if v_role not in ('owner','manager','cashier') then raise exception 'restaurant_settlement_role_not_allowed'; end if;
  if p_date_key is null or p_cash_paid is null or p_cash_paid < 0 then raise exception 'invalid_restaurant_settlement'; end if;

  select * into v_order
  from public.restaurant_orders
  where store_id=p_store_id and id=p_order_id
  for update;
  if not found then raise exception 'restaurant_order_not_found'; end if;
  if v_order.status <> 'delivered' then raise exception 'restaurant_order_must_be_delivered_before_settlement'; end if;

  if p_cash_paid > v_order.total_yer then raise exception 'restaurant_cash_paid_exceeds_total'; end if;
  v_credit := v_order.total_yer - p_cash_paid;
  if v_credit > 0 and p_customer_id is null then raise exception 'restaurant_customer_required_for_credit'; end if;
  if p_customer_id is not null and not exists (
    select 1 from public.customers c where c.store_id=p_store_id and c.id=p_customer_id
  ) then raise exception 'customer_not_in_store'; end if;

  v_request_hash := md5(jsonb_build_object(
    'store_id',p_store_id,'order_id',p_order_id,
    'cash_paid',p_cash_paid,'customer_id',p_customer_id
  )::text);
  v_idempotency_key := 'restaurant-order:' || p_order_id::text;

  select * into v_sale
  from public.sales
  where store_id=p_store_id and restaurant_order_id=p_order_id
  for update;
  if found then
    if v_sale.source_request_hash is distinct from v_request_hash then
      raise exception 'restaurant_settlement_payload_mismatch';
    end if;
    return jsonb_build_object(
      'ok',true,'saleId',v_sale.id,'totalYer',v_sale.total,
      'cashPaid',v_sale.cash_paid,'creditPaid',v_sale.credit_paid,'replayed',true
    );
  end if;

  insert into public.sales(
    store_id,customer_id,date_key,subtotal,discount,total,cash_paid,credit_paid,
    status,idempotency_key,created_by,source_type,restaurant_order_id,source_request_hash
  ) values (
    p_store_id,p_customer_id,p_date_key,v_order.total_yer,0,v_order.total_yer,
    p_cash_paid,v_credit,'confirmed',v_idempotency_key,v_user_id,
    'restaurant',p_order_id,v_request_hash
  ) returning * into v_sale;

  if v_credit > 0 then
    insert into public.debts(
      store_id,party_type,customer_id,reference_id,original_amount,
      remaining_amount,date_key,settled
    ) values (
      p_store_id,'customer',p_customer_id,v_sale.id,v_credit,v_credit,p_date_key,false
    );
    update public.customers
    set balance=balance+v_credit,updated_at=now()
    where store_id=p_store_id and id=p_customer_id;
  end if;

  if p_cash_paid > 0 then
    insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
    values(p_store_id,p_cash_paid,0,p_date_key)
    on conflict (store_id) do update
      set balance=public.cash_accounts.balance+excluded.balance,updated_at=now();

    insert into public.cash_movements(
      store_id,date_key,movement_type,amount,direction,reference_id,
      description,idempotency_key,created_by
    ) values (
      p_store_id,p_date_key,'sale',p_cash_paid,'in',v_sale.id,
      'تحصيل طلب مطعم #' || v_order.order_number,v_idempotency_key,v_user_id
    );
  end if;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'restaurant.order_settled','sale',v_sale.id,
    jsonb_build_object('order_id',p_order_id,'total',v_order.total_yer,
      'cash_paid',p_cash_paid,'credit_paid',v_credit,'customer_id',p_customer_id),
    v_idempotency_key
  );

  return jsonb_build_object(
    'ok',true,'saleId',v_sale.id,'totalYer',v_order.total_yer,
    'cashPaid',p_cash_paid,'creditPaid',v_credit,'replayed',false
  );
end;
$function$;

create or replace function public.cancel_restaurant_order(
  p_store_id uuid,
  p_order_id uuid,
  p_reason text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog','public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_order public.restaurant_orders%rowtype;
  v_sale public.sales%rowtype;
  v_debt public.debts%rowtype;
  v_refund public.restaurant_order_refunds%rowtype;
  v_paid_after_sale bigint := 0;
  v_refund_amount bigint := 0;
  v_request_hash text;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then raise exception 'store_access_denied'; end if;
  if not exists (select 1 from public.stores s where s.id=p_store_id and s.activity='restaurant') then raise exception 'restaurant_activity_required'; end if;
  v_role := coalesce(public.current_store_role(p_store_id),'');
  if v_role not in ('owner','manager','cashier') then raise exception 'restaurant_cancellation_role_not_allowed'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 3 and 500
     or p_idempotency_key is null or length(p_idempotency_key) not between 8 and 160 then
    raise exception 'invalid_restaurant_cancellation';
  end if;

  select * into v_order from public.restaurant_orders
  where store_id=p_store_id and id=p_order_id for update;
  if not found then raise exception 'restaurant_order_not_found'; end if;

  v_request_hash := md5(jsonb_build_object(
    'store_id',p_store_id,'order_id',p_order_id,'reason',btrim(p_reason)
  )::text);

  select * into v_refund from public.restaurant_order_refunds
  where store_id=p_store_id and order_id=p_order_id for update;
  if found then
    if v_refund.request_hash is distinct from v_request_hash then
      raise exception 'restaurant_cancellation_payload_mismatch';
    end if;
    return jsonb_build_object(
      'ok',true,'orderId',p_order_id,'refundAmount',v_refund.refund_amount,'replayed',true
    );
  end if;

  if v_order.status='cancelled' then
    return jsonb_build_object('ok',true,'orderId',p_order_id,'refundAmount',0,'replayed',true);
  end if;

  select * into v_sale from public.sales
  where store_id=p_store_id and restaurant_order_id=p_order_id
  for update;

  if found then
    if v_role not in ('owner','manager') then raise exception 'restaurant_refund_role_not_allowed'; end if;
    if v_sale.status <> 'confirmed' then raise exception 'restaurant_sale_not_refundable'; end if;

    select * into v_debt from public.debts
    where store_id=p_store_id and reference_id=v_sale.id
      and party_type='customer'
    for update;

    if found then
      select coalesce(sum(pa.amount),0)::bigint into v_paid_after_sale
      from public.payment_allocations pa
      where pa.store_id=p_store_id and pa.debt_id=v_debt.id;

      v_refund_amount := v_sale.cash_paid + v_paid_after_sale;
      if v_debt.remaining_amount > 0 then
        update public.customers
        set balance=balance-v_debt.remaining_amount,updated_at=now()
        where store_id=p_store_id and id=v_debt.customer_id;
        update public.debts
        set remaining_amount=0,settled=true,updated_at=now()
        where store_id=p_store_id and id=v_debt.id;
      end if;
    else
      v_refund_amount := v_sale.cash_paid;
    end if;

    if v_refund_amount > 0 then
      insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
      values(p_store_id,-v_refund_amount,0,(now() at time zone 'Asia/Aden')::date)
      on conflict (store_id) do update
        set balance=public.cash_accounts.balance-excluded.balance*-1,
            updated_at=now();

      insert into public.cash_movements(
        store_id,date_key,movement_type,amount,direction,reference_id,
        description,idempotency_key,created_by
      ) values (
        p_store_id,(now() at time zone 'Asia/Aden')::date,'sale_return',v_refund_amount,'out',v_sale.id,
        'استرداد طلب مطعم #' || v_order.order_number,
        p_idempotency_key,v_user_id
      );
    end if;

    update public.sales set status='cancelled',updated_at=now()
    where store_id=p_store_id and id=v_sale.id;
  end if;

  insert into public.restaurant_order_refunds(
    store_id,order_id,sale_id,refund_amount,reason,idempotency_key,request_hash,created_by
  ) values (
    p_store_id,p_order_id,case when v_sale.id is null then null else v_sale.id end,
    v_refund_amount,btrim(p_reason),p_idempotency_key,v_request_hash,v_user_id
  ) returning * into v_refund;

  update public.restaurant_orders
  set status='cancelled',updated_at=now()
  where store_id=p_store_id and id=p_order_id;

  insert into public.audit_logs(
    store_id,actor_user_id,action,entity_type,entity_id,reason,details,idempotency_key
  ) values (
    p_store_id,v_user_id,'restaurant.order_cancelled','restaurant_order',p_order_id,
    btrim(p_reason),jsonb_build_object('sale_id',v_sale.id,'refund_amount',v_refund_amount),
    p_idempotency_key
  );

  return jsonb_build_object(
    'ok',true,'orderId',p_order_id,'refundAmount',v_refund_amount,'replayed',false
  );
end;
$function$;

revoke all on function public.settle_restaurant_order(uuid,uuid,date,bigint,uuid) from public,anon;
revoke all on function public.cancel_restaurant_order(uuid,uuid,text,text) from public,anon;
grant execute on function public.settle_restaurant_order(uuid,uuid,date,bigint,uuid) to authenticated;
grant execute on function public.cancel_restaurant_order(uuid,uuid,text,text) to authenticated;

commit;
notify pgrst,'reload schema';
