begin;

select plan(20);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000111',
  'authenticated','authenticated','return-cancel-sync@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity,prevent_negative_stock)
values (
  '10000000-0000-4000-8000-000000000111',
  '00000000-0000-4000-8000-000000000111',
  'متجر اختبار مزامنة المرتجعات والإلغاء','mixed',true
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values (
  '20000000-0000-4000-8000-000000000111',
  '10000000-0000-4000-8000-000000000111',
  'منتج المرتجعات والإلغاء','piece',10,1000,100,150
);

insert into public.customers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000111',
  '10000000-0000-4000-8000-000000000111',
  'عميل المرتجعات والإلغاء',0
);

insert into public.suppliers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000112',
  '10000000-0000-4000-8000-000000000111',
  'مورد المرتجعات والإلغاء',0
);

insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values
(
  '10000000-0000-4000-8000-000000000111',
  'product',
  '21000000-0000-4000-8000-000000000111',
  '20000000-0000-4000-8000-000000000111',
  'product-map-return-cancel-111',
  '00000000-0000-4000-8000-000000000111'
),
(
  '10000000-0000-4000-8000-000000000111',
  'customer',
  '41000000-0000-4000-8000-000000000111',
  '40000000-0000-4000-8000-000000000111',
  'customer-map-return-cancel-111',
  '00000000-0000-4000-8000-000000000111'
),
(
  '10000000-0000-4000-8000-000000000111',
  'supplier',
  '41000000-0000-4000-8000-000000000112',
  '40000000-0000-4000-8000-000000000112',
  'supplier-map-return-cancel-111',
  '00000000-0000-4000-8000-000000000111'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000111',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.apply_cash_opening_sync_event(
      '10000000-0000-4000-8000-000000000111',
      'return-cancel-cash-opening-111',
      '22000000-0000-4000-8000-000000000111',
      1000,
      date '2026-12-08'
    )
  $$,
  'open and map the cash account before return and cancellation tests'
);

select lives_ok(
  $$
    select public.apply_sale_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000112',
      '23000000-0000-4000-8000-000000000112',
      date '2026-12-08',
      300,0,300,200,100,
      'return-cancel-sale-credit-111',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000112',
        'product_id','20000000-0000-4000-8000-000000000111',
        'quantity',3,'entered_quantity',3,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',100,'line_total',300
      )),
      '40000000-0000-4000-8000-000000000111'
    )
  $$,
  'create a mapped credit sale for return synchronization'
);

select lives_ok(
  $$
    select public.apply_purchase_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000113',
      '23000000-0000-4000-8000-000000000113',
      date '2026-12-08',
      500,300,200,
      'return-cancel-purchase-credit-111',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000113',
        'product_id','20000000-0000-4000-8000-000000000111',
        'quantity',5,'entered_quantity',5,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_cost',100,'line_total',500
      )),
      '40000000-0000-4000-8000-000000000112'
    )
  $$,
  'create a mapped supplier-credit purchase for return synchronization'
);

select lives_ok(
  $$
    select public.apply_sale_return_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '24000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000112',
      '23000000-0000-4000-8000-000000000112',
      date '2026-12-08',
      'credit',
      jsonb_build_array(jsonb_build_object(
        'sale_line_id','30000000-0000-4000-8000-000000000112',
        'quantity',1
      )),
      'sale-credit-return-sync-111',
      'مرتجع آجل'
    )
  $$,
  'sale return sync maps the original sale and debt before applying a credit return'
);

select is(
  (select total_amount from public.sale_returns
   where store_id='10000000-0000-4000-8000-000000000111'
     and idempotency_key='sale-credit-return-sync-111'),
  100::bigint,
  'sale return sync returns the authoritative server total'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000111'
     and id=(select remote_entity_id from public.sync_entity_mappings
       where store_id='10000000-0000-4000-8000-000000000111'
         and entity_type='debt'
         and local_entity_id='23000000-0000-4000-8000-000000000112')),
  0::bigint,
  'credit sale return reduces the mapped customer debt'
);

select lives_ok(
  $$
    select public.apply_purchase_return_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '24000000-0000-4000-8000-000000000112',
      '22000000-0000-4000-8000-000000000113',
      date '2026-12-08',
      'mixed',
      jsonb_build_array(jsonb_build_object(
        'purchase_line_id','30000000-0000-4000-8000-000000000113',
        'quantity',1
      )),
      'purchase-mixed-return-sync-111',
      'مرتجع مشتريات مختلط'
    )
  $$,
  'purchase return sync applies supplier debt before any cash refund'
);

