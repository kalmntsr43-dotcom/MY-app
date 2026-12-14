begin;

select no_plan();

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000294',
  'authenticated','authenticated','restaurant-finance-owner-294@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000295',
  'authenticated','authenticated','restaurant-finance-cashier-295@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000294',
  '00000000-0000-4000-8000-000000000294',
  'Restaurant financial test','restaurant'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000294',
  '00000000-0000-4000-8000-000000000295',
  'cashier','active'
);

insert into public.customers(id,store_id,name,phone,credit_limit,balance)
values (
  '50000000-0000-4000-8000-000000000294',
  '10000000-0000-4000-8000-000000000294',
  'عميل اختبار المطعم',null,100000,0
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000294',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$ select public.save_restaurant_menu_item(
    '10000000-0000-4000-8000-000000000294',
    '20000000-0000-4000-8000-000000000294',
    'وجبة مالية','وجبات',
    '[{"id":"30000000-0000-4000-8000-000000000294","label":"نفر","priceYer":5000,"active":true,"sortOrder":0}]'::jsonb,
    '[{"id":"40000000-0000-4000-8000-000000000294","label":"زيادة","priceYer":1000,"active":true,"sortOrder":0}]'::jsonb,
    true
  ) $$,
  'owner can save restaurant menu'
);


create function pg_temp.shop() returns uuid language sql as $$select '10000000-0000-4000-8000-000000000294'::uuid$$;
create function pg_temp.customer() returns uuid language sql as $$select '50000000-0000-4000-8000-000000000294'::uuid$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Aden')::date$$;
create function pg_temp.order_for(k text) returns uuid language plpgsql as $$
declare o uuid;
begin
 o:=(public.create_restaurant_order(pg_temp.shop(),k,null,null,null,
 '[{"menuItemId":"20000000-0000-4000-8000-000000000294","portionId":"30000000-0000-4000-8000-000000000294","quantity":2,"addons":[{"addonId":"40000000-0000-4000-8000-000000000294"}]}]'::jsonb)->>'orderId')::uuid;
 perform public.set_restaurant_order_status(pg_temp.shop(),o,'preparing');
 perform public.set_restaurant_order_status(pg_temp.shop(),o,'ready');
 perform public.set_restaurant_order_status(pg_temp.shop(),o,'delivered');
 return o;
end;$$;
select set_config('db01.credit_order',pg_temp.order_for('db01-credit-order-294')::text,true);
reset role;
update public.customers set credit_limit=1000 where id=pg_temp.customer();
set local role authenticated;
select throws_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.credit_order')::uuid,pg_temp.today(),0,pg_temp.customer())$q$,'P0001','customer_credit_limit_exceeded','over-limit settlement is rejected before posting');
select is((select balance from public.customers where id=pg_temp.customer()),0::bigint,'over-limit settlement changes no customer balance');
select is((select count(*) from public.sales where store_id=pg_temp.shop()),0::bigint,'over-limit settlement creates no sale');
reset role;
update public.customers set credit_limit=12000 where id=pg_temp.customer();
set local role authenticated;
select lives_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.credit_order')::uuid,pg_temp.today(),0,pg_temp.customer())$q$,'exact credit limit is permitted');
select set_config('db01.cash_order',pg_temp.order_for('db01-cash-order-294')::text,true);
select lives_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.cash_order')::uuid,pg_temp.today(),12000,null)$q$,'cash order settles');
select lives_ok($q$select public.post_cash_adjustment_with_policy(pg_temp.shop(),pg_temp.today(),'out',12000,'test owner withdrawal','db01-withdraw-294',false)$q$,'cash exhausted by authorized withdrawal');
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.cash_order')::uuid,'test refund','db01-refund-294')$q$,'P0001','insufficient_cash_balance_for_refund','refund cannot create unapproved deficit');
select is((select balance from public.cash_accounts where store_id=pg_temp.shop()),0::bigint,'failed refund does not create deficit');
select is((select status from public.sales where store_id=pg_temp.shop() and restaurant_order_id=current_setting('db01.cash_order')::uuid),'confirmed','failed refund does not cancel invoice');
select lives_ok($q$select public.post_cash_adjustment_with_policy(pg_temp.shop(),pg_temp.today(),'in',12000,'test cash restored','db01-deposit-294',false)$q$,'cash made available');
select lives_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.cash_order')::uuid,'test refund','db01-refund-294')$q$,'funded refund allowed');
select is((select restaurant_cancelled_date_key from public.sales where store_id=pg_temp.shop() and restaurant_order_id=current_setting('db01.cash_order')::uuid),pg_temp.today(),'authoritative cancellation business date saved');
select lives_ok($q$select public.apply_day_close_sync_event(pg_temp.shop(),'55000000-0000-4000-8000-000000000294',pg_temp.today(),0,0,0,null,'db01-close-294')$q$,'close exact cash after refunded order');
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.credit_order')::uuid,'test credit cancellation','db01-credit-refund-294')$q$,'P0001','inventory_day_closed','zero-cash credit cancellation rejected on closed day');
select is((select balance from public.customers where id=pg_temp.customer()),12000::bigint,'closed-day rejection retains full customer balance');
select is((select remaining_amount from public.debts where store_id=pg_temp.shop() and customer_id=pg_temp.customer()),12000::bigint,'closed-day rejection retains full debt');
select is((select status from public.sales where store_id=pg_temp.shop() and restaurant_order_id=current_setting('db01.credit_order')::uuid),'confirmed','closed-day rejection retains sale');
select is((public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.cash_order')::uuid,'test refund','db01-refund-294')->>'replayed')::boolean,true,'completed cancellation replay works after close');
select is((public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.credit_order')::uuid,pg_temp.today(),0,pg_temp.customer())->>'replayed')::boolean,true,'completed settlement replay works after close');
select * from finish();
rollback;
