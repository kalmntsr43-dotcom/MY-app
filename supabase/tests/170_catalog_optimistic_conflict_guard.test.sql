begin;

select plan(6);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000171',
  'authenticated','authenticated','catalog-conflict@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000171',
  '00000000-0000-4000-8000-000000000171',
  'متجر تعارض الكتالوج','mixed'
);

insert into public.products(
  id,store_id,name,barcode,unit_barcode,carton_barcode,category,
  quantity,unit,units_per_carton,stock_value,last_known_cost,
  retail_price,wholesale_price,reorder_level,archived,
  created_at,updated_at
) values (
  '20000000-0000-4000-8000-000000000171',
  '10000000-0000-4000-8000-000000000171',
  'منتج قبل التعديل','BASE-171','UNIT-171','CARTON-171','عام',
  10,'piece',12,1000,100,150,130,1,false,now(),now()
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000171',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.apply_catalog_sync_event_with_conflict_guard(
      '10000000-0000-4000-8000-000000000171',
      'product.updated',
      '20000000-0000-4000-8000-000000000171',
      'catalog-update-first-171',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000171',
        'storeId','10000000-0000-4000-8000-000000000171',
        'name','منتج بعد تعديل الجهاز الأول',
        'barcode','BASE-171','unitBarcode','UNIT-171','cartonBarcode','CARTON-171',
        'category','عام','unit','piece','unitsPerCarton',12,
        'lastKnownCost',100,'retailPrice',170,'wholesalePrice',130,
        'reorderLevel',1,'archived',false
      ),
      null,
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000171',
        'storeId','10000000-0000-4000-8000-000000000171',
        'name','منتج قبل التعديل',
        'barcode','BASE-171','unitBarcode','UNIT-171','cartonBarcode','CARTON-171',
        'category','عام','unit','piece','unitsPerCarton',12,
        'lastKnownCost',100,'retailPrice',150,'wholesalePrice',130,
        'reorderLevel',1,'archived',false
      )
    )
  $$,
  'a catalog update succeeds when its base fields still match the server'
);

select is(
  (select name from public.products where id='20000000-0000-4000-8000-000000000171'),
  'منتج بعد تعديل الجهاز الأول',
  'the accepted catalog update is persisted'
);

-- Simulate a committed ledger RPC result as the database owner. The authenticated
-- client must not bypass the ledger guard with a direct stock update.
reset role;
update public.products
set quantity=quantity-1,stock_value=stock_value-100,updated_at=now()
where id='20000000-0000-4000-8000-000000000171';
set local role authenticated;

select lives_ok(
  $$
    select public.apply_catalog_sync_event_with_conflict_guard(
      '10000000-0000-4000-8000-000000000171',
      'product.updated',
      '20000000-0000-4000-8000-000000000171',
      'catalog-update-after-sale-171',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000171',
        'storeId','10000000-0000-4000-8000-000000000171',
        'name','منتج بعد تعديل السعر',
        'barcode','BASE-171','unitBarcode','UNIT-171','cartonBarcode','CARTON-171',
        'category','عام','unit','piece','unitsPerCarton',12,
        'lastKnownCost',100,'retailPrice',180,'wholesalePrice',130,
        'reorderLevel',1,'archived',false
      ),
      null,
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000171',
        'storeId','10000000-0000-4000-8000-000000000171',
        'name','منتج بعد تعديل الجهاز الأول',
        'barcode','BASE-171','unitBarcode','UNIT-171','cartonBarcode','CARTON-171',
        'category','عام','unit','piece','unitsPerCarton',12,
        'lastKnownCost',100,'retailPrice',170,'wholesalePrice',130,
        'reorderLevel',1,'archived',false
      )
    )
  $$,
  'stock-only changes do not block a catalog edit based on unchanged catalog fields'
);

select throws_ok(
  $$
    select public.apply_catalog_sync_event_with_conflict_guard(
      '10000000-0000-4000-8000-000000000171',
      'product.updated',
      '20000000-0000-4000-8000-000000000171',
      'catalog-update-stale-171',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000171',
        'storeId','10000000-0000-4000-8000-000000000171',
        'name','تعديل قديم من جهاز آخر',
        'barcode','BASE-171','unitBarcode','UNIT-171','cartonBarcode','CARTON-171',
        'category','عام','unit','piece','unitsPerCarton',12,
        'lastKnownCost',100,'retailPrice',160,'wholesalePrice',130,
        'reorderLevel',1,'archived',false
      ),
      null,
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000171',
        'storeId','10000000-0000-4000-8000-000000000171',
        'name','منتج قبل التعديل',
        'barcode','BASE-171','unitBarcode','UNIT-171','cartonBarcode','CARTON-171',
        'category','عام','unit','piece','unitsPerCarton',12,
        'lastKnownCost',100,'retailPrice',150,'wholesalePrice',130,
        'reorderLevel',1,'archived',false
      )
    )
  $$,
  '40001',
  'catalog_conflict_product_changed_on_another_device',
  'a stale device cannot overwrite another device catalog edit'
);

select is(
  (select name from public.products where id='20000000-0000-4000-8000-000000000171'),
  'منتج بعد تعديل السعر',
  'the rejected stale edit leaves the accepted server value unchanged'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.apply_catalog_sync_event_with_conflict_guard(uuid,text,uuid,text,jsonb,jsonb,jsonb)',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.apply_catalog_sync_event_with_conflict_guard(uuid,text,uuid,text,jsonb,jsonb,jsonb)',
    'execute'
  ),
  'only authenticated users may call the tenant-guarded conflict RPC'
);

select * from finish();
rollback;
