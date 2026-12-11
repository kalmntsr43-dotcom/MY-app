begin;
select plan(23);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000001801','authenticated','authenticated','stage8-admin@example.test','',now(),'{}','{}',now(),now()),
('00000000-0000-4000-8000-000000001802','authenticated','authenticated','stage8-merchant@example.test','',now(),'{}','{}',now(),now());
insert into public.app_admins(user_id) values('00000000-0000-4000-8000-000000001801');
insert into public.stores(id,owner_user_id,name,activity) values
('10000000-0000-4000-8000-000000001802','00000000-0000-4000-8000-000000001802','Stage8 store','grocery'),
('10000000-0000-4000-8000-000000001803','00000000-0000-4000-8000-000000001802','Stage8 second store','restaurant');
create temp table expected_overview as select (select count(*) from public.stores) as stores,(select count(*) from public.account_access) as accounts;
grant select on expected_overview to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000001802',true);
select throws_ok($$select public.admin_platform_overview()$$,'42501','subscription_admin_required','merchant denied global overview');
select throws_ok($$select public.admin_list_platform_accounts()$$,'42501','subscription_admin_required','merchant denied account directory');
select throws_ok($$select public.admin_list_platform_stores()$$,'42501','subscription_admin_required','merchant denied store directory');
select throws_ok($$select private.admin_platform_overview_impl()$$,'42501','subscription_admin_required','private overview helper enforces guard');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000001801',true);
select is((public.admin_platform_overview()->'stores'->>'total')::bigint,(select stores from expected_overview),'overview counts all stores');
select is((public.admin_platform_overview()->'accounts'->>'total')::bigint,(select accounts from expected_overview),'overview counts all entitlement rows');
select is((select sum((item->>'total')::bigint)::bigint from jsonb_array_elements(public.admin_platform_overview()->'activities') item),(select stores from expected_overview),'activities reconcile to store count');
select ok((public.admin_platform_overview()->'database'->>'size_bytes')::bigint>0,'database health returns nonzero size');
select ok(exists(select 1 from pg_indexes where schemaname='public' and indexname='account_access_admin_page_idx'),'account pagination index exists');
select ok(exists(select 1 from pg_indexes where schemaname='public' and indexname='stores_admin_page_idx'),'store pagination index exists');
select ok(exists(select 1 from pg_indexes where schemaname='public' and indexname='store_memberships_admin_active_idx'),'active membership count index exists');
select is((public.admin_list_platform_accounts(1,0,'','all')->>'total')::bigint,(select accounts from expected_overview),'account directory total matches account table');
select is(jsonb_array_length(public.admin_list_platform_accounts(1,0,'','all')->'items'),1,'account directory respects page limit');
select is((public.admin_list_platform_accounts(1,1,'','all')->>'offset')::int,1,'account directory offset is honored');
select is((public.admin_list_platform_accounts(25,0,'stage8-merchant@example.test','all')->>'total')::bigint,1::bigint,'account directory search is server-side');
select is((public.admin_list_platform_stores(25,0,'','grocery','all')->>'total')::bigint,1::bigint,'store activity filter is server-side');
select is((public.admin_list_platform_stores(1,0,'stage8','','all')->>'total')::bigint,2::bigint,'store search returns matching names');
select is(jsonb_array_length(public.admin_list_platform_stores(1,0,'','','all')->'items'),1,'store directory respects page limit');
select ok(not ((public.admin_list_platform_stores(25,0,'','','all')->'items'->0) ? 'sales') and not ((public.admin_list_platform_stores(25,0,'','','all')->'items'->0) ? 'balance') and not ((public.admin_list_platform_stores(25,0,'','','all')->'items'->0) ? 'customers'),'store directory excludes merchant financial and customer records');
select ok(not (public.admin_platform_overview() ? 'email') and not (public.admin_platform_overview() ? 'sales'),'overview excludes identity and financial data');
select ok(not has_function_privilege('anon','public.admin_platform_overview()','execute') and not has_function_privilege('anon','public.admin_list_platform_accounts(integer,integer,text,text)','execute') and not has_function_privilege('anon','public.admin_list_platform_stores(integer,integer,text,text,text)','execute'),'anonymous role cannot execute platform admin RPCs');
reset role;
update public.account_access set status='blocked' where user_id='00000000-0000-4000-8000-000000001801';
set local role authenticated;
select throws_ok($$select public.admin_platform_overview()$$,'42501','subscription_admin_required','blocked administrator denied');
reset role;
select is((select count(*)::int from public.stores where id in ('10000000-0000-4000-8000-000000001802','10000000-0000-4000-8000-000000001803')),2,'admin overview and directory are read-only');
select * from finish();
rollback;
