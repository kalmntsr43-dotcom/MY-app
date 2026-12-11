begin;
select plan(10);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000301','authenticated','authenticated','invoice-parity-301@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity) values ('10000000-0000-4000-8000-000000000301','00000000-0000-4000-8000-000000000301','Invoice parity test','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000301','10000000-0000-4000-8000-000000000301','Weight','gram',0,0,0,1500),('20000000-0000-4000-8000-000000000302','10000000-0000-4000-8000-000000000301','Piece','piece',5,500,100,100);
-- Fund the cash account before purchasing, as required by the local domain contract.
insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
values ('10000000-0000-4000-8000-000000000301',300,300,date '2026-12-08');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000301',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000301',date '2026-12-08',300,300,0,'stage3-gram-purchase-301',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000301','product_id','20000000-0000-4000-8000-000000000301','quantity',250,'entered_quantity',250,'entered_unit','gram','unit_cost',1200,'line_total',300)),null)$q$,'250g at 1200 YER/kg costs 300 YER');
select is((select public.post_purchase('10000000-0000-4000-8000-000000000301',date '2026-12-08',300,300,0,'stage3-gram-purchase-301',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000301','product_id','20000000-0000-4000-8000-000000000301','quantity',250,'entered_quantity',250,'entered_unit','gram','unit_cost',1200,'line_total',300)),null)),(select id from public.purchases where store_id='10000000-0000-4000-8000-000000000301' and idempotency_key='stage3-gram-purchase-301'),'exact purchase replay returns original invoice');
select throws_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000301',date '2026-12-08',300000,300000,0,'stage3-invalid-gram-301',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000304','product_id','20000000-0000-4000-8000-000000000301','quantity',250,'entered_quantity',250,'entered_unit','gram','unit_cost',1200,'line_total',300000)),null)$q$,'P0001','invalid_purchase_lines_or_total','reject per-gram multiplication with kg price');
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000301',date '2026-12-08',300,50,250,250,0,'stage3-discount-sale-301',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000302','product_id','20000000-0000-4000-8000-000000000302','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',84),jsonb_build_object('line_id','30000000-0000-4000-8000-000000000303','product_id','20000000-0000-4000-8000-000000000302','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',100,'line_total',166)),null)$q$,'accept exact cumulative net discount allocation');
select throws_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000301',date '2026-12-08',300,50,250,250,0,'stage3-invalid-discount-301',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000305','product_id','20000000-0000-4000-8000-000000000302','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',100,'line_total',85),jsonb_build_object('line_id','30000000-0000-4000-8000-000000000306','product_id','20000000-0000-4000-8000-000000000302','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',100,'line_total',165)),null)$q$,'P0001','invalid_sale_discount_allocation','reject same net total with incorrect line allocation');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000301'),250::numeric,'purchase changes stock once');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000301'),300::bigint,'stock value uses exact gram line total');
select is((select last_known_cost from public.products where id='20000000-0000-4000-8000-000000000301'),1200::bigint,'fallback cost remains per kg');
select is((select sum(line_total)::bigint from public.sale_lines where store_id='10000000-0000-4000-8000-000000000301'),250::bigint,'net lines match invoice total');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000302'),2::numeric,'discount validation failure leaves stock unchanged');
select * from finish();
rollback;
