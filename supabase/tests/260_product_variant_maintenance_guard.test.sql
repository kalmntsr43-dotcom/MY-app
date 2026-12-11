begin;

select plan(10);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000260',
  'authenticated','authenticated','variant-maintenance-260@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000260',
  '00000000-0000-4000-8000-000000000260',
  'متجر اختبار حماية متغيرات المنتج','mixed'
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values
(
  '20000000-0000-4000-8000-000000000260',
  '10000000-0000-4000-8000-000000000260',
  'منتج اختبار الخيارات','piece',0,0,100,150
);

insert into public.product_variants(
  id,store_id,product_id,sku,size,color,attributes,quantity,stock_value,
  unit_cost,retail_price,wholesale_price,reorder_level,archived
) values
(
  '21000000-0000-4000-8000-000000000260',
  '10000000-0000-4000-8000-000000000260',
  '20000000-0000-4000-8000-000000000260',
  'SHOE-40','40','أسود','{"material":"جلد"}'::jsonb,
  0,0,100,5000,4500,2,false
),
(
  '21000000-0000-4000-8000-000000000261',
  '10000000-0000-4000-8000-000000000260',
  '20000000-0000-4000-8000-000000000260',
  'SHOE-41','41','أسود','{"material":"جلد"}'::jsonb,
  2,200,100,5000,4500,2,false
);

insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values
(
  '10000000-0000-4000-8000-000000000260','product',
  '20000000-0000-4000-8000-000000000260',
  '20000000-0000-4000-8000-000000000260',
  'variant-parent-map-260','00000000-0000-4000-8000-000000000260'
),
(
  '10000000-0000-4000-8000-000000000260','productVariant',
  '22000000-0000-4000-8000-000000000260',
  '21000000-0000-4000-8000-000000000260',
  'variant-local-map-260','00000000-0000-4000-8000-000000000260'
),
(
  '10000000-0000-4000-8000-000000000260','productVariant',
  '22000000-0000-4000-8000-000000000261',
  '21000000-0000-4000-8000-000000000261',
  'variant-local-map-261','00000000-0000-4000-8000-000000000260'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000260',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.apply_product_variant_maintenance_sync_event(
      '10000000-0000-4000-8000-000000000260',
      '22000000-0000-4000-8000-000000000260',
      '21000000-0000-4000-8000-000000000260',
      '20000000-0000-4000-8000-000000000260',
      'variant-update-guard-260',
      'productVariant.updated',
      '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5000,"wholesalePrice":4500,"reorderLevel":2,"archived":false}'::jsonb,
      '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":false}'::jsonb
    )
  $$,
  'variant update succeeds only from the exact expected base'
);

select is(
  public.apply_product_variant_maintenance_sync_event(
    '10000000-0000-4000-8000-000000000260',
    '22000000-0000-4000-8000-000000000260',
    '21000000-0000-4000-8000-000000000260',
    '20000000-0000-4000-8000-000000000260',
    'variant-update-guard-260',
    'productVariant.updated',
    '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5000,"wholesalePrice":4500,"reorderLevel":2,"archived":false}'::jsonb,
    '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":false}'::jsonb
  ),
  public.apply_product_variant_maintenance_sync_event(
    '10000000-0000-4000-8000-000000000260',
    '22000000-0000-4000-8000-000000000260',
    '21000000-0000-4000-8000-000000000260',
    '20000000-0000-4000-8000-000000000260',
    'variant-update-guard-260',
    'productVariant.updated',
    '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5000,"wholesalePrice":4500,"reorderLevel":2,"archived":false}'::jsonb,
    '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":false}'::jsonb
  ),
  'same update key and payload replays the exact server receipt'
);

select throws_ok(
  $$
    select public.apply_product_variant_maintenance_sync_event(
      '10000000-0000-4000-8000-000000000260',
      '22000000-0000-4000-8000-000000000260',
      '21000000-0000-4000-8000-000000000260',
      '20000000-0000-4000-8000-000000000260',
      'variant-stale-update-260',
      'productVariant.updated',
      '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5000,"wholesalePrice":4500,"reorderLevel":2,"archived":false}'::jsonb,
      '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-STALE","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5300,"wholesalePrice":4500,"reorderLevel":2,"archived":false}'::jsonb
    )
  $$,
  '40001',
  'product_variant_conflict',
  'stale variant update is rejected after the base changed'
);

