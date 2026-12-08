begin;

select plan(25);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000121',
  'authenticated','authenticated','trial-user-one@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000122',
  'authenticated','authenticated','trial-user-two@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000123',
  'authenticated','authenticated','trial-user-three@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000124',
  'authenticated','authenticated','trial-user-four@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000125',
  'authenticated','authenticated','trial-system-admin@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.app_admins(user_id)
values ('00000000-0000-4000-8000-000000000125');

create temporary table generated_activation_codes (
  label text primary key,
  code text not null
);
grant select,insert,update on generated_activation_codes to authenticated;

select is(
  (select count(*)::integer from public.account_access
   where user_id in (
     '00000000-0000-4000-8000-000000000121',
     '00000000-0000-4000-8000-000000000122',
     '00000000-0000-4000-8000-000000000123',
     '00000000-0000-4000-8000-000000000124',
     '00000000-0000-4000-8000-000000000125'
   )),
  5,
  'auth user creation automatically initializes one account trial row'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000121',true);
select set_config('request.jwt.claim.role','authenticated',true);

select is(
  (select access_mode from public.get_my_account_access()),
  'trial',
  'new account starts in trial access mode'
);

select is(
  (select trial_days from public.get_my_account_access()),
  30,
  'new account receives the configured 30-day trial'
);

select is(
  (select is_allowed from public.get_my_account_access()),
  true,
  'active trial grants application access'
);

select throws_ok(
  $$ select public.create_activation_code(30,1,null) $$,
  '42501',
  'هذه العملية متاحة لمسؤول النظام فقط.',
  'ordinary account cannot create activation codes'
);

select throws_ok(
  $$ select * from public.admin_list_account_access() $$,
  '42501',
  'هذه العملية متاحة لمسؤول النظام فقط.',
  'ordinary account cannot list all account access records'
);

select is(
  (select count(*)::integer from public.account_access
   where user_id='00000000-0000-4000-8000-000000000122'),
  0,
  'row-level security prevents one user from reading another account access row'
);

select throws_ok(
  $$ update public.account_access set status='blocked'
     where user_id='00000000-0000-4000-8000-000000000122' $$,
  '42501',
  'permission denied for table account_access',
  'ordinary account cannot directly update account access'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000125',true);

select lives_ok(
  $$
    insert into generated_activation_codes(label,code)
    values ('shared',public.create_activation_code(90,2,now()+interval '7 days'))
  $$,
  'system admin creates a 90-day code with two redemptions'
);

select is(
  (select length(code)::integer from generated_activation_codes where label='shared'),
  24,
  'activation code is returned once as a 24-character random token'
);

select is(
  (select count(*)::integer from public.admin_list_account_access()),
  5,
  'system admin can list all account access records'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000121',true);

select lives_ok(
  $$
    select public.redeem_activation_code(
      (select code from generated_activation_codes where label='shared')
    )
  $$,
  'first account redeems a valid activation code'
);

select is(
  (select access_mode from public.get_my_account_access()),
  'subscription',
  'successful redemption changes access mode to subscription'
);

select ok(
  (select subscription_until > now()+interval '119 days'
   from public.account_access
   where user_id='00000000-0000-4000-8000-000000000121'),
  'subscription duration extends from the later of current time and trial expiry'
);

select throws_ok(
  $$
    select public.redeem_activation_code(
      (select code from generated_activation_codes where label='shared')
    )
  $$,
  '23505',
  'سبق استخدام هذا الكود على هذا الحساب.',
  'same account cannot redeem the same activation code twice'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000122',true);

select lives_ok(
  $$
    select public.redeem_activation_code(
      (select code from generated_activation_codes where label='shared')
    )
  $$,
  'second account can redeem the same code while redemption capacity remains'
);

reset role;

select is(
  (select redeemed_count from public.activation_codes ac
   where exists (
     select 1 from generated_activation_codes g
     where g.label='shared' and ac.code_hash=crypt(g.code,ac.code_hash)
   )),
  2,
  'activation code redemption counter reaches its configured maximum'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000123',true);

select throws_ok(
  $$
    select public.redeem_activation_code(
      (select code from generated_activation_codes where label='shared')
    )
  $$,
  '22023',
  'كود التفعيل غير صحيح أو منتهي أو استُنفدت مرات استخدامه.',
  'third account cannot redeem an exhausted code'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000125',true);

select lives_ok(
  $$
    insert into generated_activation_codes(label,code)
    values ('expired',public.create_activation_code(30,1,now()+interval '1 day'))
  $$,
  'system admin creates a code with an expiry date'
);

reset role;

update public.activation_codes ac
set expires_at=now()-interval '1 day'
where exists (
  select 1 from generated_activation_codes g
  where g.label='expired' and ac.code_hash=crypt(g.code,ac.code_hash)
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000123',true);

select throws_ok(
  $$
    select public.redeem_activation_code(
      (select code from generated_activation_codes where label='expired')
    )
  $$,
  '22023',
  'كود التفعيل غير صحيح أو منتهي أو استُنفدت مرات استخدامه.',
  'expired activation code is rejected'
);

select throws_ok(
  $$
    select public.set_account_access_status(
      '00000000-0000-4000-8000-000000000124','blocked'
    )
  $$,
  '42501',
  'هذه العملية متاحة لمسؤول النظام فقط.',
  'ordinary account cannot block another account'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000125',true);

select lives_ok(
  $$
    select public.set_account_access_status(
      '00000000-0000-4000-8000-000000000124','blocked'
    )
  $$,
  'system admin can block an account'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000124',true);

select is(
  (select is_allowed from public.get_my_account_access()),
  false,
  'blocked account is denied application access'
);

select throws_ok(
  $$
    select public.redeem_activation_code(
      (select code from generated_activation_codes where label='shared')
    )
  $$,
  '42501',
  'الحساب موقوف. تواصل مع إدارة التطبيق.',
  'blocked account cannot redeem even an otherwise valid code'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000125',true);

select throws_ok(
  $$
    select public.set_account_access_status(
      '00000000-0000-4000-8000-000000000125','blocked'
    )
  $$,
  '42501',
  'لا يمكن لمسؤول النظام إيقاف حسابه بنفسه.',
  'system admin cannot block their own account'
);

select * from finish();
rollback;
