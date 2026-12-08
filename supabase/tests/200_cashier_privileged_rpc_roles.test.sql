begin;

select plan(2);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000201',
  'authenticated','authenticated','role-owner-201@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000202',
  'authenticated','authenticated','role-cashier-202@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000201',
  '00000000-0000-4000-8000-000000000201',
  'متجر اختبار صلاحيات الكاشير','mixed'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000201',
  '00000000-0000-4000-8000-000000000202',
  'cashier',
  'active'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000202',true);
select set_config('request.jwt.claim.role','authenticated',true);

select throws_ok(
  $$ select public.apply_purchase_sync_event(
    '10000000-0000-4000-8000-000000000201',
    '22000000-0000-4000-8000-000000000201',
    null,
    date '2026-12-08',
    0,0,0,
    'cashier-purchase-201',
    '[]'::jsonb,
    null
  ) $$,
  'P0001',
  'purchase_role_not_allowed',
  'cashier cannot create a purchase through the privileged sync wrapper'
);

select throws_ok(
  $$ select public.apply_expense_sync_event(
    '10000000-0000-4000-8000-000000000201',
    '22000000-0000-4000-8000-000000000202',
    '23000000-0000-4000-8000-000000000202',
    'cashier-expense-201',
    date '2026-12-08',
    1,
    'test',
    'unauthorized cashier expense'
  ) $$,
  'P0001',
  'expense_role_not_allowed',
  'cashier cannot create an expense through the privileged sync wrapper'
);

select * from finish();
rollback;
