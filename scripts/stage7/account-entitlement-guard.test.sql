begin;
select plan(13);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000991','authenticated','authenticated','stage7-expired@example.test','',now(),'{}','{}',now()-interval '40 days',now()),
('00000000-0000-4000-8000-000000000992','authenticated','authenticated','stage7-admin@example.test','',now(),'{}','{}',now(),now());
insert into public.app_admins(user_id) values('00000000-0000-4000-8000-000000000992');
insert into public.stores(id,owner_user_id,name,activity) values('10000000-0000-4000-8000-000000000991','00000000-0000-4000-8000-000000000991','Stage 7 preserved store','mixed');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000991',true);
select is((select access_mode from public.get_my_account_access()),'expired','unpaid expired account returns expired mode');
select is((select is_allowed from public.get_my_account_access()),false,'expired account returns boolean false, not null');
select is((select remaining_days from public.get_my_account_access()),0,'expired account has no remaining days');
select is(public.is_current_user_account_allowed(),false,'database gate denies expired account');
reset role;
-- Remove only the disposable entitlement row, not the Auth identity or store.
delete from public.account_access where user_id='00000000-0000-4000-8000-000000000991';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000991',true);
select is((select trial_started_at from public.get_my_account_access()),now()-interval '40 days','missing entitlement is recovered from original account date');
select is((select is_allowed from public.get_my_account_access()),false,'recovery does not grant another trial');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000992',true);
create temp table stage7_code as select public.create_activation_code(365,1,null) as code, public.create_activation_code(30,1,null) as monthly;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000991',true);
select lives_ok($$select public.redeem_activation_code((select code from stage7_code))$$,'expired account can renew with authorized code');
select is((select access_mode from public.get_my_account_access()),'subscription','renewal restores paid access');
select is((select count(*)::int from public.stores where id='10000000-0000-4000-8000-000000000991'),1,'renewal opens existing shop without recreating it');
select is((select subscription_until from public.get_my_account_access()),now()+interval '365 days','annual code grants exactly 365 days from expired account');
select lives_ok($$select public.redeem_activation_code((select monthly from stage7_code))$$,'monthly code renews active annual subscription');
select is((select subscription_until from public.get_my_account_access()),now()+interval '395 days','monthly renewal adds thirty days to existing expiry');
select is((select remaining_days from public.get_my_account_access()),395,'remaining days reflect stacked paid time');
select * from finish();
rollback;
