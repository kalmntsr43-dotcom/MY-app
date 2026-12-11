begin;

select plan(6);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000270',
  'authenticated','authenticated','catalog-barcode-270@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
  ('10000000-0000-4000-8000-000000000270','00000000-0000-4000-8000-000000000270','متجر اختبار تفرد الباركود','mixed'),
  ('10000000-0000-4000-8000-000000000271','00000000-0000-4000-8000-000000000270','متجر اختبار عزل الباركود','mixed');

insert into public.products(
  id,store_id,name,barcode,unit_barcode,carton_barcode,unit,quantity,
  stock_value,last_known_cost,retail_price
) values (
  '20000000-0000-4000-8000-000000000270',
  '10000000-0000-4000-8000-000000000270',
  'منتج أساسي','BASE-270','UNIT-270','CARTON-270',
  'piece',0,0,100,150
);

insert into public.product_variants(
  id,store_id,product_id,barcode,size,quantity,stock_value,unit_cost,
  retail_price,wholesale_price,reorder_level
) values (
  '21000000-0000-4000-8000-000000000270',
  '10000000-0000-4000-8000-000000000270',
  '20000000-0000-4000-8000-000000000270',
  'VARIANT-270','42',0,0,100,500,450,0
);

select throws_ok(
  $$ insert into public.products(id,store_id,name,barcode,unit_barcode,unit,quantity,stock_value,last_known_cost,retail_price)
     values ('20000000-0000-4000-8000-000000000271','10000000-0000-4000-8000-000000000270','تعارض','VARIANT-270','VARIANT-270','piece',0,0,100,150) $$,
  '23505','catalog_barcode_already_used_by_variant',
  'product barcode cannot collide with a variant barcode'
);

select throws_ok(
  $$ insert into public.product_variants(id,store_id,product_id,barcode,size,quantity,stock_value,unit_cost,retail_price,wholesale_price,reorder_level)
     values ('21000000-0000-4000-8000-000000000271','10000000-0000-4000-8000-000000000270','20000000-0000-4000-8000-000000000270','UNIT-270','43',0,0,100,500,450,0) $$,
  '23505','catalog_barcode_already_used_by_product',
  'variant barcode cannot collide with a product unit barcode'
);

select throws_ok(
  $$ update public.products set carton_barcode='VARIANT-270'
     where id='20000000-0000-4000-8000-000000000270' $$,
  '23505','catalog_barcode_already_used_by_variant',
  'product barcode edits cannot collide with an existing variant'
);

select throws_ok(
  $$ update public.product_variants set barcode='BASE-270'
     where id='21000000-0000-4000-8000-000000000270' $$,
  '23505','catalog_barcode_already_used_by_product',
  'variant barcode edits cannot collide with the parent product'
);

select lives_ok(
  $$ insert into public.products(id,store_id,name,barcode,unit_barcode,carton_barcode,unit,quantity,stock_value,last_known_cost,retail_price)
     values ('20000000-0000-4000-8000-000000000272','10000000-0000-4000-8000-000000000271','منتج في متجر ثان','BASE-270','BASE-270',null,'piece',0,0,100,150) $$,
  'the same barcode remains valid in a different store'
);

select ok(
  (select count(*)=1 from public.product_variants where store_id='10000000-0000-4000-8000-000000000270' and barcode='VARIANT-270')
  and (select count(*)=1 from public.products where store_id='10000000-0000-4000-8000-000000000270' and barcode='BASE-270'),
  'rejected writes leave the original catalog records unchanged'
);

select * from finish();
rollback;
