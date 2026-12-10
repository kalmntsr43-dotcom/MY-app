begin;

select plan(27);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000061',
  'authenticated','authenticated','inventory-sync-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity,prevent_negative_stock)
values (
  '10000000-0000-4000-8000-000000000061',
  '00000000-0000-4000-8000-000000000061',
  'متجر اختبار مزامنة المخزون','mixed',true
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values (
  '20000000-0000-4000-8000-000000000061',
  '10000000-0000-4000-8000-000000000061',
  'منتج مزامنة المخزون','piece',10,1000,100,150
);

-- The local product ID intentionally differs from the remote product ID.
insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values (
  '10000000-0000-4000-8000-000000000061',
  'product',
  '21000000-0000-4000-8000-000000000061',
  '20000000-0000-4000-8000-000000000061',
  'product-created-061',
  '00000000-0000-4000-8000-000000000061'
);

insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values (
  '10000000-0000-4000-8000-000000000061',
  'damage',
  '22000000-0000-4000-8000-000000000063',
  '24000000-0000-4000-8000-000000000063',
  'conflicting-damage-map',
  '00000000-0000-4000-8000-000000000061'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000061',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.apply_inventory_damage_sync_event(
      '10000000-0000-4000-8000-000000000061',
      '22000000-0000-4000-8000-000000000061',
      '23000000-0000-4000-8000-000000000061',
      '21000000-0000-4000-8000-000000000061',
      date '2026-12-08',
      2,
      200,
      'تلف وحدتين عبر المزامنة',
      'sync-damage-061'
    )
  $$,
  'damage sync wrapper resolves the local product ID and posts the remote damage'
);

set local role postgres;
select is(
  (select cost from public.damages
   where store_id='10000000-0000-4000-8000-000000000061'
     and idempotency_key='sync-damage-061'),
  200::bigint,
  'damage sync wrapper verifies the expected cost'
);
set local role authenticated;

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000061'),
  8::numeric,
  'damage sync wrapper updates the remote product quantity'
);

set local role postgres;
select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000061'),
  800::bigint,
  'damage sync wrapper updates the remote stock value'
);
set local role authenticated;

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000061'
     and (
       (entity_type='damage' and local_entity_id='22000000-0000-4000-8000-000000000061')
       or (entity_type='stockMovement' and local_entity_id='23000000-0000-4000-8000-000000000061')
     )),
  2,
  'damage and stock movement receive local-to-remote mappings'
);

select is(
  (
    public.apply_inventory_damage_sync_event(
      '10000000-0000-4000-8000-000000000061',
      '22000000-0000-4000-8000-000000000061',
      '23000000-0000-4000-8000-000000000061',
      '21000000-0000-4000-8000-000000000061',
      date '2026-12-08',
      2,
      200,
      'تلف وحدتين عبر المزامنة',
      'sync-damage-061'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000061'
     and entity_type='damage'
     and local_entity_id='22000000-0000-4000-8000-000000000061'),
  'damage sync replay returns the same remote damage identity'
);

select is(
  (select count(*)::integer from public.damages
   where store_id='10000000-0000-4000-8000-000000000061'),
  1,
  'damage sync replay does not duplicate the remote damage'
);

select throws_ok(
  $$
    select public.apply_inventory_damage_sync_event(
      '10000000-0000-4000-8000-000000000061',
      '22000000-0000-4000-8000-000000000062',
      '23000000-0000-4000-8000-000000000062',
      '21000000-0000-4000-8000-000000000061',
      date '2026-12-08',
      1,
      199,
      'تكلفة متوقعة غير صحيحة',
      'sync-damage-wrong-cost'
    )
  $$,
  'P0001',
  'damage_cost_differs_from_local_ledger',
  'damage sync rejects a cost mismatch'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000061'),
  8::numeric,
  'failed damage sync rolls back the remote stock mutation'
);

select is(
  (select count(*)::integer from public.damages
   where store_id='10000000-0000-4000-8000-000000000061'),
  1,
  'failed damage sync leaves no extra damage record'
);


select throws_ok(
  $$
    select public.apply_inventory_damage_sync_event(
      '10000000-0000-4000-8000-000000000061',
      '22000000-0000-4000-8000-000000000063',
      '23000000-0000-4000-8000-000000000063',
      '21000000-0000-4000-8000-000000000061',
      date '2026-12-08',
      1,
      100,
      'تعارض هوية محلية',
      'sync-damage-mapping-conflict'
    )
  $$,
  'P0001',
  'damage_identity_mapping_conflict',
  'damage sync rejects a conflicting local-to-remote identity mapping'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000061'),
  8::numeric,
  'mapping conflict rolls back the underlying damage and stock change'
);

select is(
  (select count(*)::integer from public.damages
   where store_id='10000000-0000-4000-8000-000000000061'),
  1,
  'mapping conflict leaves no extra remote damage record'
);

select lives_ok(
  $$
    select public.apply_stock_count_sync_event(
      '10000000-0000-4000-8000-000000000061',
      '25000000-0000-4000-8000-000000000061',
      '26000000-0000-4000-8000-000000000061',
      '21000000-0000-4000-8000-000000000061',
      date '2026-12-08',
      5,
      8,
      -3,
      -300,
      'sync-stock-count-061',
      'جرد فعلي خمس قطع'
    )
  $$,
  'stock count sync wrapper validates the local expected snapshot and posts the count'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000061'),
  5::numeric,
  'stock count sync updates the remote quantity'
);

set local role postgres;
select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000061'),
  500::bigint,
  'stock count sync updates the remote stock value'
);
set local role authenticated;

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000061'
     and (
       entity_type='stockCount'
       or (entity_type='stockMovement'
           and local_entity_id='26000000-0000-4000-8000-000000000061')
     )),
  2,
  'stock count and its movement receive local-to-remote mappings'
);

