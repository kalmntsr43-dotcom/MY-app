begin;

select plan(11);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000281',
  'authenticated','authenticated','variant-addition-281@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000281',
  '00000000-0000-4000-8000-000000000281',
  'متجر اختبار إضافة خيارات بعد المخزون','mixed'
);

-- Seed pre-existing legacy fractional rows intentionally, before exercising
-- the RPC against those rows. Only this newly added write guard is bypassed
-- for fixture setup in the rolled-back test transaction.
alter table public.products disable trigger inv04_guard_stock_numeric;
alter table public.product_variants disable trigger inv04_guard_stock_numeric;

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values
(
  '20000000-0000-4000-8000-000000000281',
  '10000000-0000-4000-8000-000000000281',
  'حذاء بمخزون خيارات','piece',5,500,100,500
),
(
  '20000000-0000-4000-8000-000000000282',
  '10000000-0000-4000-8000-000000000281',
  'حذاء غير متطابق الكمية','piece',6,500,100,500
),
(
  '20000000-0000-4000-8000-000000000283',
  '10000000-0000-4000-8000-000000000281',
  'حذاء غير متطابق القيمة','piece',5,600,100,500
),
(
  '20000000-0000-4000-8000-000000000284',
  '10000000-0000-4000-8000-000000000281',
  'حذاء بمخزون قديم','piece',3,300,100,500
),
(
  '20000000-0000-4000-8000-000000000285',
  '10000000-0000-4000-8000-000000000281',
  'حذاء بكمية كسرية','piece',5.5,550,100,500
),
(
  '20000000-0000-4000-8000-000000000286',
  '10000000-0000-4000-8000-000000000281',
  'حذاء رصيد الأب صفر','piece',0,0,100,500
);

insert into public.product_variants(
  id,store_id,product_id,size,quantity,stock_value,unit_cost,
  retail_price,wholesale_price,reorder_level,archived
) values
(
  '21000000-0000-4000-8000-000000000281',
  '10000000-0000-4000-8000-000000000281',
  '20000000-0000-4000-8000-000000000281',
  '42',5,500,100,500,450,0,false
),
(
  '21000000-0000-4000-8000-000000000282',
  '10000000-0000-4000-8000-000000000281',
  '20000000-0000-4000-8000-000000000282',
  '41',5,500,100,500,450,0,false
),
(
  '21000000-0000-4000-8000-000000000283',
  '10000000-0000-4000-8000-000000000281',
  '20000000-0000-4000-8000-000000000283',
  '40',5,500,100,500,450,0,false
),
(
  '21000000-0000-4000-8000-000000000285',
  '10000000-0000-4000-8000-000000000281',
  '20000000-0000-4000-8000-000000000285',
  '45',5.5,550,100,500,450,0,false
),
(
  '21000000-0000-4000-8000-000000000286',
  '10000000-0000-4000-8000-000000000281',
  '20000000-0000-4000-8000-000000000286',
  '46',5,500,100,500,450,0,false
);

alter table public.products enable trigger inv04_guard_stock_numeric;
alter table public.product_variants enable trigger inv04_guard_stock_numeric;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000281',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$ select public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000281',
    '22000000-0000-4000-8000-000000000281',
    '20000000-0000-4000-8000-000000000281',
    'variant-add-after-stock-281',
    'SHOE-43',null,'43','أسود',null,'{}'::jsonb,500,450,2
  ) $$,
  'new variant can be added when parent stock equals active variant totals'
);

-- Assertions inspect protected tables as the migration test owner; JWT claims
-- remain set so the SECURITY DEFINER RPC still exercises store membership.
reset role;

select is(
  (select count(*)::integer from public.product_variants
   where store_id='10000000-0000-4000-8000-000000000281'
     and product_id='20000000-0000-4000-8000-000000000281'
     and not archived),
  2,
  'new variant is added exactly once'
);

select is(
  (select quantity::integer from public.products
   where id='20000000-0000-4000-8000-000000000281'),
  5,
  'parent quantity is unchanged'
);

select is(
  (select stock_value::integer from public.products
   where id='20000000-0000-4000-8000-000000000281'),
  500,
  'parent stock value is unchanged'
);

select is(
  (select quantity::integer from public.product_variants
   where id=(select remote_entity_id from public.sync_entity_mappings
     where store_id='10000000-0000-4000-8000-000000000281'
       and entity_type='productVariant'
       and local_entity_id='22000000-0000-4000-8000-000000000281')),
  0,
  'new variant starts with zero stock'
);

select is(
  public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000281',
    '22000000-0000-4000-8000-000000000281',
    '20000000-0000-4000-8000-000000000281',
    'variant-add-after-stock-281',
    'SHOE-43',null,'43','أسود',null,'{}'::jsonb,500,450,2
  )->>'remoteId',
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000281'
     and entity_type='productVariant'
     and local_entity_id='22000000-0000-4000-8000-000000000281'),
  'same event retry replays the original variant mapping'
);

select throws_ok(
  $$ select public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000281',
    '22000000-0000-4000-8000-000000000282',
    '20000000-0000-4000-8000-000000000282',
    'variant-add-quantity-mismatch-281',
    'SHOE-44',null,'44',null,null,'{}'::jsonb,500,450,2
  ) $$,
  '23514',
  'variant_parent_stock_does_not_match_active_variant_aggregate',
  'mismatched parent quantity is rejected'
);

select throws_ok(
  $$ select public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000281',
    '22000000-0000-4000-8000-000000000283',
    '20000000-0000-4000-8000-000000000283',
    'variant-add-value-mismatch-281',
    'SHOE-45',null,'45',null,null,'{}'::jsonb,500,450,2
  ) $$,
  '23514',
  'variant_parent_stock_does_not_match_active_variant_aggregate',
  'mismatched parent stock value is rejected'
);

select throws_ok(
  $$ select public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000281',
    '22000000-0000-4000-8000-000000000284',
    '20000000-0000-4000-8000-000000000284',
    'variant-add-legacy-stock-281',
    'SHOE-46',null,'46',null,null,'{}'::jsonb,500,450,2
  ) $$,
  '23514',
  'variant_parent_stock_does_not_match_active_variant_aggregate',
  'legacy unallocated parent stock remains blocked'
);


select throws_ok(
  $$ select public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000281',
    '22000000-0000-4000-8000-000000000285',
    '20000000-0000-4000-8000-000000000285',
    'variant-add-fractional-piece-281',
    'SHOE-47',null,'47',null,null,'{}'::jsonb,500,450,2
  ) $$,
  '23514',
  'variant_parent_stock_does_not_match_active_variant_aggregate',
  'fractional piece quantities are rejected even when parent and variant totals match'
);


select throws_ok(
  $$ select public.apply_product_variant_sync_event(
    '10000000-0000-4000-8000-000000000281',
    '22000000-0000-4000-8000-000000000286',
    '20000000-0000-4000-8000-000000000286',
    'variant-add-zero-parent-mismatch-281',
    'SHOE-48',null,'48',null,null,'{}'::jsonb,500,450,2
  ) $$,
  '23514',
  'variant_parent_stock_does_not_match_active_variant_aggregate',
  'variant stock is not allowed to hide behind a zero parent aggregate'
);

select * from finish();
rollback;
