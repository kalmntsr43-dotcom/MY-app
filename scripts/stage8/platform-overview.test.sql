begin;
select plan(9);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000001801','authenticated','authenticated','stage8-admin@example.test','',now(),'{}','{}',now(),now()),
('00000000-0000-4000-8000-000000001802','authenticated','authenticated','stage8-merchant@example.test','',now(),'{}','{}',now(),now());
insert into public.app_admins(user_id) values('00000000-0000-4000-8000-000000001801');
insert into public.stores(id,owner_user_id,name,activity) values('10000000-0000-4000-8000-000000001802','00000000-0000-4000-8000-000000001802','Stage8 store','mixed');
create temp table expected_overview as select (select count(*) from public.stores) as stores,(select count(*) from public.account_access) as accounts;
grant select on expected_overview to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000001802',true);
select throws_ok($$select public.admin_platform_overview()$$,'42501','subscription_admin_required','merchant denied global overview');
select throws_ok($$select private.admin_platform_overview_impl()$$,'42501','subscription_admin_required','private helper enforces same guard');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000001801',true);
select is((public.admin_platform_overview()->'stores'->>'total')::bigint,(select stores from expected_overview),'counts all stores without list truncation');
select is((public.admin_platform_overview()->'accounts'->>'total')::bigint,(select accounts from expected_overview),'counts all entitlement rows');
select is((select sum((item->>'total')::bigint)::bigint from jsonb_array_elements(public.admin_platform_overview()->'activities') item),(select stores from expected_overview),'activities reconcile to store count');
select ok(not (public.admin_platform_overview() ? 'email') and not (public.admin_platform_overview() ? 'sales'),'aggregate excludes identity and financial data');
select ok(not has_function_privilege('anon','public.admin_platform_overview()','execute'),'anonymous role cannot execute overview');
reset role;
update public.account_access set status='blocked' where user_id='00000000-0000-4000-8000-000000001801';
set local role authenticated;
select throws_ok($$select public.admin_platform_overview()$$,'42501','subscription_admin_required','blocked administrator denied');
reset role;
select is((select count(*)::int from public.stores where id='10000000-0000-4000-8000-000000001802'),1,'overview does not mutate stores');
select * from finish();
rollback;
