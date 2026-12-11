begin;
select plan(12);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000360','authenticated','authenticated','purchase-cancel-valuation-360@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity) values ('10000000-0000-4000-8000-000000000360','00000000-0000-4000-8000-000000000360','Purchase cancellation valuation','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000360','10000000-0000-4000-8000-000000000360','Test product','piece',3,300,100,300);
insert into public.suppliers(id,store_id,name,balance) values ('40000000-0000-4000-8000-000000000360','10000000-0000-4000-8000-000000000360','Supplier',0);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000360',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000360',date '2026-12-08',1000,0,1000,'stage3-cancel-valued-purchase-360',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000360','product_id','20000000-0000-4000-8000-000000000360','quantity',5,'entered_quantity',5,'entered_unit','piece','unit_cost',200,'line_total',1000)),'40000000-0000-4000-8000-000000000360')$q$,'purchase with a new cost basis');
select lives_ok($q$select public.apply_day_close_sync_event('10000000-0000-4000-8000-000000000360','50000000-0000-4000-8000-000000000360',date '2026-12-08',0,0,0,null,'stage3-cancel-closed-day-360')$q$,'close original day');
select throws_ok($q$select public.cancel_purchase('10000000-0000-4000-8000-000000000360',(select id from public.purchases where store_id='10000000-0000-4000-8000-000000000360' and idempotency_key='stage3-cancel-valued-purchase-360'),date '2026-12-08','test cancellation','stage3-cancel-blocked-360')$q$,'P0001','inventory_day_closed','reject purchase cancellation on closed day');
select throws_ok($q$select public.post_purchase_return('10000000-0000-4000-8000-000000000360',(select id from public.purchases where store_id='10000000-0000-4000-8000-000000000360' and idempotency_key='stage3-cancel-valued-purchase-360'),date '2026-12-08','credit',jsonb_build_array(jsonb_build_object('purchase_line_id','30000000-0000-4000-8000-000000000360','quantity',1)),'stage3-return-blocked-360',null)$q$,'P0001','inventory_day_closed','reject purchase return on closed day');
select lives_ok($q$select public.cancel_purchase('10000000-0000-4000-8000-000000000360',(select id from public.purchases where store_id='10000000-0000-4000-8000-000000000360' and idempotency_key='stage3-cancel-valued-purchase-360'),date '2026-12-09','test cancellation','stage3-cancel-open-360')$q$,'cancel on an open day');
select lives_ok($q$select public.cancel_purchase('10000000-0000-4000-8000-000000000360',(select id from public.purchases where store_id='10000000-0000-4000-8000-000000000360' and idempotency_key='stage3-cancel-valued-purchase-360'),date '2026-12-09','test cancellation','stage3-cancel-open-360')$q$,'exact cancellation replay');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000360'),3::numeric,'remaining stock quantity');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000360'),488::bigint,'remove floor of 1300 times 5 over 8, not invoice price');
select is((select cost_impact from public.stock_movements where store_id='10000000-0000-4000-8000-000000000360' and movement_type='purchase_cancel'),-812::bigint,'movement uses actual carrying value removed');
select is((select balance from public.suppliers where id='40000000-0000-4000-8000-000000000360'),0::bigint,'supplier payable reversed');
select is((select count(*)::integer from public.purchase_returns where store_id='10000000-0000-4000-8000-000000000360'),0,'rejected return rolled back');
select is((select count(*)::integer from public.stock_movements where store_id='10000000-0000-4000-8000-000000000360' and movement_type='purchase_cancel'),1,'only one cancellation movement');
select * from finish();
rollback;
