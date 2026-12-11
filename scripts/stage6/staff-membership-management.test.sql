begin;
select plan(19);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select ('00000000-0000-4000-8000-000000000'||n)::uuid,'authenticated','authenticated',
       'stage6-member-'||n||'@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()
from generate_series(961,965) n;
insert into public.stores(id,owner_user_id,name,activity) values
('10000000-0000-4000-8000-000000000961','00000000-0000-4000-8000-000000000961','Stage 6 store A','mixed'),
('10000000-0000-4000-8000-000000000962','00000000-0000-4000-8000-000000000962','Stage 6 store B','mixed');
insert into public.store_memberships(id,store_id,user_id,role,status,updated_at) values
('60000000-0000-4000-8000-000000000963','10000000-0000-4000-8000-000000000961','00000000-0000-4000-8000-000000000963','cashier','active','2026-12-01T00:00:00Z'),
('60000000-0000-4000-8000-000000000964','10000000-0000-4000-8000-000000000962','00000000-0000-4000-8000-000000000964','manager','active','2026-12-01T00:00:00Z'),
('60000000-0000-4000-8000-000000000965','10000000-0000-4000-8000-000000000961','00000000-0000-4000-8000-000000000965','cashier','invited','2026-12-01T00:00:00Z');

select ok(not has_function_privilege('anon','public.update_staff_membership(uuid,uuid,timestamptz,text,text)','execute'),'anonymous cannot call staff mutation');
select ok(not has_table_privilege('authenticated','public.store_memberships','UPDATE'),'direct table mutation revoked');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000961',true);
select set_config('request.jwt.claim.role','authenticated',true);

select is(public.staff_membership_management_available('10000000-0000-4000-8000-000000000961'),true,'owner can use management capability');
select throws_ok($$update public.store_memberships set role='manager' where id='60000000-0000-4000-8000-000000000963'$$,'42501','permission denied for table store_memberships','owner cannot bypass audit by direct update');
select throws_ok($$select public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000963','2026-12-01','owner','active')$$,'22023','staff_membership_invalid_input','cannot promote to owner');
select throws_ok($$select public.update_staff_membership('10000000-0000-4000-8000-000000000962','60000000-0000-4000-8000-000000000964','2026-12-01','cashier','active')$$,'42501','staff_owner_required','cannot manage another store');
select throws_ok($$select public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000964','2026-12-01','cashier','active')$$,'42501','staff_membership_not_manageable','cannot substitute another store membership ID');
select throws_ok($$select public.update_staff_membership('10000000-0000-4000-8000-000000000961',(select id from public.store_memberships where store_id='10000000-0000-4000-8000-000000000961' and role='owner'),'2026-12-01','cashier','suspended')$$,'42501','staff_membership_not_manageable','cannot suspend the owner');
select throws_ok($$select public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000965','2026-12-01','cashier','active')$$,'42501','staff_membership_not_manageable','invited account cannot bypass acceptance');

select is(public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000963','2026-12-01T00:00:00Z','manager','active')->>'role','manager','owner changes staff role');
select throws_ok($$select public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000963','2026-12-01T00:00:00Z','cashier','active')$$,'40001','staff_membership_stale','stale write rejected');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000963',true);
select is(public.current_store_role('10000000-0000-4000-8000-000000000961'),'manager','new role is authoritative');
select is(public.staff_membership_management_available('10000000-0000-4000-8000-000000000961'),false,'manager cannot use management capability');
select throws_ok($$select public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000963',now(),'cashier','active')$$,'42501','staff_owner_required','manager cannot change self');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000961',true);
select is(public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000963',(select updated_at from public.store_memberships where id='60000000-0000-4000-8000-000000000963'),'manager','suspended')->>'status','suspended','owner suspends member');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000963',true);
select is(public.current_store_role('10000000-0000-4000-8000-000000000961'),null,'suspended member loses access');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000961',true);
select is(public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000963',(select updated_at from public.store_memberships where id='60000000-0000-4000-8000-000000000963'),'cashier','active')->>'status','active','owner reactivates existing member');
select is(public.update_staff_membership('10000000-0000-4000-8000-000000000961','60000000-0000-4000-8000-000000000963',(select updated_at from public.store_memberships where id='60000000-0000-4000-8000-000000000963'),'cashier','active')->>'status','active','no-op returns current state');
reset role;
select is((select count(*)::int from public.audit_logs where store_id='10000000-0000-4000-8000-000000000961' and action='staff_membership_updated' and actor_user_id='00000000-0000-4000-8000-000000000961'),3,'only the three actual changes were audited with correct actor');

select * from finish();
rollback;
