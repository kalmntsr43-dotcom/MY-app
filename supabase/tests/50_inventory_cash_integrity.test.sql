begin;

select plan(30);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000051',
  'authenticated','authenticated','inventory-cash-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity,prevent_negative_stock)
values (
  '10000000-0000-4000-8000-000000000051',
  '00000000-0000-4000-8000-000000000051',
  'متجر اختبار المخزون والصندوق','mixed',true
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values (
  '20000000-0000-4000-8000-000000000051',
  '10000000-0000-4000-8000-000000000051',
  'منتج الجرد والتلف','piece',10,1000,100,150
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000051',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.open_cash_account(
      '10000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      1000,
      'cash-opening-001'
    )
  $$,
  'owner opens the cash account with an opening balance'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000051'),
  1000::bigint,
  'opening cash balance is posted to the account'
);

select is(
  (select opening_balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000051'),
  1000::bigint,
  'opening balance is preserved separately'
);

select is(
  (select count(*)::integer from public.cash_movements
   where store_id='10000000-0000-4000-8000-000000000051'),
  1,
  'cash opening creates one cash movement'
);

select is(
  public.open_cash_account(
    '10000000-0000-4000-8000-000000000051',
    date '2026-12-08',
    1000,
    'cash-opening-001'
  ),
  (select id from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000051'),
  'cash opening replay returns the original account'
);

select throws_ok(
  $$
    select public.open_cash_account(
      '10000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      999,
      'cash-opening-001'
    )
  $$,
  'P0001',
  'idempotency_key_reused_with_different_payload',
  'cash opening rejects a changed payload under the same key'
);

select throws_ok(
  $$
    select public.open_cash_account(
      '10000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      500,
      'cash-opening-after-activity'
    )
  $$,
  'P0001',
  'cash_opening_not_allowed_after_cash_activity',
  'cash opening cannot overwrite an account after cash activity'
);

select lives_ok(
  $$
    select public.post_inventory_damage(
      '10000000-0000-4000-8000-000000000051',
      '20000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      2,
      'damage-001',
      'تلف وحدتين'
    )
  $$,
  'inventory damage reduces stock and records its cost'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000051'),
  8::numeric,
  'damage reduces product quantity'
);

set local role postgres;
select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000051'),
  800::bigint,
  'damage reduces stock value at the known average cost'
);
set local role authenticated;

set local role postgres;
select is(
  (select cost from public.damages
   where store_id='10000000-0000-4000-8000-000000000051'
     and idempotency_key='damage-001'),
  200::bigint,
  'damage record stores the calculated cost impact'
);
set local role authenticated;

select is(
  public.post_inventory_damage(
    '10000000-0000-4000-8000-000000000051',
    '20000000-0000-4000-8000-000000000051',
    date '2026-12-08',
    2,
    'damage-001',
    'تلف وحدتين'
  ),
  (select id from public.damages
   where store_id='10000000-0000-4000-8000-000000000051'
     and idempotency_key='damage-001'),
  'damage replay returns the original damage record'
);

select is(
  (select count(*)::integer from public.damages
   where store_id='10000000-0000-4000-8000-000000000051'),
  1,
  'damage replay does not duplicate the damage record'
);

select throws_ok(
  $$
    select public.post_inventory_damage(
      '10000000-0000-4000-8000-000000000051',
      '20000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      9,
      'damage-overstock-001',
      'تلف يتجاوز المخزون'
    )
  $$,
  'P0001',
  'damage_exceeds_available_stock',
  'damage cannot make stock negative when prevention is enabled'
);

select lives_ok(
  $$
    select public.post_stock_count(
      '10000000-0000-4000-8000-000000000051',
      '20000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      5,
      'stock-count-001',
      'الجرد الفعلي خمس قطع'
    )
  $$,
  'stock count reconciles system quantity to actual quantity'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000051'),
  5::numeric,
  'stock count sets the actual quantity'
);

set local role postgres;
select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000051'),
  500::bigint,
  'stock count removes cost proportionally for missing units'
);
set local role authenticated;

select is(
  (select difference from public.stock_counts
   where store_id='10000000-0000-4000-8000-000000000051'
     and idempotency_key='stock-count-001'),
  -3::numeric,
  'stock count stores the exact quantity difference'
);

select is(
  public.post_stock_count(
    '10000000-0000-4000-8000-000000000051',
    '20000000-0000-4000-8000-000000000051',
    date '2026-12-08',
    5,
    'stock-count-001',
    'الجرد الفعلي خمس قطع'
  ),
  (select id from public.stock_counts
   where store_id='10000000-0000-4000-8000-000000000051'
     and idempotency_key='stock-count-001'),
  'stock count replay returns the original count record'
);

select is(
  (select count(*)::integer from public.stock_counts
   where store_id='10000000-0000-4000-8000-000000000051'),
  1,
  'stock count replay does not duplicate the count record'
);

select lives_ok(
  $$
    select public.post_stock_count(
      '10000000-0000-4000-8000-000000000051',
      '20000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      0,
      'stock-count-zero-001',
      'نفاد المخزون'
    )
  $$,
  'stock count can reconcile a product to zero'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000051'),
  0::numeric,
  'zero stock count sets quantity to zero'
);

set local role postgres;
select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000051'),
  0::bigint,
  'zero stock count clears residual stock value'
);
set local role authenticated;

select lives_ok(
  $$
    select public.post_stock_count(
      '10000000-0000-4000-8000-000000000051',
      '20000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      3,
      'stock-count-restock-001',
      'ظهور ثلاث قطع فعلية'
    )
  $$,
  'stock count can add a positive actual quantity from zero'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000051'),
  3::numeric,
  'stock count adds the actual positive quantity'
);

set local role postgres;
select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000051'),
  300::bigint,
  'stock count values newly discovered stock using last known unit cost'
);
set local role authenticated;

select throws_ok(
  $$
    select public.post_stock_count(
      '10000000-0000-4000-8000-000000000051',
      '20000000-0000-4000-8000-000000000051',
      date '2026-12-08',
      -1,
      'stock-count-negative-001',
      'كمية غير صالحة'
    )
  $$,
  'P0001',
  'invalid_stock_count_details',
  'stock count rejects negative actual quantity'
);

select is(
  (select count(*)::integer from public.stock_movements
   where store_id='10000000-0000-4000-8000-000000000051'),
  4,
  'damage and three stock counts each create one stock movement'
);

select is(
  (select count(*)::integer from public.audit_logs
   where store_id='10000000-0000-4000-8000-000000000051'),
  5,
  'cash opening, damage, and stock counts create audit records'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000051'),
  1000::bigint,
  'inventory damage and stock counts do not mutate cash'
);

select * from finish();
rollback;
