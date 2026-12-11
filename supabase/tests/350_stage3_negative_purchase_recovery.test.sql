begin;
select plan(9);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-8000-000000000350','authenticated','authenticated','purchase-recovery-350@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity,prevent_negative_stock) values ('10000000-0000-4000-8000-000000000350','00000000-0000-4000-8000-000000000350','Purchase recovery','mixed',false);
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values ('20000000-0000-4000-8000-000000000350','10000000-0000-4000-8000-000000000350','Test product','piece',2,200,100,200);
insert into public.suppliers(id,store_id,name,balance) values ('40000000-0000-4000-8000-000000000350','10000000-0000-4000-8000-000000000350','Supplier',0);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000350',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select public.post_inventory_damage('10000000-0000-4000-8000-000000000350','20000000-0000-4000-8000-000000000350',date '2026-12-08',4,'stage3-recovery-damage-350',null)$q$,'negative stock allowed by store policy for damage');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000350'),-2::numeric,'deficit established');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000350'),0::bigint,'deficit has no carrying value');
set local role authenticated;
select lives_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000350',date '2026-12-08',100,0,100,'stage3-recovery-partial-350',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000350','product_id','20000000-0000-4000-8000-000000000350','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),'40000000-0000-4000-8000-000000000350')$q$,'partial recovery leaves remaining deficit');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000350'),-1::numeric,'one unit of deficit remains');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000350'),0::bigint,'partially covered deficit still has no carrying value');
set local role authenticated;
select lives_ok($q$select public.post_purchase('10000000-0000-4000-8000-000000000350',date '2026-12-08',650,0,650,'stage3-recovery-crossing-350',jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000351','product_id','20000000-0000-4000-8000-000000000350','quantity',3,'entered_quantity',3,'entered_unit','piece','unit_cost',150,'line_total',450),jsonb_build_object('line_id','30000000-0000-4000-8000-000000000352','product_id','20000000-0000-4000-8000-000000000350','quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',200,'line_total',200)),'40000000-0000-4000-8000-000000000350')$q$,'ordered receipt lines cross deficit and add positive stock');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000350'),3::numeric,'three units physically available');
select is((select stock_value from public.products where id='20000000-0000-4000-8000-000000000350'),500::bigint,'only remaining two units at 150 plus one at 200 carry value');
select * from finish();
rollback;
