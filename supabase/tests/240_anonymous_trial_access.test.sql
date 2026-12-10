begin;

select plan(8);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,is_anonymous,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000241',
  'authenticated','authenticated',null,'',now(),
  '{"provider":"anonymous","providers":["anonymous"]}'::jsonb,
  '{"is_anonymous":true}'::jsonb,
  true,now(),now()
);

select ok(
  (select is_anonymous from auth.users
   where id='00000000-0000-4000-8000-000000000241'),
  'fixture is an actual anonymous Auth user'
);

select is(
  (select status from public.account_access
   where user_id='00000000-0000-4000-8000-000000000241'),
  'active',
  'anonymous signup receives an initialized active trial'
);

select is(
  (select trial_days from public.account_access
   where user_id='00000000-0000-4000-8000-000000000241'),
  30,
  'anonymous signup receives the configured 30-day trial'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000241',true);
select set_config('request.jwt.claim.role','authenticated',true);

select ok(
  public.is_current_user_account_allowed(),
  'anonymous trial is authorized while its account trial is active'
);

select isnt(
  public.create_store_for_current_user('متجر التجربة المجهولة','mixed',true),
  null::uuid,
  'anonymous trial can create its own first store through the guarded RPC'
);

select ok(
  public.is_store_member((
    select id from public.stores
    where owner_user_id='00000000-0000-4000-8000-000000000241'
  )),
  'anonymous trial is scoped to its own active store membership'
);

reset role;

update public.account_access
set trial_started_at=now()-interval '31 days',
    trial_days=30,
    subscription_until=null
where user_id='00000000-0000-4000-8000-000000000241';

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000241',true);

select ok(
  not public.is_current_user_account_allowed(),
  'expired anonymous trial loses account access'
);

select ok(
  not public.is_store_member((
    select id from public.stores
    where owner_user_id='00000000-0000-4000-8000-000000000241'
  )),
  'expired anonymous trial loses store membership authorization'
);

select * from finish();
rollback;
