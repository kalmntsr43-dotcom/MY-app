begin;

select plan(11);

-- Deterministic isolated fixtures. These rows exist only in the local test database.
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
(
  '00000000-0000-4000-8000-000000000001',
  'authenticated','authenticated','sale-test-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000002',
  'authenticated','authenticated','sale-test-other@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
(
  '10000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000001',
  'متجر اختبار البيع','mixed'
),
(
  '10000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000002',
  'متجر اختبار آخر','mixed'
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values
(
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  'منتج اختبار','piece',10,1000,100,150
),
(
  '20000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000002',
  'منتج متجر آخر','piece',5,500,100,150
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.post_sale(
      '10000000-0000-4000-8000-000000000001',
      date '2026-12-08',
      320,0,320,320,0,
      'sale-repeat-lines-001',
      jsonb_build_array(
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000001',
          'product_id','20000000-0000-4000-8000-000000000001',
          'quantity',2,'entered_quantity',2,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_price',100,'line_total',200
        ),
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000002',
          'product_id','20000000-0000-4000-8000-000000000001',
          'quantity',1,'entered_quantity',1,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_price',120,'line_total',120
        )
      ),
      null
    )
  $$,
  'sale accepts the same product on multiple invoice lines'
);

select is(
  (select count(*)::integer from public.sale_lines
   where store_id='10000000-0000-4000-8000-000000000001'),
  2,
  'both invoice lines are preserved separately'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000001'),
  7::numeric,
  'stock is reduced by the aggregate quantity exactly once'
);

set local role postgres;
select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000001'),
  700::bigint,
  'stock value is reduced by the combined line cost'
);
set local role authenticated;

select is(
  (select count(*)::integer from public.stock_movements
   where store_id='10000000-0000-4000-8000-000000000001'
     and movement_type='sale'),
  2,
  'each invoice line receives its own stock movement'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000001'),
  320::bigint,
  'cash is posted once for the sale total'
);

select is(
  public.post_sale(
    '10000000-0000-4000-8000-000000000001',
    date '2026-12-08',
    320,0,320,320,0,
    'sale-repeat-lines-001',
    jsonb_build_array(
      jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000001',
        'product_id','20000000-0000-4000-8000-000000000001',
        'quantity',2,'entered_quantity',2,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',100,'line_total',200
      ),
      jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000002',
        'product_id','20000000-0000-4000-8000-000000000001',
        'quantity',1,'entered_quantity',1,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',120,'line_total',120
      )
    ),
    null
  ),
  (select id from public.sales
   where store_id='10000000-0000-4000-8000-000000000001'
     and idempotency_key='sale-repeat-lines-001'),
  'replaying the same idempotency key returns the original sale'
);

select is(
  (select count(*)::integer from public.sales
   where store_id='10000000-0000-4000-8000-000000000001'),
  1,
  'idempotent replay does not create a second sale'
);

select throws_ok(
  $$
    select public.post_sale(
      '10000000-0000-4000-8000-000000000001',
      date '2026-12-08',
      202,0,202,202,0,
      'sale-repeat-lines-001',
      jsonb_build_array(
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000001',
          'product_id','20000000-0000-4000-8000-000000000001',
          'quantity',2,'entered_quantity',2,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_price',101,'line_total',202
        )
      ),
      null
    )
  $$,
  'P0001',
  'idempotency_key_reused_with_different_payload',
  'reusing a key with a different payload is rejected'
);

select is(
  (select count(*)::integer from public.products
   where store_id='10000000-0000-4000-8000-000000000002'),
  0,
  'row-level security hides another store catalog from this user'
);

select throws_ok(
  $$
    select public.post_sale(
      '10000000-0000-4000-8000-000000000001',
      date '2026-12-08',
      100,0,100,100,0,
      'sale-cross-tenant-001',
      jsonb_build_array(
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000003',
          'product_id','20000000-0000-4000-8000-000000000002',
          'quantity',1,'entered_quantity',1,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_price',100,'line_total',100
        )
      ),
      null
    )
  $$,
  'P0001',
  'product_not_found_in_store',
  'sale RPC rejects a product owned by another store'
);

select * from finish();
rollback;
