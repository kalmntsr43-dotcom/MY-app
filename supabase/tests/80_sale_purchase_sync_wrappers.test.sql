begin;

select plan(28);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000081',
  'authenticated','authenticated','sale-purchase-sync-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity,prevent_negative_stock)
values (
  '10000000-0000-4000-8000-000000000081',
  '00000000-0000-4000-8000-000000000081',
  'متجر اختبار مزامنة الفواتير','mixed',true
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values (
  '20000000-0000-4000-8000-000000000081',
  '10000000-0000-4000-8000-000000000081',
  'منتج مزامنة الفواتير','piece',10,1000,100,150
);

insert into public.customers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000081',
  '10000000-0000-4000-8000-000000000081',
  'عميل مزامنة',0
);

insert into public.suppliers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000082',
  '10000000-0000-4000-8000-000000000081',
  'مورد مزامنة',0
);

-- Product, customer, supplier, and deliberate conflict fixtures are seeded
-- before switching to the authenticated role.
insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values
(
  '10000000-0000-4000-8000-000000000081',
  'product',
  '21000000-0000-4000-8000-000000000081',
  '20000000-0000-4000-8000-000000000081',
  'product-map-sale-purchase-081',
  '00000000-0000-4000-8000-000000000081'
),
(
  '10000000-0000-4000-8000-000000000081',
  'customer',
  '41000000-0000-4000-8000-000000000081',
  '40000000-0000-4000-8000-000000000081',
  'customer-map-sale-081',
  '00000000-0000-4000-8000-000000000081'
),
(
  '10000000-0000-4000-8000-000000000081',
  'supplier',
  '41000000-0000-4000-8000-000000000082',
  '40000000-0000-4000-8000-000000000082',
  'supplier-map-purchase-081',
  '00000000-0000-4000-8000-000000000081'
),
(
  '10000000-0000-4000-8000-000000000081',
  'sale',
  '22000000-0000-4000-8000-000000000082',
  '24000000-0000-4000-8000-000000000082',
  'conflicting-sale-map-081',
  '00000000-0000-4000-8000-000000000081'
),
(
  '10000000-0000-4000-8000-000000000081',
  'purchase',
  '22000000-0000-4000-8000-000000000083',
  '24000000-0000-4000-8000-000000000083',
  'conflicting-purchase-map-081',
  '00000000-0000-4000-8000-000000000081'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000081',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.open_cash_account(
      '10000000-0000-4000-8000-000000000081',
      date '2026-12-08',
      1000,
      'invoice-sync-opening-081'
    )
  $$,
  'open cash account before sale and purchase sync'
);

select lives_ok(
  $$
    select public.apply_sale_sync_event(
      '10000000-0000-4000-8000-000000000081',
      '22000000-0000-4000-8000-000000000081',
      '23000000-0000-4000-8000-000000000081',
      date '2026-12-08',
      300,0,300,200,100,
      'sale-sync-081',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000081',
        'product_id','20000000-0000-4000-8000-000000000081',
        'quantity',3,'entered_quantity',3,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',100,'line_total',300
      )),
      '40000000-0000-4000-8000-000000000081'
    )
  $$,
  'sale sync creates the sale, stable line, and customer debt mappings'
);

select is(
  (select count(*)::integer from public.sales
   where store_id='10000000-0000-4000-8000-000000000081'),
  1,
  'sale sync creates exactly one remote sale'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000081'),
  7::numeric,
  'sale sync uses the mapped remote product and deducts stock'
);

select is(
  (select balance from public.customers
   where id='40000000-0000-4000-8000-000000000081'),
  100::bigint,
  'sale sync creates the expected customer credit balance'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000081'),
  1200::bigint,
  'sale sync posts the cash-paid portion once'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000081'
     and (
       (entity_type='sale' and local_entity_id='22000000-0000-4000-8000-000000000081')
       or (entity_type='saleLine' and local_entity_id='30000000-0000-4000-8000-000000000081')
       or (entity_type='debt' and local_entity_id='23000000-0000-4000-8000-000000000081')
     )),
  3,
  'sale, sale line, and debt receive stable local-to-remote mappings'
);

select is(
  (
    public.apply_sale_sync_event(
      '10000000-0000-4000-8000-000000000081',
      '22000000-0000-4000-8000-000000000081',
      '23000000-0000-4000-8000-000000000081',
      date '2026-12-08',
      300,0,300,200,100,
      'sale-sync-081',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000081',
        'product_id','20000000-0000-4000-8000-000000000081',
        'quantity',3,'entered_quantity',3,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',100,'line_total',300
      )),
      '40000000-0000-4000-8000-000000000081'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000081'
     and entity_type='sale'
     and local_entity_id='22000000-0000-4000-8000-000000000081'),
  'sale sync replay returns the original remote sale identity'
);

select throws_ok(
  $$
    select public.apply_sale_sync_event(
      '10000000-0000-4000-8000-000000000081',
      '22000000-0000-4000-8000-000000000084',
      null,
      date '2026-12-08',
      100,0,100,0,100,
      'sale-debt-identity-invalid',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000084',
        'product_id','20000000-0000-4000-8000-000000000081',
        'quantity',1,'entered_quantity',1,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',100,'line_total',100
      )),
      null
    )
  $$,
  'P0001',
  'sale_debt_identity_mismatch',
  'sale sync rejects a missing local debt identity for a credit sale'
);

