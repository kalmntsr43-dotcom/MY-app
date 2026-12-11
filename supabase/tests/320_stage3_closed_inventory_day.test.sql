begin;
select plan(9);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000320','authenticated','authenticated','closed-day-320@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity) values ('10000000-0000-4000-8000-000000000320','00000000-0000-4000-8000-000000000320','Closed day test','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000320','10000000-0000-4000-8000-000000000320','Test product','piece',5,500,100,100);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000320',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000320',date '2026-12-08',100,0,100,100,0,'stage3-closed-sale-first',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000320','product_id','20000000-0000-4000-8000-000000000320','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',100)),null)$q$,'sale before closing succeeds');
select lives_ok($q$select public.apply_day_close_sync_event('10000000-0000-4000-8000-000000000320','50000000-0000-4000-8000-000000000320',date '2026-12-08',100,100,0,null,'stage3-closed-day-320')$q$,'day close succeeds');
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000320',date '2026-12-08',100,0,100,100,0,'stage3-closed-sale-first',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000320','product_id','20000000-0000-4000-8000-000000000320','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',100)),null)$q$,'completed sale replay remains valid after close');
select throws_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000320',date '2026-12-08',100,0,100,100,0,'stage3-closed-sale-new',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000321','product_id','20000000-0000-4000-8000-000000000320','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',100)),null)$q$,'P0001','inventory_day_closed','new sale rejected after close');
select throws_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000320',date '2026-12-08',100,100,0,'stage3-closed-purchase-new',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000322','product_id','20000000-0000-4000-8000-000000000320','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),null)$q$,'P0001','inventory_day_closed','new purchase rejected after close');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000320'),4::numeric,'rejected operations leave stock unchanged');
select is((select count(*)::integer from public.sales where store_id='10000000-0000-4000-8000-000000000320'),1,'only original sale persisted');
select is((select count(*)::integer from public.purchases where store_id='10000000-0000-4000-8000-000000000320'),0,'rejected purchase not persisted');
select is((select count(*)::integer from public.operation_requests where store_id='10000000-0000-4000-8000-000000000320' and idempotency_key in ('stage3-closed-sale-new','stage3-closed-purchase-new')),0,'rejected request records roll back');
select * from finish();
rollback;
