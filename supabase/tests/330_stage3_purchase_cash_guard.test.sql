begin;
select plan(15);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000330','authenticated','authenticated','purchase-cash-330@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity) values ('10000000-0000-4000-8000-000000000330','00000000-0000-4000-8000-000000000330','Purchase cash guard','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000330','10000000-0000-4000-8000-000000000330','Test product','piece',0,0,0,100);
insert into public.suppliers(id,store_id,name,balance) values ('40000000-0000-4000-8000-000000000330','10000000-0000-4000-8000-000000000330','Supplier',0);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000330',true);
select set_config('request.jwt.claim.role','authenticated',true);
select throws_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000330',date '2026-12-08',100,100,0,'stage3-purchase-cash-330',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000330','product_id','20000000-0000-4000-8000-000000000330','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),null)$q$,'P0001','insufficient_cash_balance_for_purchase','missing account cannot fund purchase');
select lives_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000330',date '2026-12-08',100,0,100,'stage3-purchase-cash-331',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000331','product_id','20000000-0000-4000-8000-000000000330','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),'40000000-0000-4000-8000-000000000330')$q$,'credit-only purchase requires no cash');
select lives_ok($q$select public.open_cash_account('10000000-0000-4000-8000-000000000330',date '2026-12-08',100,'stage3-purchase-cash-opening-330')$q$,'fund cash');
select throws_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000330',date '2026-12-08',200,150,50,'stage3-purchase-cash-332',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000332','product_id','20000000-0000-4000-8000-000000000330','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',200,'line_total',200)),'40000000-0000-4000-8000-000000000330')$q$,'P0001','insufficient_cash_balance_for_purchase','insufficient cash in mixed purchase rejects whole transaction');
select lives_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000330',date '2026-12-08',100,100,0,'stage3-purchase-cash-333',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000333','product_id','20000000-0000-4000-8000-000000000330','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),null)$q$,'exact available cash succeeds');
select lives_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000330',date '2026-12-08',100,100,0,'stage3-purchase-cash-333',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000333','product_id','20000000-0000-4000-8000-000000000330','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),null)$q$,'exact replay does not require fresh funds');
select throws_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000330',date '2026-12-08',1,1,0,'stage3-purchase-cash-334',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000334','product_id','20000000-0000-4000-8000-000000000330','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',1,'line_total',1)),null)$q$,'P0001','insufficient_cash_balance_for_purchase','zero balance cannot fund a new purchase');
reset role;
select is((select balance from public.cash_accounts where store_id='10000000-0000-4000-8000-000000000330'),0::bigint,'cash stays at zero');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000330'),2::numeric,'only committed purchases change stock');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000330'),200::bigint,'stock valuation changes once per accepted purchase');
select is((select balance from public.suppliers where id='40000000-0000-4000-8000-000000000330'),100::bigint,'rejected mixed purchase leaves supplier debt unchanged');
select is((select count(*)::integer from public.purchases where store_id='10000000-0000-4000-8000-000000000330'),2,'only two invoices');
select is((select count(*)::integer from public.stock_movements where store_id='10000000-0000-4000-8000-000000000330' and movement_type='purchase'),2,'only two purchase movements');
select is((select count(*)::integer from public.cash_movements where store_id='10000000-0000-4000-8000-000000000330' and movement_type='purchase'),1,'only one cash withdrawal');
select is((select count(*)::integer from public.operation_requests where store_id='10000000-0000-4000-8000-000000000330' and idempotency_key in ('stage3-purchase-cash-330','stage3-purchase-cash-332','stage3-purchase-cash-334')),0,'rejected requests rolled back');
select * from finish();
rollback;
