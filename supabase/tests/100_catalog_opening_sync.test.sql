begin;

select plan(41);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000101',
  'authenticated','authenticated','catalog-opening-sync@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
(
  '10000000-0000-4000-8000-000000000101',
  '00000000-0000-4000-8000-000000000101',
  'متجر اختبار الكتالوج والافتتاحيات','mixed'
),
(
  '10000000-0000-4000-8000-000000000102',
  '00000000-0000-4000-8000-000000000101',
  'متجر اختبار تعارض الصندوق','mixed'
);

-- Seed deliberate mapping conflicts before assuming the authenticated role.
insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values
(
  '10000000-0000-4000-8000-000000000101',
  'product',
  '20000000-0000-4000-8000-000000000102',
  '24000000-0000-4000-8000-000000000102',
  'catalog-product-conflict-101',
  '00000000-0000-4000-8000-000000000101'
),
(
  '10000000-0000-4000-8000-000000000102',
  'cashAccount',
  '22000000-0000-4000-8000-000000000102',
  '24000000-0000-4000-8000-000000000102',
  'cash-account-conflict-102',
  '00000000-0000-4000-8000-000000000101'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000101',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'product.created',
      '20000000-0000-4000-8000-000000000101',
      'catalog-product-create-101',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'name','منتج برصيد افتتاحي',
        'barcode','CAT-101',
        'unitBarcode','UNIT-101',
        'cartonBarcode','CARTON-101',
        'category','عام',
        'quantity',5,
        'unit','piece',
        'unitsPerCarton',12,
        'stockValue',500,
        'lastKnownCost',100,
        'retailPrice',150,
        'wholesalePrice',130,
        'reorderLevel',1,
        'archived',false,
        'createdAt','2026-12-08T10:00:00Z'
      ),
      jsonb_build_object(
        'id','30000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'productId','20000000-0000-4000-8000-000000000101',
        'type','opening',
        'quantityChange',5,
        'costImpact',500,
        'dateKey','2026-12-08',
        'referenceId',null,
        'note','رصيد افتتاحي'
      )
    )
  $$,
  'catalog product creation accepts a matching opening stock movement'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000101'),
  5::numeric,
  'catalog product creation preserves its opening stock quantity'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000101'
     and entity_type='stockMovement'
     and local_entity_id='30000000-0000-4000-8000-000000000101'),
  1,
  'catalog opening stock movement receives an identity mapping'
);

select is(
  (
    public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'product.created',
      '20000000-0000-4000-8000-000000000101',
      'catalog-product-create-101',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'name','منتج برصيد افتتاحي',
        'barcode','CAT-101',
        'unitBarcode','UNIT-101',
        'cartonBarcode','CARTON-101',
        'category','عام',
        'quantity',5,
        'unit','piece',
        'unitsPerCarton',12,
        'stockValue',500,
        'lastKnownCost',100,
        'retailPrice',150,
        'wholesalePrice',130,
        'reorderLevel',1,
        'archived',false,
        'createdAt','2026-12-08T10:00:00Z'
      ),
      jsonb_build_object(
        'id','30000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'productId','20000000-0000-4000-8000-000000000101',
        'type','opening',
        'quantityChange',5,
        'costImpact',500,
        'dateKey','2026-12-08',
        'referenceId',null,
        'note','رصيد افتتاحي'
      )
    )->>'remoteId'
  ),
  '20000000-0000-4000-8000-000000000101',
  'catalog event replay returns the same client-generated identity'
);

select throws_ok(
  $$
    select public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'product.created',
      '20000000-0000-4000-8000-000000000101',
      'catalog-product-create-101',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'name','اسم مختلف',
        'quantity',5,'unit','piece','unitsPerCarton',12,
        'stockValue',500,'lastKnownCost',100,'retailPrice',150,
        'wholesalePrice',130,'reorderLevel',1
      ),
      null
    )
  $$,
  'P0001',
  'idempotency_key_reused_for_different_catalog_event',
  'catalog event key cannot be reused with a changed payload'
);

select lives_ok(
  $$
    select public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'product.updated',
      '20000000-0000-4000-8000-000000000101',
      'catalog-product-update-101',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'name','اسم المنتج بعد التحديث',
        'barcode','CAT-101',
        'unitBarcode','UNIT-101',
        'cartonBarcode','CARTON-101',
        'category','محدث',
        'lastKnownCost',110,
        'retailPrice',170,
        'wholesalePrice',140,
        'reorderLevel',2,
        'unitsPerCarton',12,
        'archived',false
      ),
      null
    )
  $$,
  'product update sync changes catalog fields without replacing stock'
);

