begin;

select plan(12);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000292',
  'authenticated','authenticated','restaurant-order-test-292@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000292',
  '00000000-0000-4000-8000-000000000292',
  'متجر اختبار المطعم','restaurant'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000292',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$ select public.save_restaurant_menu_item(
    '10000000-0000-4000-8000-000000000292',
    '20000000-0000-4000-8000-000000000292',
    'وجبة اختبار','وجبات',
    '[{"id":"30000000-0000-4000-8000-000000000292","label":"نفر","priceYer":5000,"active":true,"sortOrder":0}]'::jsonb,
    '[{"id":"40000000-0000-4000-8000-000000000292","label":"زيادة لحم","priceYer":1000,"active":true,"sortOrder":0}]'::jsonb,
    true
  ) $$,
  'owner can save a restaurant menu item with portions and add-ons'
);

select set_config(
  'test.first_order_result',
  public.create_restaurant_order(
    '10000000-0000-4000-8000-000000000292',
    'restaurant-order-key-292',
    null,'طاولة 1',null,
    '[{"menuItemId":"20000000-0000-4000-8000-000000000292","portionId":"30000000-0000-4000-8000-000000000292","quantity":1,"addons":[{"addonId":"40000000-0000-4000-8000-000000000292"}]}]'::jsonb
  )::text,
  true
);

select is(
  (current_setting('test.first_order_result')::jsonb->>'replayed')::boolean,
  false,
  'first order request creates a new order'
);

select is(
  (public.create_restaurant_order(
    '10000000-0000-4000-8000-000000000292',
    'restaurant-order-key-292',
    null,'طاولة 1',null,
    '[{"menuItemId":"20000000-0000-4000-8000-000000000292","portionId":"30000000-0000-4000-8000-000000000292","quantity":1,"addons":[{"addonId":"40000000-0000-4000-8000-000000000292"}]}]'::jsonb
  )->>'replayed')::boolean,
  true,
  'exact order retry returns the original order'
);

select throws_ok(
  $q$ select public.create_restaurant_order(
    '10000000-0000-4000-8000-000000000292',
    'restaurant-order-key-292',
    null,'طاولة 1','changed payload',
    '[{"menuItemId":"20000000-0000-4000-8000-000000000292","portionId":"30000000-0000-4000-8000-000000000292","quantity":1,"addons":[{"addonId":"40000000-0000-4000-8000-000000000292"}]}]'::jsonb
  ) $q$,
  'P0001',
  'restaurant_order_idempotency_payload_mismatch',
  'same order key with changed payload is rejected'
);

select is(
  (select count(*) from public.restaurant_orders
   where store_id='10000000-0000-4000-8000-000000000292'),
  1::bigint,
  'order retry does not create a duplicate'
);

select is(
  (select unit_price_yer from public.restaurant_order_line_addons
   where store_id='10000000-0000-4000-8000-000000000292'),
  1000::bigint,
  'selected add-on price is snapshotted from the server menu'
);

select set_config(
  'test.order_id',
  current_setting('test.first_order_result')::jsonb->>'orderId',
  true
);

select is(
  (public.set_restaurant_order_status(
    '10000000-0000-4000-8000-000000000292',
    current_setting('test.order_id')::uuid,
    'preparing'
  )->>'replayed')::boolean,
  false,
  'first status transition is applied'
);

select is(
  (public.set_restaurant_order_status(
    '10000000-0000-4000-8000-000000000292',
    current_setting('test.order_id')::uuid,
    'preparing'
  )->>'replayed')::boolean,
  true,
  'retrying the same status is acknowledged without a second transition'
);

select throws_ok(
  $$ select public.set_restaurant_order_status(
    '10000000-0000-4000-8000-000000000292',
    current_setting('test.order_id')::uuid,
    'delivered'
  ) $$,
  'P0001',
  'restaurant_order_status_transition_denied',
  'order cannot skip the ready stage'
);

select is((public.create_restaurant_order_checked('10000000-0000-4000-8000-000000000292','restaurant-order-key-292',null,'طاولة 1',null,'[{"menuItemId":"20000000-0000-4000-8000-000000000292","portionId":"30000000-0000-4000-8000-000000000292","quantity":1,"addons":[{"addonId":"40000000-0000-4000-8000-000000000292"}]}]'::jsonb,'[{"menuItemId":"20000000-0000-4000-8000-000000000292","portionId":"30000000-0000-4000-8000-000000000292","quantity":1,"unitPriceYer":5000,"addons":[{"addonId":"40000000-0000-4000-8000-000000000292","unitPriceYer":1000}]}]'::jsonb)->>'priceConflict')::boolean,false,'checked retry acknowledges original snapshot');
select throws_ok($q$ select public.create_restaurant_order_checked('10000000-0000-4000-8000-000000000292','restaurant-offline-price-conflict-292',null,null,null,'[{"menuItemId":"20000000-0000-4000-8000-000000000292","portionId":"30000000-0000-4000-8000-000000000292","quantity":1,"addons":[{"addonId":"40000000-0000-4000-8000-000000000292"}]}]'::jsonb,'[{"menuItemId":"20000000-0000-4000-8000-000000000292","portionId":"30000000-0000-4000-8000-000000000292","quantity":1,"unitPriceYer":4000,"addons":[{"addonId":"40000000-0000-4000-8000-000000000292","unitPriceYer":1000}]}]'::jsonb) $q$,'P0001','restaurant_order_price_conflict_uncommitted','stale price cannot create a new order');
select is((select count(*) from public.restaurant_orders where store_id='10000000-0000-4000-8000-000000000292'),1::bigint,'price conflict leaves no new order');
select * from finish();
rollback;
