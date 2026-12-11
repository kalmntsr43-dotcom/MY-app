begin;
select plan(13);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000400','authenticated','authenticated','refund-owner-400@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()),
('00000000-0000-4000-8000-000000000401','authenticated','authenticated','refund-cashier-400@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity) values ('10000000-0000-4000-8000-000000000400','00000000-0000-4000-8000-000000000400','Approved negative cash refund','mixed');
insert into public.store_memberships(store_id,user_id,role,status) values ('10000000-0000-4000-8000-000000000400','00000000-0000-4000-8000-000000000401','cashier','active');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price) values ('20000000-0000-4000-8000-000000000400','10000000-0000-4000-8000-000000000400','Test','piece',2,200,100,150);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000400',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select public.apply_sale_sync_event('10000000-0000-4000-8000-000000000400','22000000-0000-4000-8000-000000000400',null,date '2026-12-08',150,0,150,150,0,'stage3-refund-source-sale',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000400','product_id','20000000-0000-4000-8000-000000000400','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',150,'line_total',150)),null)$q$,'post mapped sale');
reset role;
-- Move the proceeds out using the real cash RPC fixture semantics. This
-- scenario intentionally tests a zero balance at the refund boundary.
update public.cash_accounts set balance=0 where store_id='10000000-0000-4000-8000-000000000400';
set local role authenticated;
select throws_ok($q$select public.apply_sale_return_sync_event('10000000-0000-4000-8000-000000000400','22000000-0000-4000-8000-000000000401','22000000-0000-4000-8000-000000000400',null,date '2026-12-08','cash',jsonb_build_array(jsonb_build_object('sale_line_id','30000000-0000-4000-8000-000000000400','quantity',1)),'stage3-negative-cash-refund',null)$q$,'P0001','insufficient_cash_balance_for_refund','unapproved refund is rejected');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000401',true);
select throws_ok($q$select public.apply_sale_return_sync_event_with_negative_cash('10000000-0000-4000-8000-000000000400','22000000-0000-4000-8000-000000000401','22000000-0000-4000-8000-000000000400',null,date '2026-12-08','cash',jsonb_build_array(jsonb_build_object('sale_line_id','30000000-0000-4000-8000-000000000400','quantity',1)),'stage3-negative-cash-refund',null)$q$,'P0001','sale_return_role_not_allowed','cashier cannot approve overdraft refund');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000400',true);
select lives_ok($q$select public.apply_sale_return_sync_event_with_negative_cash('10000000-0000-4000-8000-000000000400','22000000-0000-4000-8000-000000000401','22000000-0000-4000-8000-000000000400',null,date '2026-12-08','cash',jsonb_build_array(jsonb_build_object('sale_line_id','30000000-0000-4000-8000-000000000400','quantity',1)),'stage3-negative-cash-refund',null)$q$,'owner explicitly approves negative cash refund');
select lives_ok($q$select public.apply_sale_return_sync_event_with_negative_cash('10000000-0000-4000-8000-000000000400','22000000-0000-4000-8000-000000000401','22000000-0000-4000-8000-000000000400',null,date '2026-12-08','cash',jsonb_build_array(jsonb_build_object('sale_line_id','30000000-0000-4000-8000-000000000400','quantity',1)),'stage3-negative-cash-refund',null)$q$,'exact approved refund replay succeeds');
select throws_ok($q$select public.apply_sale_return_sync_event('10000000-0000-4000-8000-000000000400','22000000-0000-4000-8000-000000000401','22000000-0000-4000-8000-000000000400',null,date '2026-12-08','cash',jsonb_build_array(jsonb_build_object('sale_line_id','30000000-0000-4000-8000-000000000400','quantity',1)),'stage3-negative-cash-refund',null)$q$,'P0001','idempotency_key_reused_with_different_payload','approval cannot be changed for the same request key');
reset role;
select is((select balance from public.cash_accounts where store_id='10000000-0000-4000-8000-000000000400'),-150::bigint,'cash balance reflects approved refund');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000400'),2::numeric,'stock restored once');
select is((select count(*)::integer from public.sale_returns where store_id='10000000-0000-4000-8000-000000000400'),1,'one return persisted');
select is((select count(*)::integer from public.cash_movements where store_id='10000000-0000-4000-8000-000000000400' and movement_type='sale_return'),1,'one refund movement');
select is((select (details->>'allow_negative_cash')::boolean from public.audit_logs where store_id='10000000-0000-4000-8000-000000000400' and action='sale.returned'),true,'approval is audited');
select is(has_function_privilege('anon','public.apply_sale_return_sync_event_with_negative_cash(uuid,uuid,uuid,uuid,date,text,jsonb,text,text)','EXECUTE'),false,'anonymous access denied');
select is(has_function_privilege('authenticated','public.post_sale_return_with_negative_cash(uuid,uuid,date,text,jsonb,text,text)','EXECUTE'),false,'internal function not API executable');
select * from finish();
rollback;
