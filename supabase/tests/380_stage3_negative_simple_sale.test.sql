begin;
select plan(18);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000380','authenticated','authenticated','negative-sale-380@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity,prevent_negative_stock) values ('10000000-0000-4000-8000-000000000380','00000000-0000-4000-8000-000000000380','Negative sale policy','mixed',true);
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000380','10000000-0000-4000-8000-000000000380','Piece','piece',2,220,100,150),('20000000-0000-4000-8000-000000000381','10000000-0000-4000-8000-000000000380','Weight','gram',200,260,1200,1500);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000380',true);
select set_config('request.jwt.claim.role','authenticated',true);
select throws_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000380',date '2026-12-08',450,0,450,450,0,'stage3-negative-sale-380',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000380','product_id','20000000-0000-4000-8000-000000000380','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',150,'line_total',150),jsonb_build_object('line_id','30000000-0000-4000-8000-000000000381','product_id','20000000-0000-4000-8000-000000000380','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',150,'line_total',300)),null)$q$,'P0001','insufficient_aggregate_stock','strict store blocks excess sale');
reset role;
select is((select count(*)::integer from public.sales where store_id='10000000-0000-4000-8000-000000000380'),0,'strict sale rolls back');
update public.stores set prevent_negative_stock=false where id='10000000-0000-4000-8000-000000000380';
set local role authenticated;
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000380',date '2026-12-08',450,0,450,450,0,'stage3-negative-sale-380',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000380','product_id','20000000-0000-4000-8000-000000000380','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',150,'line_total',150),jsonb_build_object('line_id','30000000-0000-4000-8000-000000000381','product_id','20000000-0000-4000-8000-000000000380','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',150,'line_total',300)),null)$q$,'permissive store accepts repeated lines crossing deficit');
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000380',date '2026-12-08',450,0,450,450,0,'stage3-negative-sale-380',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000380','product_id','20000000-0000-4000-8000-000000000380','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',150,'line_total',150),jsonb_build_object('line_id','30000000-0000-4000-8000-000000000381','product_id','20000000-0000-4000-8000-000000000380','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',150,'line_total',300)),null)$q$,'exact retry does not duplicate sale');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000380'),-1::numeric,'deficit quantity');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000380'),0::bigint,'no negative or fictitious value');
select is((select sum(cost)::bigint from public.sale_lines where product_id='20000000-0000-4000-8000-000000000380'),320::bigint,'220 carrying cost plus 100 reference cost');
select is((select cost from public.sale_lines where id='30000000-0000-4000-8000-000000000380'),106::bigint,'first line cumulative floor allocation');
set local role authenticated;
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000380',date '2026-12-08',150,0,150,150,0,'stage3-negative-sale-381',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000382','product_id','20000000-0000-4000-8000-000000000380','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',150,'line_total',150)),null)$q$,'sale from an existing deficit');
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000380',date '2026-12-08',300,0,300,300,0,'stage3-negative-sale-382',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000383','product_id','20000000-0000-4000-8000-000000000381','quantity',300,'entered_quantity',300,'entered_unit','gram','unit_price',1,'line_total',300)),null)$q$,'weight sale crosses deficit');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000380'),-2::numeric,'second deficit recorded');
select is((select sum(cost)::bigint from public.sale_lines where product_id='20000000-0000-4000-8000-000000000380'),420::bigint,'reference cost from existing deficit');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000381'),-100::numeric,'negative quantity in integer grams');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000381'),0::bigint,'no valued weight deficit');
select is((select cost from public.sale_lines where product_id='20000000-0000-4000-8000-000000000381'),380::bigint,'260 carrying plus 120 per-kg reference');
-- A group may reach zero stock mid-invoice, with the remaining estimated
-- cost allocated to the final line. No intermediate value may block the invoice.
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000382','10000000-0000-4000-8000-000000000380','Zero crossing','piece',2,220,10,150);
set local role authenticated;
select lives_ok($q$select public.post_sale('10000000-0000-4000-8000-000000000380',date '2026-12-08',450,0,450,450,0,'stage3-negative-zero-crossing',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000384','product_id','20000000-0000-4000-8000-000000000382','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',150,'line_total',300),jsonb_build_object('line_id','30000000-0000-4000-8000-000000000385','product_id','20000000-0000-4000-8000-000000000382','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',150,'line_total',150)),null)$q$,'zero crossed between repeated invoice lines');
reset role;
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000382'),0::bigint,'zero crossing clears carrying value');
select is((select sum(cost)::bigint from public.sale_lines where product_id='20000000-0000-4000-8000-000000000382'),230::bigint,'estimated group cost independent of carrying value');
select * from finish();
rollback;
