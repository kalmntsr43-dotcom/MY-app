begin;

select plan(7);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000161',
  'authenticated','authenticated','multi-device-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000161',
  '00000000-0000-4000-8000-000000000161',
  'متجر اختبار الأجهزة','mixed'
);

insert into public.products(id,store_id,name,quantity,unit)
values (
  '20000000-0000-4000-8000-000000000161',
  '10000000-0000-4000-8000-000000000161',
  'منتج موجود قبل الجهاز الجديد',6,'piece'
);

-- Existing device keeps its original local UUID -> server UUID mapping.
insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values (
  '10000000-0000-4000-8000-000000000161',
  'product',
  '30000000-0000-4000-8000-000000000161',
  '20000000-0000-4000-8000-000000000161',
  'old-device-product-161',
  '00000000-0000-4000-8000-000000000161'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000161',true);
select set_config('request.jwt.claim.role','authenticated',true);

create temporary table device_snapshot_ids(snapshot_id uuid primary key);
grant select,insert on device_snapshot_ids to authenticated;

insert into device_snapshot_ids
select (public.begin_store_snapshot(
  '10000000-0000-4000-8000-000000000161',
  'new-device-snapshot-161'
)->>'snapshot_id')::uuid;

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000161'
     and entity_type='product'
     and remote_entity_id='20000000-0000-4000-8000-000000000161'),
  2,
  'existing-device and restored-device mappings can target the same remote product'
);

select is(
  (select remote_entity_id from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000161'
     and entity_type='product'
     and local_entity_id='30000000-0000-4000-8000-000000000161'),
  '20000000-0000-4000-8000-000000000161'::uuid,
  'existing device mapping is preserved'
);

select is(
  (select remote_entity_id from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000161'
     and entity_type='product'
     and local_entity_id='20000000-0000-4000-8000-000000000161'),
  '20000000-0000-4000-8000-000000000161'::uuid,
  'snapshot creates a same-UUID mapping for the restored device'
);

select lives_ok(
  $$
    select public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000161',
      'product.updated',
      '20000000-0000-4000-8000-000000000161',
      'new-device-product-update-161',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000161',
        'storeId','10000000-0000-4000-8000-000000000161',
        'name','اسم المنتج بعد التحديث من الجهاز الجديد',
        'barcode','MULTI-161',
        'unitBarcode','MULTI-UNIT-161',
        'cartonBarcode','MULTI-CARTON-161',
        'category','عام',
        'lastKnownCost',100,
        'retailPrice',150,
        'wholesalePrice',130,
        'reorderLevel',1,
        'unitsPerCarton',1,
        'archived',false
      ),
      null
    )
  $$,
  'restored device can update an existing product using its server UUID'
);

select is(
  (select name from public.products
   where id='20000000-0000-4000-8000-000000000161'),
  'اسم المنتج بعد التحديث من الجهاز الجديد',
  'restored-device update changes the intended remote product'
);

select lives_ok(
  $$
    select public.begin_store_snapshot(
      '10000000-0000-4000-8000-000000000161',
      'second-device-snapshot-161'
    )
  $$,
  'a second snapshot can be created without duplicating identity mappings'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000161'
     and entity_type='product'
     and remote_entity_id='20000000-0000-4000-8000-000000000161'),
  2,
  'repeated snapshots keep the identity mapping idempotent'
);

select public.finish_store_snapshot((select snapshot_id from device_snapshot_ids));

select * from finish();
rollback;