select is(
  (select details->>'settlement_mode' from public.audit_logs
   where store_id='10000000-0000-4000-8000-000000000111'
     and action='purchase.returned'
     and idempotency_key='purchase-mixed-return-sync-111'),
  'mixed',
  'purchase return preserves the mixed settlement mode in audit history'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000111'
     and id=(select remote_entity_id from public.sync_entity_mappings
       where store_id='10000000-0000-4000-8000-000000000111'
         and entity_type='debt'
         and local_entity_id='23000000-0000-4000-8000-000000000113')),
  100::bigint,
  'mixed purchase return reduces supplier debt by the returned value first'
);

select is(
  (
    public.apply_purchase_return_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '24000000-0000-4000-8000-000000000112',
      '22000000-0000-4000-8000-000000000113',
      date '2026-12-08',
      'mixed',
      jsonb_build_array(jsonb_build_object(
        'purchase_line_id','30000000-0000-4000-8000-000000000113',
        'quantity',1
      )),
      'purchase-mixed-return-sync-111',
      'مرتجع مشتريات مختلط'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000111'
     and entity_type='purchaseReturn'
     and local_entity_id='24000000-0000-4000-8000-000000000112'),
  'purchase return replay returns the original remote return identity'
);

select lives_ok(
  $$
    select public.apply_sale_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000114',
      null,
      date '2026-12-08',
      100,0,100,100,0,
      'return-cancel-sale-cash-111',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000114',
        'product_id','20000000-0000-4000-8000-000000000111',
        'quantity',1,'entered_quantity',1,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',100,'line_total',100
      )),
      null
    )
  $$,
  'create a second cash sale for cancellation synchronization'
);

select lives_ok(
  $$
    select public.apply_purchase_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000115',
      null,
      date '2026-12-08',
      100,100,0,
      'return-cancel-purchase-cash-111',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000115',
        'product_id','20000000-0000-4000-8000-000000000111',
        'quantity',1,'entered_quantity',1,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_cost',100,'line_total',100
      )),
      '40000000-0000-4000-8000-000000000112'
    )
  $$,
  'create a second cash purchase for cancellation synchronization'
);

select lives_ok(
  $$
    select public.apply_sale_cancel_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000114',
      date '2026-12-08',
      'إلغاء بيع تجريبي',
      'sale-cancel-sync-111'
    )
  $$,
  'sale cancellation sync resolves the local sale identity and cancels atomically'
);

select is(
  (select status from public.sales
   where id=(select remote_entity_id from public.sync_entity_mappings
     where store_id='10000000-0000-4000-8000-000000000111'
       and entity_type='sale'
       and local_entity_id='22000000-0000-4000-8000-000000000114')),
  'cancelled',
  'sale cancellation sync updates the remote sale status'
);

select is(
  (
    public.apply_sale_cancel_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000114',
      date '2026-12-08',
      'إلغاء بيع تجريبي',
      'sale-cancel-sync-111'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000111'
     and entity_type='sale'
     and local_entity_id='22000000-0000-4000-8000-000000000114'),
  'sale cancellation replay returns the same remote invoice identity'
);

select lives_ok(
  $$
    select public.apply_purchase_cancel_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000115',
      date '2026-12-08',
      'إلغاء شراء تجريبي',
      'purchase-cancel-sync-111'
    )
  $$,
  'purchase cancellation sync resolves the local purchase identity and cancels atomically'
);

select is(
  (select status from public.purchases
   where id=(select remote_entity_id from public.sync_entity_mappings
     where store_id='10000000-0000-4000-8000-000000000111'
       and entity_type='purchase'
       and local_entity_id='22000000-0000-4000-8000-000000000115')),
  'cancelled',
  'purchase cancellation sync updates the remote purchase status'
);

select is(
  (
    public.apply_purchase_cancel_sync_event(
      '10000000-0000-4000-8000-000000000111',
      '22000000-0000-4000-8000-000000000115',
      date '2026-12-08',
      'إلغاء شراء تجريبي',
      'purchase-cancel-sync-111'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000111'
     and entity_type='purchase'
     and local_entity_id='22000000-0000-4000-8000-000000000115'),
  'purchase cancellation replay returns the same remote invoice identity'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000111'),
  12::numeric,
  'sale and purchase returns and cancellations leave stock balanced'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000111'),
  900::bigint,
  'sale and purchase cancellations reverse their cash effects exactly once'
);

select * from finish();
rollback;
