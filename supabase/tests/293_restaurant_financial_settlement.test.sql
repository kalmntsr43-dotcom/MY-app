begin;

select plan(22);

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

select throws_ok(
  $order$ select public.create_restaurant_order(
    '10000000-0000-4000-8000-000000000294',
    'restaurant-null-lines-294',null,null,null,null
  ) $order$,
  'P0001','invalid_restaurant_order',
  'order RPC rejects a null line payload'
);

select throws_ok(
  $order$ select public.create_restaurant_order(
    '10000000-0000-4000-8000-000000000294',
    'restaurant-duplicate-addon-294',null,null,null,
    '[{"menuItemId":"20000000-0000-4000-8000-000000000294","portionId":"30000000-0000-4000-8000-000000000294","quantity":1,"addons":[{"addonId":"40000000-0000-4000-8000-000000000294"},{"addonId":"40000000-0000-4000-8000-000000000294"}]}]'::jsonb
  ) $order$,
  'P0001','duplicate_restaurant_order_addon',
  'order RPC rejects selecting the same add-on twice'
);

select set_config(
  'test.order_id',
  (public.create_restaurant_order(
    '10000000-0000-4000-8000-000000000294',
    'restaurant-finance-order-294',null,'طاولة 2',null,
    '[{"menuItemId":"20000000-0000-4000-8000-000000000294","portionId":"30000000-0000-4000-8000-000000000294","quantity":2,"addons":[{"addonId":"40000000-0000-4000-8000-000000000294"}]}]'::jsonb
  )->>'orderId'),
  true
);

select lives_ok(
  $$ select public.set_restaurant_order_status(
    '10000000-0000-4000-8000-000000000294',
    current_setting('test.order_id')::uuid,'preparing'
  ) $$,
  'order can enter preparation'
);
select lives_ok(
  $$ select public.set_restaurant_order_status(
    '10000000-0000-4000-8000-000000000294',
    current_setting('test.order_id')::uuid,'ready'
  ) $$,
  'order can become ready'
);
select lives_ok(
  $$ select public.set_restaurant_order_status(
    '10000000-0000-4000-8000-000000000294',
    current_setting('test.order_id')::uuid,'delivered'
  ) $$,
  'order can be delivered'
);

select set_config(
  'test.settlement',
  public.settle_restaurant_order(
    '10000000-0000-4000-8000-000000000294',
    current_setting('test.order_id')::uuid,
    (now() at time zone 'Asia/Aden')::date,7000,
    '50000000-0000-4000-8000-000000000294'
  )::text,
  true
);

select is(
  (current_setting('test.settlement')::jsonb->>'creditPaid')::bigint,
  5000::bigint,
  'settlement splits 7000 cash and 5000 customer credit'
);
select is(
  (select total_yer from public.restaurant_orders where store_id='10000000-0000-4000-8000-000000000294' and id=current_setting('test.order_id')::uuid),
  12000::bigint,
  'restaurant order quantity multiplies portion and add-on prices'
);

select is(
  (select count(*) from public.sales
   where store_id='10000000-0000-4000-8000-000000000294'
     and source_type='restaurant' and restaurant_order_id=current_setting('test.order_id')::uuid),
  1::bigint,
  'restaurant settlement creates one financial sale header'
);
select is(
  (select count(*) from public.sale_lines
   where store_id='10000000-0000-4000-8000-000000000294'
     and sale_id=(current_setting('test.settlement')::jsonb->>'saleId')::uuid),
  0::bigint,
  'restaurant settlement does not create fake inventory sale lines'
);
select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000294'),
  7000::bigint,
  'cash account receives only the cash-paid amount'
);
select is(
  (select balance from public.customers
   where store_id='10000000-0000-4000-8000-000000000294'
     and id='50000000-0000-4000-8000-000000000294'),
  5000::bigint,
  'customer balance receives the credit portion'
);
select lives_ok(
  $payment$ select public.post_payment(
    '10000000-0000-4000-8000-000000000294',
    (now() at time zone 'Asia/Aden')::date,
    'customer',
    '50000000-0000-4000-8000-000000000294',
    2000,
    'restaurant-credit-payment-294',
    jsonb_build_array(jsonb_build_object(
      'allocation_id','60000000-0000-4000-8000-000000000294',
      'allocation_order',1,
      'debt_id',(select id from public.debts where store_id='10000000-0000-4000-8000-000000000294' and reference_id=(current_setting('test.settlement')::jsonb->>'saleId')::uuid),
      'amount',2000
    )),
    'cash',
    'دفعة جزئية لاختبار استرداد المطعم'
  ) $payment$,
  'customer can partially pay the restaurant credit balance'
);

select is(
  (select balance from public.customers where store_id='10000000-0000-4000-8000-000000000294' and id='50000000-0000-4000-8000-000000000294'),
  3000::bigint,
  'partial customer payment reduces the outstanding restaurant debt'
);

select is(
  (public.settle_restaurant_order(
    '10000000-0000-4000-8000-000000000294',
    current_setting('test.order_id')::uuid,
    (now() at time zone 'Asia/Aden')::date+1,7000,
    '50000000-0000-4000-8000-000000000294'
  )->>'replayed')::boolean,
  true,
  'same settlement retry returns original sale even on a later date'
);
select throws_ok(
  $$ select public.settle_restaurant_order(
    '10000000-0000-4000-8000-000000000294',
    current_setting('test.order_id')::uuid,
    (now() at time zone 'Asia/Aden')::date,8000,
    '50000000-0000-4000-8000-000000000294'
  ) $$,
  'P0001','restaurant_settlement_payload_mismatch',
  'settlement cannot be replayed with changed payment values'
);

select set_config(
  'test.refund',
  public.cancel_restaurant_order(
    '10000000-0000-4000-8000-000000000294',
    current_setting('test.order_id')::uuid,
    'إلغاء طلب بعد التحصيل','restaurant-refund-key-294'
  )::text,
  true
);
select is(
  (current_setting('test.refund')::jsonb->>'refundAmount')::bigint,
  9000::bigint,
  'refund returns original cash plus later debt payments; unpaid credit is cleared'
);
select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000294'),
  0::bigint,
  'cash refund reverses the original cash receipt'
);
select is(
  (select balance from public.customers
   where store_id='10000000-0000-4000-8000-000000000294'
     and id='50000000-0000-4000-8000-000000000294'),
  0::bigint,
  'cancellation clears the unpaid customer debt balance'
);
select is(
  (select status from public.sales
   where store_id='10000000-0000-4000-8000-000000000294'
     and restaurant_order_id=current_setting('test.order_id')::uuid),
  'cancelled',
  'refunded restaurant sale is marked cancelled'
);
select is(
  (public.cancel_restaurant_order(
    '10000000-0000-4000-8000-000000000294',
    current_setting('test.order_id')::uuid,
    'إلغاء طلب بعد التحصيل','restaurant-refund-key-294'
  )->>'replayed')::boolean,
  true,
  'cancellation retry does not refund twice'
);

select set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000000295',
  true
);
select throws_ok(
  $$ select public.save_restaurant_menu_item(
    '10000000-0000-4000-8000-000000000294',
    '20000000-0000-4000-8000-000000000296',
    'غير مسموح','وجبات',
    '[{"id":"30000000-0000-4000-8000-000000000296","label":"نفر","priceYer":1}]'::jsonb,
    '[]'::jsonb,true
  ) $$,
  'P0001','restaurant_menu_management_role_not_allowed',
  'cashier cannot change the restaurant menu'
);

select * from finish();
rollback;