select throws_ok(
  $$
    select public.apply_sale_sync_event(
      '10000000-0000-4000-8000-000000000081',
      '22000000-0000-4000-8000-000000000082',
      null,
      date '2026-12-08',
      100,0,100,100,0,
      'sale-map-conflict-081',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000085',
        'product_id','20000000-0000-4000-8000-000000000081',
        'quantity',1,'entered_quantity',1,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',100,'line_total',100
      )),
      null
    )
  $$,
  'P0001',
  'sale_identity_mapping_conflict',
  'sale sync rejects a conflicting local sale mapping'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000081'),
  7::numeric,
  'sale mapping conflict rolls back stock mutation'
);

select is(
  (select count(*)::integer from public.sales
   where store_id='10000000-0000-4000-8000-000000000081'),
  1,
  'sale mapping conflict leaves no extra remote sale'
);

select lives_ok(
  $$
    select public.apply_purchase_sync_event(
      '10000000-0000-4000-8000-000000000081',
      '22000000-0000-4000-8000-000000000091',
      '23000000-0000-4000-8000-000000000091',
      date '2026-12-08',
      500,300,200,
      'purchase-sync-081',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000091',
        'product_id','20000000-0000-4000-8000-000000000081',
        'quantity',5,'entered_quantity',5,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_cost',100,'line_total',500
      )),
      '40000000-0000-4000-8000-000000000082'
    )
  $$,
  'purchase sync creates the purchase, stable line, and supplier debt mappings'
);

select is(
  (select count(*)::integer from public.purchases
   where store_id='10000000-0000-4000-8000-000000000081'),
  1,
  'purchase sync creates exactly one remote purchase'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000081'),
  12::numeric,
  'purchase sync uses the mapped remote product and adds stock'
);

set local role postgres;
select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000081'),
  1200::bigint,
  'purchase sync adds the acquisition cost to stock value'
);
set local role authenticated;

select is(
  (select balance from public.suppliers
   where id='40000000-0000-4000-8000-000000000082'),
  200::bigint,
  'purchase sync creates the expected supplier credit balance'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000081'),
  900::bigint,
  'purchase sync posts the cash-paid portion once'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000081'
     and (
       (entity_type='purchase' and local_entity_id='22000000-0000-4000-8000-000000000091')
       or (entity_type='purchaseLine' and local_entity_id='30000000-0000-4000-8000-000000000091')
       or (entity_type='debt' and local_entity_id='23000000-0000-4000-8000-000000000091')
     )),
  3,
  'purchase, purchase line, and debt receive stable local-to-remote mappings'
);

select is(
  (
    public.apply_purchase_sync_event(
      '10000000-0000-4000-8000-000000000081',
      '22000000-0000-4000-8000-000000000091',
      '23000000-0000-4000-8000-000000000091',
      date '2026-12-08',
      500,300,200,
      'purchase-sync-081',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000091',
        'product_id','20000000-0000-4000-8000-000000000081',
        'quantity',5,'entered_quantity',5,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_cost',100,'line_total',500
      )),
      '40000000-0000-4000-8000-000000000082'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000081'
     and entity_type='purchase'
     and local_entity_id='22000000-0000-4000-8000-000000000091'),
  'purchase sync replay returns the original remote purchase identity'
);

select throws_ok(
  $$
    select public.apply_purchase_sync_event(
      '10000000-0000-4000-8000-000000000081',
      '22000000-0000-4000-8000-000000000092',
      null,
      date '2026-12-08',
      100,0,100,
      'purchase-debt-identity-invalid',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000092',
        'product_id','20000000-0000-4000-8000-000000000081',
        'quantity',1,'entered_quantity',1,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_cost',100,'line_total',100
      )),
      '40000000-0000-4000-8000-000000000082'
    )
  $$,
  'P0001',
  'purchase_debt_identity_mismatch',
  'purchase sync rejects a missing local debt identity for a credit purchase'
);

select throws_ok(
  $$
    select public.apply_purchase_sync_event(
      '10000000-0000-4000-8000-000000000081',
      '22000000-0000-4000-8000-000000000083',
      null,
      date '2026-12-08',
      100,100,0,
      'purchase-map-conflict-081',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000093',
        'product_id','20000000-0000-4000-8000-000000000081',
        'quantity',1,'entered_quantity',1,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_cost',100,'line_total',100
      )),
      '40000000-0000-4000-8000-000000000082'
    )
  $$,
  'P0001',
  'purchase_identity_mapping_conflict',
  'purchase sync rejects a conflicting local purchase mapping'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000081'),
  12::numeric,
  'purchase mapping conflict rolls back stock mutation'
);

select is(
  (select count(*)::integer from public.purchases
   where store_id='10000000-0000-4000-8000-000000000081'),
  1,
  'purchase mapping conflict leaves no extra remote purchase'
);

select is(
  (select count(*)::integer from public.stock_movements
   where store_id='10000000-0000-4000-8000-000000000081'),
  2,
  'only the successful sale and purchase create stock movements'
);

select is(
  (select count(*)::integer from public.cash_movements
   where store_id='10000000-0000-4000-8000-000000000081'),
  3,
  'opening cash, sale, and purchase create three cash movements'
);

select is(
  (select count(*)::integer from public.audit_logs
   where store_id='10000000-0000-4000-8000-000000000081'),
  3,
  'opening cash, sale, and purchase create three audit events'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000081'),
  11,
  'catalog, contacts, invoices, lines, debts, and conflict fixtures retain their mappings'
);

select * from finish();
rollback;
