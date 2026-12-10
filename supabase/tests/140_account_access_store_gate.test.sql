begin;

select plan(14);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000151',
  'authenticated','authenticated','expired-store-user@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000152',
  'authenticated','authenticated','blocked-store-user@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000153',
  'authenticated','authenticated','subscribed-store-user@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
(
  '10000000-0000-4000-8000-000000000151',
  '00000000-0000-4000-8000-000000000151',
  'متجر التجربة المنتهية','mixed'
),
(
  '10000000-0000-4000-8000-000000000152',
  '00000000-0000-4000-8000-000000000152',
  'متجر الحساب الموقوف','mixed'
),
(
  '10000000-0000-4000-8000-000000000153',
  '00000000-0000-4000-8000-000000000153',
  'متجر الاشتراك الفعال','mixed'
);

insert into public.products(id,store_id,name,quantity,unit)
values
(
  '20000000-0000-4000-8000-000000000151',
  '10000000-0000-4000-8000-000000000151',
  'منتج المتجر المنتهي',3,'piece'
),
(
  '20000000-0000-4000-8000-000000000153',
  '10000000-0000-4000-8000-000000000153',
  'منتج الاشتراك الفعال',5,'piece'
);

update public.account_access
set trial_started_at=now()-interval '31 days',
    trial_days=30,
    subscription_until=null
where user_id='00000000-0000-4000-8000-000000000151';

update public.account_access
set status='blocked'
where user_id='00000000-0000-4000-8000-000000000152';

update public.account_access
set trial_started_at=now()-interval '40 days',
    trial_days=30,
    subscription_until=now()+interval '30 days'
where user_id='00000000-0000-4000-8000-000000000153';

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000151',true);
select set_config('request.jwt.claim.role','authenticated',true);

select is(
  public.is_current_user_account_allowed(),
  false,
  'expired trial is denied at the database access boundary'
);

select is(
  public.is_store_member('10000000-0000-4000-8000-000000000151'),
  false,
  'expired account no longer qualifies as an active store member'
);

select is(
  public.current_store_role('10000000-0000-4000-8000-000000000151'),
  null,
  'expired account cannot resolve a store role'
);

select is(
  (select count(*)::integer from public.products
   where store_id='10000000-0000-4000-8000-000000000151'),
  0,
  'RLS hides store products from an expired account'
);

select throws_ok(
  $$ select public.begin_store_snapshot(
       '10000000-0000-4000-8000-000000000151','expired-snapshot-request-151'
     ) $$,
  '42501',
  'store_access_denied',
  'expired account cannot create a new-device snapshot'
);

select throws_ok(
  $$ select public.create_store_for_current_user('محل جديد','mixed',true) $$,
  '42501',
  'account_access_denied',
  'expired account cannot create another store'
);


select throws_ok(
  'insert into public.stores(id,owner_user_id,name,activity) values (''10000000-0000-4000-8000-000000000159'',''00000000-0000-4000-8000-000000000151'',''محل ممنوع'',''mixed'')',
  '42501',
  'permission denied for table stores',
  'expired account cannot bypass the store-creation RPC with a direct insert after INSERT privilege revocation'
);

update public.stores
set name='اسم معدل'
where id='10000000-0000-4000-8000-000000000151';

reset role;

select is(
  (select name from public.stores
   where id='10000000-0000-4000-8000-000000000151'),
  'متجر التجربة المنتهية',
  'expired account cannot update its store directly'
);

set local role authenticated;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000152',true);

select is(
  public.is_current_user_account_allowed(),
  false,
  'blocked account is denied at the database access boundary'
);

select is(
  public.is_store_member('10000000-0000-4000-8000-000000000152'),
  false,
  'blocked account cannot access its store membership'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000153',true);

select is(
  public.is_current_user_account_allowed(),
  true,
  'valid subscription restores account access after trial expiry'
);

select is(
  public.is_store_member('10000000-0000-4000-8000-000000000153'),
  true,
  'valid subscription preserves access to the subscribed store'
);

select is(
  public.current_store_role('10000000-0000-4000-8000-000000000153'),
  'owner',
  'subscribed owner retains the correct store role'
);

select is(
  (select count(*)::integer from public.products
   where store_id='10000000-0000-4000-8000-000000000153'),
  1,
  'subscribed account can still read its own store products'
);

select * from finish();
rollback;
