begin;

select plan(15);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000231',
  'authenticated','authenticated','variant-receipt-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000231',
  '00000000-0000-4000-8000-000000000231',
  'متجر اختبار إيصالات المتغيرات','mixed'
);

insert into public.products(id,store_id,name,unit,quantity,stock_value)
values (
  '20000000-0000-4000-8000-000000000231',
  '10000000-0000-4000-8000-000000000231',
  'منتج أساس للمتغيرات','piece',0,0
);

create temporary table variant_receipt_test_results (
  label text primary key,
  result jsonb not null
);
grant select,insert,update on variant_receipt_test_results to authenticated;

select ok(
  not has_function_privilege(
    'anon',
    'public.apply_product_variant_sync_event(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric)',
    'EXECUTE'
  ),
  'anonymous users cannot execute product-variant creation'
);
select ok(
  has_function_privilege(
    'authenticated',
    'public.apply_product_variant_sync_event(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric)',
    'EXECUTE'
  ),
  'authenticated users can execute product-variant creation'
);
select ok(
  not has_table_privilege('authenticated','public.sync_event_receipts','SELECT'),
  'authenticated users cannot read internal event receipts directly'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000231',true);
select set_config('request.jwt.claim.role','authenticated',true);

insert into variant_receipt_test_results(label,result)
select 'first',public.apply_product_variant_sync_event(
  '10000000-0000-4000-8000-000000000231',
  '30000000-0000-4000-8000-000000000231',
  '20000000-0000-4000-8000-000000000231',
  'variant-receipt-key-231',
  'SKU-231','BAR-231','مقاس اختبار','لون اختبار','موديل اختبار',
  '{"material":"test"}'::jsonb,150,120,2
);

select is(
  (select result->>'localId' from variant_receipt_test_results where label='first'),
  '30000000-0000-4000-8000-000000000231',
  'first variant event preserves the local variant identity'
);

reset role;

select is(
  (select count(*)::integer from public.product_variants
   where store_id='10000000-0000-4000-8000-000000000231'
     and product_id='20000000-0000-4000-8000-000000000231'),
  1,
  'one variant row is created'
);
select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000231'
     and entity_type='productVariant'
     and local_entity_id='30000000-0000-4000-8000-000000000231'),
  1,
  'one local-to-remote variant mapping is created'
);
select is(
  (select count(*)::integer from public.sync_event_receipts
   where store_id='10000000-0000-4000-8000-000000000231'
     and event_key='variant-receipt-key-231'
     and entity_type='productVariant'),
  1,
  'one durable product-variant event receipt is created'
);
select is(
  (select count(*)::integer from public.store_sync_change_log
   where store_id='10000000-0000-4000-8000-000000000231'
     and entity_type='productVariant'
     and operation='upsert'),
  1,
  'the variant trigger writes exactly one Change Feed event'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000231',true);
select set_config('request.jwt.claim.role','authenticated',true);

insert into variant_receipt_test_results(label,result)
select 'replay',public.apply_product_variant_sync_event(
  '10000000-0000-4000-8000-000000000231',
  '30000000-0000-4000-8000-000000000231',
  '20000000-0000-4000-8000-000000000231',
  'variant-receipt-key-231',
  'SKU-231','BAR-231','مقاس اختبار','لون اختبار','موديل اختبار',
  '{"material":"test"}'::jsonb,150,120,2
);

select is(
  (select result->>'remoteId' from variant_receipt_test_results where label='replay'),
  (select result->>'remoteId' from variant_receipt_test_results where label='first'),
  'same-key replay returns the exact prior remote variant ID'
);

select throws_ok(
  $$ select public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000231',
    '30000000-0000-4000-8000-000000000231',
    '20000000-0000-4000-8000-000000000231',
    'variant-receipt-key-231',
    'SKU-231','BAR-231','مقاس اختبار','لون اختبار','موديل اختبار',
    '{"material":"test"}'::jsonb,999,120,2
  ) $$,
  'P0001',
  'product_variant_event_idempotency_conflict',
  'same event key with changed payload is rejected'
);

select throws_ok(
  $$ select public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000231',
    '30000000-0000-4000-8000-000000000231',
    '20000000-0000-4000-8000-000000000231',
    'variant-receipt-key-different-231',
    'SKU-231','BAR-231','مقاس اختبار','لون اختبار','موديل اختبار',
    '{"material":"test"}'::jsonb,150,120,2
  ) $$,
  '23505',
  'product_variant_local_identity_already_mapped',
  'same local variant identity cannot be claimed by a different event key'
);

reset role;

select is(
  (select count(*)::integer from public.product_variants
   where store_id='10000000-0000-4000-8000-000000000231'
     and product_id='20000000-0000-4000-8000-000000000231'),
  1,
  'replays and conflicts do not create extra variants'
);
select is(
  (select count(*)::integer from public.sync_event_receipts
   where store_id='10000000-0000-4000-8000-000000000231'
     and event_key='variant-receipt-key-231'),
  1,
  'replays and conflicts preserve one event receipt'
);
select is(
  (select count(*)::integer from public.store_sync_change_log
   where store_id='10000000-0000-4000-8000-000000000231'
     and entity_type='productVariant'),
  1,
  'replays and conflicts preserve one Change Feed event'
);

select * from finish();
rollback;