select lives_ok(
  $$
    select public.apply_product_variant_maintenance_sync_event(
      '10000000-0000-4000-8000-000000000260',
      '22000000-0000-4000-8000-000000000260',
      '21000000-0000-4000-8000-000000000260',
      '20000000-0000-4000-8000-000000000260',
      'variant-archive-guard-260',
      'productVariant.archived',
      '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":false}'::jsonb,
      '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":true}'::jsonb
    )
  $$,
  'zero-stock variant archives successfully with a compare-and-swap guard'
);

select is(
  public.apply_product_variant_maintenance_sync_event(
    '10000000-0000-4000-8000-000000000260',
    '22000000-0000-4000-8000-000000000260',
    '21000000-0000-4000-8000-000000000260',
    '20000000-0000-4000-8000-000000000260',
    'variant-archive-guard-260',
    'productVariant.archived',
    '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":false}'::jsonb,
    '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":true}'::jsonb
  ),
  public.apply_product_variant_maintenance_sync_event(
    '10000000-0000-4000-8000-000000000260',
    '22000000-0000-4000-8000-000000000260',
    '21000000-0000-4000-8000-000000000260',
    '20000000-0000-4000-8000-000000000260',
    'variant-archive-guard-260',
    'productVariant.archived',
    '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":false}'::jsonb,
    '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":0,"stockValue":0,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":true}'::jsonb
  ),
  'same archive key and payload replays the exact server receipt'
);

reset role;
select is(
  (select archived from public.product_variants
   where id='21000000-0000-4000-8000-000000000260'),
  true,
  'archive status is persisted'
);

-- Simulate the stock restoration already committed by the sale-return/cancellation RPC.
update public.product_variants
set quantity=1, stock_value=100, unit_cost=100
where id='21000000-0000-4000-8000-000000000260';

set local role authenticated;
select lives_ok(
  $$
    select public.apply_product_variant_maintenance_sync_event(
      '10000000-0000-4000-8000-000000000260',
      '22000000-0000-4000-8000-000000000260',
      '21000000-0000-4000-8000-000000000260',
      '20000000-0000-4000-8000-000000000260',
      'variant-reactivate-after-sale-return-260',
      'productVariant.updated',
      '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":1,"stockValue":100,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":true}'::jsonb,
      '{"id":"22000000-0000-4000-8000-000000000260","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-40-UPDATED","barcode":null,"size":"40","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":1,"stockValue":100,"unitCost":100,"retailPrice":5500,"wholesalePrice":4700,"reorderLevel":3,"archived":false}'::jsonb
    )
  $$,
  'archived variant reactivates only after stock has been restored'
);

reset role;
select is(
  (select archived from public.product_variants
   where id='21000000-0000-4000-8000-000000000260'),
  false,
  'reactivation state is persisted'
);

set local role authenticated;

select throws_ok(
  $$
    select public.apply_product_variant_maintenance_sync_event(
      '10000000-0000-4000-8000-000000000260',
      '22000000-0000-4000-8000-000000000261',
      '21000000-0000-4000-8000-000000000261',
      '20000000-0000-4000-8000-000000000260',
      'variant-archive-stock-261',
      'productVariant.archived',
      '{"id":"22000000-0000-4000-8000-000000000261","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-41","barcode":null,"size":"41","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":2,"stockValue":200,"unitCost":100,"retailPrice":5000,"wholesalePrice":4500,"reorderLevel":2,"archived":false}'::jsonb,
      '{"id":"22000000-0000-4000-8000-000000000261","storeId":"10000000-0000-4000-8000-000000000260","productId":"20000000-0000-4000-8000-000000000260","sku":"SHOE-41","barcode":null,"size":"41","color":"أسود","model":null,"attributes":{"material":"جلد"},"quantity":2,"stockValue":200,"unitCost":100,"retailPrice":5000,"wholesalePrice":4500,"reorderLevel":2,"archived":true}'::jsonb
    )
  $$,
  '23514',
  'product_variant_has_stock',
  'variant with stock cannot be archived'
);

select ok(
  has_function_privilege('authenticated','public.apply_product_variant_maintenance_sync_event(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb)','execute')
  and not has_function_privilege('anon','public.apply_product_variant_maintenance_sync_event(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb)','execute'),
  'maintenance RPC is available only to authenticated users'
);

select * from finish();
rollback;