select is(
  (select name from public.products
   where id='20000000-0000-4000-8000-000000000101'),
  'اسم المنتج بعد التحديث',
  'product update stores the new product name'
);

select lives_ok(
  $$
    select public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'product.archived',
      '20000000-0000-4000-8000-000000000101',
      'catalog-product-archive-101',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'name','اسم المنتج بعد التحديث'
      ),
      null
    )
  $$,
  'product archive sync marks the product archived'
);

select is(
  (select archived from public.products
   where id='20000000-0000-4000-8000-000000000101'),
  true,
  'product archive does not physically delete the product'
);

select throws_ok(
  $$
    select public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'product.created',
      '20000000-0000-4000-8000-000000000102',
      'catalog-product-map-conflict-101',
      jsonb_build_object(
        'id','20000000-0000-4000-8000-000000000102',
        'storeId','10000000-0000-4000-8000-000000000101',
        'name','منتج تعارض',
        'quantity',0,'unit','piece','unitsPerCarton',1,
        'stockValue',0,'lastKnownCost',0,'retailPrice',0,
        'wholesalePrice',0,'reorderLevel',0
      ),
      null
    )
  $$,
  'P0001',
  'catalog_entity_mapping_conflict',
  'catalog creation rejects a conflicting pre-existing identity mapping'
);

select is(
  (select count(*)::integer from public.products
   where id='20000000-0000-4000-8000-000000000102'),
  0,
  'catalog identity conflict leaves no product record'
);

select lives_ok(
  $$
    select public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'customer.created',
      '40000000-0000-4000-8000-000000000101',
      'catalog-customer-create-101',
      jsonb_build_object(
        'id','40000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'name','عميل افتتاحي',
        'phone','771234567',
        'creditLimit',5000,
        'createdAt','2026-12-08T10:00:00Z'
      ),
      null
    )
  $$,
  'customer creation sync stores the client-generated customer identity'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000101'
     and entity_type='customer'
     and local_entity_id='40000000-0000-4000-8000-000000000101'),
  1,
  'customer creation records its identity mapping'
);

select lives_ok(
  $$
    select public.apply_catalog_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'supplier.created',
      '40000000-0000-4000-8000-000000000102',
      'catalog-supplier-create-101',
      jsonb_build_object(
        'id','40000000-0000-4000-8000-000000000102',
        'storeId','10000000-0000-4000-8000-000000000101',
        'name','مورد افتتاحي',
        'phone','770000111',
        'createdAt','2026-12-08T10:00:00Z'
      ),
      null
    )
  $$,
  'supplier creation sync stores the client-generated supplier identity'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000101'
     and entity_type='supplier'
     and local_entity_id='40000000-0000-4000-8000-000000000102'),
  1,
  'supplier creation records its identity mapping'
);

select lives_ok(
  $$
    select public.apply_opening_debt_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'opening-debt-customer-101',
      'customer',
      '40000000-0000-4000-8000-000000000101',
      jsonb_build_object(
        'id','23000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'partyType','customer',
        'partyId','40000000-0000-4000-8000-000000000101',
        'referenceId','22000000-0000-4000-8000-000000000101',
        'originalAmount',70,
        'remainingAmount',70,
        'dateKey','2026-12-08',
        'settled',false,
        'createdAt','2026-12-08T10:00:00Z'
      )
    )
  $$,
  'opening debt sync creates an opening customer debt after the party is mapped'
);

select is(
  (select remaining_amount from public.debts
   where id='23000000-0000-4000-8000-000000000101'),
  70::bigint,
  'opening debt preserves the original outstanding amount'
);

select is(
  (select balance from public.customers
   where id='40000000-0000-4000-8000-000000000101'),
  70::bigint,
  'opening debt updates the customer balance exactly once'
);

