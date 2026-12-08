begin;

select plan(1);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000211',
  'authenticated','authenticated','non-admin-211@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000211',true);
select set_config('request.jwt.claim.role','authenticated',true);

select throws_ok(
  $$ select * from public.admin_list_account_access() $$,
  '42501',
  'هذه العملية متاحة لمسؤول النظام فقط.',
  'a regular authenticated user cannot list account access records'
);

select * from finish();
rollback;
