begin;
select plan(14);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select ('00000000-0000-4000-8000-000000000'||n)::uuid,'authenticated','authenticated','stage6-projection-'||n||'@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from generate_series(981,983) n;
insert into public.stores(id,owner_user_id,name,activity) values('10000000-0000-4000-8000-000000000981','00000000-0000-4000-8000-000000000981','Projection shop','mixed');
insert into public.store_memberships(store_id,user_id,role,status) values
('10000000-0000-4000-8000-000000000981','00000000-0000-4000-8000-000000000982','cashier','active'),
('10000000-0000-4000-8000-000000000981','00000000-0000-4000-8000-000000000983','manager','active');
insert into public.suppliers(id,store_id,name) values('30000000-0000-4000-8000-000000000981','10000000-0000-4000-8000-000000000981','Private supplier');
insert into public.customers(id,store_id,name) values('30000000-0000-4000-8000-000000000982','10000000-0000-4000-8000-000000000981','Visible customer');
create temp table stage6_projection_snapshots(role_name text primary key,snapshot_id uuid);
grant select,insert on stage6_projection_snapshots to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000982',true);
select is((select count(*)::int from public.suppliers where store_id='10000000-0000-4000-8000-000000000981'),0,'cashier cannot read suppliers directly');
select is((select count(*)::int from public.customers where store_id='10000000-0000-4000-8000-000000000981'),1,'cashier can read customers');
select throws_ok($$select public.apply_day_close_sync_event('10000000-0000-4000-8000-000000000981','30000000-0000-4000-8000-000000000989','2026-12-01',0,0,0,null,'cashier-close-981')$$,'42501','day_close_role_not_allowed','cashier cannot close financial day via RPC');
select throws_ok($$insert into public.day_closes(id,store_id,date_key,expected_cash,actual_cash,difference,idempotency_key,closed_by) values('30000000-0000-4000-8000-000000000989','10000000-0000-4000-8000-000000000981','2026-12-01',0,0,0,'cashier-close-981','00000000-0000-4000-8000-000000000982')$$,'42501','new row violates row-level security policy for table "day_closes"','cashier cannot bypass financial day close via table');
insert into stage6_projection_snapshots values('cashier',(public.begin_store_snapshot('10000000-0000-4000-8000-000000000981','stage6-cashier-projection')->>'snapshot_id')::uuid);
select ok(not exists(select 1 from jsonb_array_elements(public.read_store_snapshot((select snapshot_id from stage6_projection_snapshots where role_name='cashier'),0,100)->'rows') r where r->>'entity_type'='supplier'),'cashier snapshot excludes suppliers');
select ok(exists(select 1 from jsonb_array_elements(public.read_store_snapshot((select snapshot_id from stage6_projection_snapshots where role_name='cashier'),0,100)->'rows') r where r->>'entity_type'='customer'),'cashier snapshot retains customers');
select is(public.read_store_changes('10000000-0000-4000-8000-000000000981',0,100)->>'scope_role','cashier','feed identifies current role');
select ok(not exists(select 1 from jsonb_array_elements(public.read_store_changes('10000000-0000-4000-8000-000000000981',0,100)->'transactions') t cross join lateral jsonb_array_elements(t->'changes') c where c->>'entity_type'='supplier'),'cashier feed excludes suppliers');
select ok(exists(select 1 from jsonb_array_elements(public.read_store_changes('10000000-0000-4000-8000-000000000981',0,100)->'transactions') t cross join lateral jsonb_array_elements(t->'changes') c where c->>'entity_type'='customer'),'cashier feed retains customers');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000983',true);
select is((select count(*)::int from public.suppliers where store_id='10000000-0000-4000-8000-000000000981'),1,'manager retains supplier read');
insert into stage6_projection_snapshots values('manager',(public.begin_store_snapshot('10000000-0000-4000-8000-000000000981','stage6-manager-projection')->>'snapshot_id')::uuid);
select ok(exists(select 1 from jsonb_array_elements(public.read_store_snapshot((select snapshot_id from stage6_projection_snapshots where role_name='manager'),0,100)->'rows') r where r->>'entity_type'='supplier'),'manager retains supplier snapshot');
reset role;
update public.store_memberships set role='cashier' where user_id='00000000-0000-4000-8000-000000000983';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000983',true);
select throws_ok($$select public.read_store_snapshot((select snapshot_id from stage6_projection_snapshots where role_name='manager'),0,100)$$,'42501','snapshot_role_changed_request_new','downgrade cannot read old privileged snapshot');
select throws_ok($$select public.begin_store_snapshot('10000000-0000-4000-8000-000000000981','stage6-manager-projection')$$,'P0002','snapshot_request_expired','downgrade cannot replay old snapshot request');
select ok(not exists(select 1 from jsonb_array_elements(public.read_store_snapshot((public.begin_store_snapshot('10000000-0000-4000-8000-000000000981','stage6-downgrade-new')->>'snapshot_id')::uuid,0,100)->'rows') r where r->>'entity_type'='supplier'),'fresh downgraded snapshot has no supplier');
select * from finish();
rollback;