select is(
  (
    public.apply_opening_debt_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'opening-debt-customer-101',
      'customer',
      '40000000-0000-4000-8000-000000000101',
      jsonb_build_object(
        'id','23000000-0000-4000-8000-000000000101',
        'storeId','10000000-0000-4000-8000-000000000101',
        'partyType','customer',
        'partyId','40000000-0000-4000-8000-000000000101',
        'referenceId','22000000-0000-4000-8000-000000000101',
        'originalAmount',70,
        'remainingAmount',70,
        'dateKey','2026-12-08',
        'settled',false,
        'createdAt','2026-12-08T10:00:00Z'
      )
    )->>'remoteId'
  ),
  '23000000-0000-4000-8000-000000000101',
  'opening debt replay returns the same debt identity without duplicating its balance'
);

select lives_ok(
  $$
    select public.apply_cash_opening_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'cash-opening-sync-101',
      '22000000-0000-4000-8000-000000000101',
      500,
      date '2026-12-08'
    )
  $$,
  'cash opening sync creates and maps the server cash account'
);

select is(
  (select opening_balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000101'),
  500::bigint,
  'cash opening sync preserves the opening balance'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000101'
     and entity_type='cashAccount'
     and local_entity_id='22000000-0000-4000-8000-000000000101'),
  1,
  'cash opening sync stores the local-to-remote account mapping'
);

