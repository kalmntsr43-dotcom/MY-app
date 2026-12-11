begin;
select plan(15);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000340','authenticated','authenticated','close-cash-340@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity) values ('10000000-0000-4000-8000-000000000340','00000000-0000-4000-8000-000000000340','Close cash ledger','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000340','10000000-0000-4000-8000-000000000340','Test product','piece',5,500,100,100);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000340',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select public.open_cash_account('10000000-0000-4000-8000-000000000340',date '2026-12-08',1000,'stage3-close-cash-open-340')$q$,'cash opening recorded');
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000340',date '2026-12-08',100,0,100,100,0,'stage3-close-sale-340',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000340','product_id','20000000-0000-4000-8000-000000000340','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',100)),null)$q$,'sale before close');
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000340',date '2026-12-09',100,0,100,100,0,'stage3-close-future-sale-340',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000341','product_id','20000000-0000-4000-8000-000000000340','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',100)),null)$q$,'future sale before historical close');
select throws_ok($q$select public.apply_day_close_sync_event('10000000-0000-4000-8000-000000000340','50000000-0000-4000-8000-000000000340',date '2026-12-08',1200,1100,-100,null,'stage3-close-340')$q$,'P0001','day_close_expected_cash_mismatch','reject current balance as historical expected cash');
select lives_ok($q$select public.apply_day_close_sync_event('10000000-0000-4000-8000-000000000340','50000000-0000-4000-8000-000000000340',date '2026-12-08',1100,1090,-10,null,'stage3-close-340')$q$,'close using historical ledger and report discrepancy');
select lives_ok($q$select public.apply_day_close_sync_event('10000000-0000-4000-8000-000000000340','50000000-0000-4000-8000-000000000340',date '2026-12-08',1100,1090,-10,null,'stage3-close-340')$q$,'exact close replay remains valid');
select throws_ok($q$select public.post_inventory_damage('10000000-0000-4000-8000-000000000340','20000000-0000-4000-8000-000000000340',date '2026-12-08',1,'stage3-close-damage-340',null)$q$,'P0001','inventory_day_closed','damage rejected on closed date');
select throws_ok($q$select public.post_stock_count('10000000-0000-4000-8000-000000000340','20000000-0000-4000-8000-000000000340',date '2026-12-08',2,'stage3-close-count-340',null)$q$,'P0001','inventory_day_closed','count rejected on closed date');
select throws_ok($q$select public.cancel_sale('10000000-0000-4000-8000-000000000340',(select id from public.sales where store_id='10000000-0000-4000-8000-000000000340' and idempotency_key='stage3-close-sale-340'),date '2026-12-08','test cancellation','stage3-close-cancel-340')$q$,'P0001','inventory_day_closed','sale cancellation rejected on closed date');
select throws_ok($q$select public.post_sale_return('10000000-0000-4000-8000-000000000340',(select id from public.sales where store_id='10000000-0000-4000-8000-000000000340' and idempotency_key='stage3-close-sale-340'),date '2026-12-08','cash',jsonb_build_array(jsonb_build_object('sale_line_id','30000000-0000-4000-8000-000000000340','quantity',1)),'stage3-close-return-340',null)$q$,'P0001','inventory_day_closed','sale return rejected on closed date');
reset role;
select is((select balance from public.cash_accounts where store_id='10000000-0000-4000-8000-000000000340'),1200::bigint,'close does not mutate running cash');
select is((select expected_cash from public.day_closes where store_id='10000000-0000-4000-8000-000000000340'),1100::bigint,'historical expected cash persisted');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000340'),3::numeric,'rejected inventory operations rolled back');
select is((select count(*)::integer from public.day_closes where store_id='10000000-0000-4000-8000-000000000340'),1,'one close persisted');
select is((select count(*)::integer from public.sale_returns where store_id='10000000-0000-4000-8000-000000000340'),0,'no rejected return persisted');
select * from finish();
rollback;
