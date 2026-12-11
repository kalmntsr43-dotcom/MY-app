begin;
select plan(13);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000310','authenticated','authenticated','sale-cost-parity-310@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity) values ('10000000-0000-4000-8000-000000000310','00000000-0000-4000-8000-000000000310','Sale cost parity','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000310','10000000-0000-4000-8000-000000000310','Rounding','piece',3,2,0,100),('20000000-0000-4000-8000-000000000311','10000000-0000-4000-8000-000000000310','Credit','piece',2,200,100,100);
insert into public.customers(id,store_id,name,credit_limit,balance) values ('40000000-0000-4000-8000-000000000310','10000000-0000-4000-8000-000000000310','Credit customer',100,0);
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000313','10000000-0000-4000-8000-000000000310','Variant cost fallback','piece',2,100,50,100);
insert into public.product_variants(id,store_id,product_id,size,quantity,stock_value,unit_cost,retail_price,wholesale_price,reorder_level,archived)
values ('21000000-0000-4000-8000-000000000313','10000000-0000-4000-8000-000000000310','20000000-0000-4000-8000-000000000313','A',1,0,50,100,80,0,false),
       ('21000000-0000-4000-8000-000000000314','10000000-0000-4000-8000-000000000310','20000000-0000-4000-8000-000000000313','B',1,100,100,100,80,0,false);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000310',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000310',date '2026-12-08',300,0,300,300,0,'stage3-cost-parity-310',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000310','product_id','20000000-0000-4000-8000-000000000310','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',100,'line_total',200),jsonb_build_object('line_id','30000000-0000-4000-8000-000000000311','product_id','20000000-0000-4000-8000-000000000310','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',100)),null)$q$,'sale preserves integer cost remainder over repeated product lines');
select throws_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000310',date '2026-12-08',200,0,200,50,150,'stage3-credit-limit-310',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000312','product_id','20000000-0000-4000-8000-000000000311','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',100,'line_total',200)),'40000000-0000-4000-8000-000000000310')$q$,'P0001','customer_credit_limit_exceeded','cloud enforces the configured customer credit limit');
reset role;
select is((select cost from public.sale_lines where id='30000000-0000-4000-8000-000000000310'),1::bigint,'first line receives its proportional carrying value');
select is((select cost from public.sale_lines where id='30000000-0000-4000-8000-000000000311'),1::bigint,'last line receives the remainder');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000310'),0::bigint,'full sale leaves zero carrying value');
select is((select bool_and(cost_known) from public.sale_lines where store_id='10000000-0000-4000-8000-000000000310'),true,'a zero fallback cost does not erase the known carrying value');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000311'),2::numeric,'rejected credit sale does not reduce stock');
select is((select balance from public.customers where id='40000000-0000-4000-8000-000000000310'),0::bigint,'rejected credit sale does not add debt');
select is((select count(*)::integer from public.sales where store_id='10000000-0000-4000-8000-000000000310'),1,'rejected credit sale creates no invoice');
set local role authenticated;
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000310',date '2026-12-08',100,0,100,100,0,'stage3-variant-fallback-310',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000313','product_id','20000000-0000-4000-8000-000000000313','variant_id','21000000-0000-4000-8000-000000000313','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',100)),null)$q$,'sale records fallback COGS for an unvalued variant');
reset role;
select is((select cost from public.sale_lines where id='30000000-0000-4000-8000-000000000313'),50::bigint,'fallback COGS is preserved');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000313'),100::bigint,'parent value still includes the other variant');
select is((select stock_value from public.product_variants where id='21000000-0000-4000-8000-000000000314'),100::bigint,'other variant value is unchanged');
select * from finish();
rollback;