select is(
  (
    public.apply_cash_opening_sync_event(
      '10000000-0000-4000-8000-000000000101',
      'cash-opening-sync-101',
      '22000000-0000-4000-8000-000000000101',
      500,
      date '2026-12-08'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000101'
     and entity_type='cashAccount'
     and local_entity_id='22000000-0000-4000-8000-000000000101'),
  'cash opening replay returns the same remote account identity'
);

select throws_ok(
  $$
    select public.apply_cash_opening_sync_event(
      '10000000-0000-4000-8000-000000000102',
      'cash-opening-conflict-102',
      '22000000-0000-4000-8000-000000000102',
      700,
      date '2026-12-08'
    )
  $$,
  'P0001',
  'cash_account_mapping_conflict',
  'cash opening rejects a conflicting local account mapping'
);

select is(
  (select count(*)::integer from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000102'),
  0,
  'cash account mapping conflict rolls back cash account creation'
);

-- E13: reuse the existing isolated customer and record a note without altering cash or stock.
select lives_ok($e13$
  select public.apply_opening_debt_note_sync_event(
    '10000000-0000-4000-8000-000000000101','opening-note-e13-101','customer','40000000-0000-4000-8000-000000000101',
    '{"id":"23000000-0000-4000-8000-000000000103","storeId":"10000000-0000-4000-8000-000000000101","partyType":"customer","partyId":"40000000-0000-4000-8000-000000000101","referenceId":"10000000-0000-4000-8000-000000000101","originalAmount":15,"remainingAmount":15,"dateKey":"2026-12-08","settled":false,"note":"ملاحظة اختبار"}'::jsonb)
$e13$,'opening debt with note is accepted');

select is((select note from public.debts where id='23000000-0000-4000-8000-000000000103'),'ملاحظة اختبار','note is stored');
select is((select note from public.debts where id='23000000-0000-4000-8000-000000000101'),null::text,'old debt remains compatible');
select is((select balance from public.customers where id='40000000-0000-4000-8000-000000000101'),85::bigint,'only original debt amount changes balance');
select lives_ok($e13$
  select public.apply_opening_debt_note_sync_event(
    '10000000-0000-4000-8000-000000000101','opening-note-e13-101','customer','40000000-0000-4000-8000-000000000101',
    '{"id":"23000000-0000-4000-8000-000000000103","storeId":"10000000-0000-4000-8000-000000000101","partyType":"customer","partyId":"40000000-0000-4000-8000-000000000101","referenceId":"10000000-0000-4000-8000-000000000101","originalAmount":15,"remainingAmount":15,"dateKey":"2026-12-08","settled":false,"note":"ملاحظة اختبار"}'::jsonb)
$e13$,'same note replay succeeds');
select is((select balance from public.customers where id='40000000-0000-4000-8000-000000000101'),85::bigint,'note replay cannot duplicate debt');
select throws_ok($e13$
  select public.apply_opening_debt_note_sync_event(
    '10000000-0000-4000-8000-000000000101','opening-note-e13-101','customer','40000000-0000-4000-8000-000000000101',
    '{"id":"23000000-0000-4000-8000-000000000103","storeId":"10000000-0000-4000-8000-000000000101","partyType":"customer","partyId":"40000000-0000-4000-8000-000000000101","referenceId":"10000000-0000-4000-8000-000000000101","originalAmount":15,"remainingAmount":15,"dateKey":"2026-12-08","settled":false,"note":"ملاحظة مختلفة"}'::jsonb)
$e13$,'P0001','idempotency_key_reused_for_different_opening_debt','changed note cannot reuse the original key');
select throws_ok($e13$
  select public.apply_opening_debt_note_sync_event(
    '10000000-0000-4000-8000-000000000101','opening-note-e13-102','customer','40000000-0000-4000-8000-000000000101',
    jsonb_build_object('note',repeat('x',501)))
$e13$,'P0001','invalid_debt_note','overlong note rejected before any posting');

-- DB01: verify safe aggregation, canonical opening provenance, and closed prefix.
select is((select is_opening_debt from public.debts where id='23000000-0000-4000-8000-000000000101'),true,'legacy reference is explicitly marked by authoritative opening RPC');
select throws_ok($q$select public.apply_opening_debt_sync_event(
 '10000000-0000-4000-8000-000000000101','db01-unsafe-debt-101','customer','40000000-0000-4000-8000-000000000101',
 '{"id":"23000000-0000-4000-8000-000000000104","storeId":"10000000-0000-4000-8000-000000000101","partyType":"customer","partyId":"40000000-0000-4000-8000-000000000101","referenceId":"10000000-0000-4000-8000-000000000101","originalAmount":9007199254740991,"remainingAmount":9007199254740991,"dateKey":"2026-12-08","settled":false}'::jsonb)
$q$,'P0001','opening_debt_party_missing_or_unsafe_balance','aggregate above safe integer is rejected');
select lives_ok($q$select public.apply_day_close_sync_event('10000000-0000-4000-8000-000000000101','55000000-0000-4000-8000-000000000101',date '2026-12-08',500,500,0,null,'db01-close-opening-101')$q$,'close after opening movements');
select throws_ok($q$select public.apply_opening_debt_sync_event(
 '10000000-0000-4000-8000-000000000101','db01-late-customer-101','customer','40000000-0000-4000-8000-000000000101',
 '{"id":"23000000-0000-4000-8000-000000000105","storeId":"10000000-0000-4000-8000-000000000101","partyType":"customer","partyId":"40000000-0000-4000-8000-000000000101","referenceId":"10000000-0000-4000-8000-000000000101","originalAmount":70,"remainingAmount":70,"dateKey":"2026-12-08","settled":false}'::jsonb)
$q$,'P0001','inventory_day_closed','closed day rejects late opening debt');
select throws_ok($q$select public.apply_opening_debt_note_sync_event(
 '10000000-0000-4000-8000-000000000101','db01-late-supplier-101','supplier','40000000-0000-4000-8000-000000000102',
 '{"id":"23000000-0000-4000-8000-000000000106","storeId":"10000000-0000-4000-8000-000000000101","partyType":"supplier","partyId":"40000000-0000-4000-8000-000000000102","referenceId":"10000000-0000-4000-8000-000000000101","originalAmount":70,"remainingAmount":70,"dateKey":"2026-12-07","settled":false,"note":"late"}'::jsonb)
$q$,'P0001','inventory_day_closed','closed prefix also rejects earlier supplier debt with note');
select lives_ok($q$select public.apply_opening_debt_note_sync_event(
 '10000000-0000-4000-8000-000000000101','opening-note-e13-101','customer','40000000-0000-4000-8000-000000000101',
 '{"id":"23000000-0000-4000-8000-000000000103","storeId":"10000000-0000-4000-8000-000000000101","partyType":"customer","partyId":"40000000-0000-4000-8000-000000000101","referenceId":"10000000-0000-4000-8000-000000000101","originalAmount":15,"remainingAmount":15,"dateKey":"2026-12-08","settled":false,"note":"ملاحظة اختبار"}'::jsonb)
$q$,'completed note replay still works after close');
select is((select balance from public.customers where id='40000000-0000-4000-8000-000000000101'),85::bigint,'rejected opening debt has no balance effect');
select is((select count(*) from public.debts where id in ('23000000-0000-4000-8000-000000000104','23000000-0000-4000-8000-000000000105','23000000-0000-4000-8000-000000000106')),0::bigint,'no partial rejected debts');
select * from finish();
rollback;
