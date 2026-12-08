begin;

select plan(7);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000191',
  'authenticated','authenticated','rpc-store-owner-191@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000192',
  'authenticated','authenticated','rpc-outsider-192@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
(
  '10000000-0000-4000-8000-000000000191',
  '00000000-0000-4000-8000-000000000191',
  'متجر مالك اختبار الصلاحيات','mixed'
),
(
  '10000000-0000-4000-8000-000000000192',
  '00000000-0000-4000-8000-000000000192',
  'متجر المستخدم الخارجي','mixed'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000192',true);
select set_config('request.jwt.claim.role','authenticated',true);

select throws_ok(
  $$ select public.begin_store_snapshot(
    '10000000-0000-4000-8000-000000000191',
    'outsider-snapshot-191'
  ) $$,
  '42501',
  'store_access_denied',
  'a user cannot create a snapshot for another store'
);

select throws_ok(
  $$ select public.apply_sale_sync_event(
    '10000000-0000-4000-8000-000000000191',
    '22000000-0000-4000-8000-000000000191',
    null,
    date '2026-12-08',
    0,0,0,0,0,
    'outsider-sale-191',
    '[]'::jsonb,
    null
  ) $$,
  'P0001',
  'store_access_denied',
  'a user cannot sync a sale into another store'
);

select throws_ok(
  $$ select public.apply_purchase_sync_event(
    '10000000-0000-4000-8000-000000000191',
    '22000000-0000-4000-8000-000000000192',
    null,
    date '2026-12-08',
    0,0,0,
    'outsider-purchase-191',
    '[]'::jsonb,
    null
  ) $$,
  'P0001',
  'store_access_denied',
  'a user cannot sync a purchase into another store'
);

select throws_ok(
  $$ select public.apply_expense_sync_event(
    '10000000-0000-4000-8000-000000000191',
    '22000000-0000-4000-8000-000000000193',
    '23000000-0000-4000-8000-000000000193',
    'outsider-expense-191',
    date '2026-12-08',
    1,
    'test',
    'unauthorized'
  ) $$,
  'P0001',
  'store_access_denied',
  'a user cannot sync an expense into another store'
);

select is(
  (select count(*)::integer from public.sales
   where store_id='10000000-0000-4000-8000-000000000191'),
  0,
  'rejected outsider sale creates no sale'
);

select is(
  (select count(*)::integer from public.purchases
   where store_id='10000000-0000-4000-8000-000000000191'),
  0,
  'rejected outsider purchase creates no purchase'
);

select is(
  (select count(*)::integer from public.expenses
   where store_id='10000000-0000-4000-8000-000000000191'),
  0,
  'rejected outsider expense creates no expense'
);

select * from finish();
rollback;