select is(
  (
    public.apply_stock_count_sync_event(
      '10000000-0000-4000-8000-000000000061',
      '25000000-0000-4000-8000-000000000061',
      '26000000-0000-4000-8000-000000000061',
      '21000000-0000-4000-8000-000000000061',
      date '2026-12-08',
      5,
      8,
      -3,
      -300,
      'sync-stock-count-061',
      'جرد فعلي خمس قطع'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000061'
     and entity_type='stockCount'
     and local_entity_id='25000000-0000-4000-8000-000000000061'),
  'stock count sync replay returns the original remote count identity'
);

select is(
  (select count(*)::integer from public.stock_counts
   where store_id='10000000-0000-4000-8000-000000000061'),
  1,
  'stock count sync replay does not duplicate the remote count'
);

select throws_ok(
  $$
    select public.apply_stock_count_sync_event(
      '10000000-0000-4000-8000-000000000061',
      '25000000-0000-4000-8000-000000000062',
      '26000000-0000-4000-8000-000000000062',
      '21000000-0000-4000-8000-000000000061',
      date '2026-12-08',
      4,
      8,
      -4,
      -400,
      'sync-stock-count-wrong-system',
      'لقطة نظام غير صحيحة'
    )
  $$,
  'P0001',
  'stock_count_result_differs_from_local_ledger',
  'stock count sync rejects a stale expected system quantity'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000061'),
  5::numeric,
  'stale stock count expectation rolls back the base stock count'
);

select is(
  (select count(*)::integer from public.stock_counts
   where store_id='10000000-0000-4000-8000-000000000061'),
  1,
  'stale stock count expectation leaves no extra count record'
);

select throws_ok(
  $$
    select public.apply_stock_count_sync_event(
      '10000000-0000-4000-8000-000000000061',
      '25000000-0000-4000-8000-000000000063',
      '26000000-0000-4000-8000-000000000063',
      '21000000-0000-4000-8000-000000000061',
      date '2026-12-08',
      4,
      5,
      -1,
      -99,
      'sync-stock-count-wrong-cost',
      'تكلفة جرد غير صحيحة'
    )
  $$,
  'P0001',
  'stock_count_result_differs_from_local_ledger',
  'stock count sync rejects an incorrect expected cost impact'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000061'),
  5::numeric,
  'incorrect stock count cost expectation rolls back all remote writes'
);

select is(
  (select count(*)::integer from public.stock_counts
   where store_id='10000000-0000-4000-8000-000000000061'),
  1,
  'incorrect cost expectation leaves no extra count record'
);

select is(
  (select count(*)::integer from public.stock_movements
   where store_id='10000000-0000-4000-8000-000000000061'),
  2,
  'only the successful damage and stock count create movements'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000061'),
  6,
  'product, damage, movement, count, count movement, and conflict fixture mappings remain'
);

select * from finish();
rollback;
