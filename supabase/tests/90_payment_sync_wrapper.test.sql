begin;

select plan(20);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000091',
  'authenticated','authenticated','payment-sync-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity,prevent_negative_stock)
values (
  '10000000-0000-4000-8000-000000000091',
  '00000000-0000-4000-8000-000000000091',
  'متجر اختبار مزامنة التسديدات','mixed',true
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values (
  '20000000-0000-4000-8000-000000000091',
  '10000000-0000-4000-8000-000000000091',
  'منتج تسديدات','piece',10,1000,100,150
);

insert into public.customers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000091',
  '10000000-0000-4000-8000-000000000091',
  'عميل تسديدات',0
);

insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values
(
  '10000000-0000-4000-8000-000000000091',
  'product',
  '21000000-0000-4000-8000-000000000091',
  '20000000-0000-4000-8000-000000000091',
  'product-map-payment-091',
  '00000000-0000-4000-8000-000000000091'
),
(
  '10000000-0000-4000-8000-000000000091',
  'customer',
  '41000000-0000-4000-8000-000000000091',
  '40000000-0000-4000-8000-000000000091',
  'customer-map-payment-091',
  '00000000-0000-4000-8000-000000000091'
),
(
  '10000000-0000-4000-8000-000000000091',
  'payment',
  '22000000-0000-4000-8000-000000000092',
  '24000000-0000-4000-8000-000000000092',
  'conflicting-payment-map-091',
  '00000000-0000-4000-8000-000000000091'
),
(
  '10000000-0000-4000-8000-000000000091',
  'paymentAllocation',
  '50000000-0000-4000-8000-000000000093',
  '54000000-0000-4000-8000-000000000093',
  'conflicting-allocation-map-091',
  '00000000-0000-4000-8000-000000000091'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000091',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.open_cash_account(
      '10000000-0000-4000-8000-000000000091',
      date '2026-12-08',
      1000,
      'payment-sync-opening-091'
    )
  $$,
  'open a cash account before testing payment sync'
);

select lives_ok(
  $$
    select public.apply_sale_sync_event(
      '10000000-0000-4000-8000-000000000091',
      '22000000-0000-4000-8000-000000000091',
      '23000000-0000-4000-8000-000000000091',
      date '2026-12-08',
      300,0,300,200,100,
      'payment-sync-credit-sale-091',
      jsonb_build_array(jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000091',
        'product_id','20000000-0000-4000-8000-000000000091',
        'quantity',3,'entered_quantity',3,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_price',100,'line_total',300
      )),
      '40000000-0000-4000-8000-000000000091'
    )
  $$,
  'create a credit sale whose debt will receive a partial payment'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000091'
     and entity_type='debt'
     and local_entity_id='23000000-0000-4000-8000-000000000091'),
  1,
  'credit sale provides the local-to-remote debt identity'
);

select lives_ok(
  $$
    select public.apply_payment_sync_event(
      '10000000-0000-4000-8000-000000000091',
      '22000000-0000-4000-8000-000000000091',
      'payment-sync-event-091',
      date '2026-12-08',
      'customer',
      '40000000-0000-4000-8000-000000000091',
      40,
      jsonb_build_array(jsonb_build_object(
        'allocation_id','50000000-0000-4000-8000-000000000091',
        'allocation_order',1,
        'debt_id',(
          select remote_entity_id from public.sync_entity_mappings
          where store_id='10000000-0000-4000-8000-000000000091'
            and entity_type='debt'
            and local_entity_id='23000000-0000-4000-8000-000000000091'
        ),
        'amount',40
      )),
      'cash',
      'دفعة جزئية عبر المزامنة'
    )
  $$,
  'payment sync applies a partial payment and stores stable identities'
);

select is(
  (select count(*)::integer from public.payments
   where store_id='10000000-0000-4000-8000-000000000091'),
  1,
  'payment sync creates one remote payment'
);

select is(
  (select count(*)::integer from public.payment_allocations
   where store_id='10000000-0000-4000-8000-000000000091'
     and id='50000000-0000-4000-8000-000000000091'),
  1,
  'payment allocation preserves its client-generated identity'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000091'
     and id=(
       select remote_entity_id from public.sync_entity_mappings
       where store_id='10000000-0000-4000-8000-000000000091'
         and entity_type='debt'
         and local_entity_id='23000000-0000-4000-8000-000000000091'
     )),
  60::bigint,
  'partial payment reduces the remote debt by the allocated amount'
);

select is(
  (select balance from public.customers
   where id='40000000-0000-4000-8000-000000000091'),
  60::bigint,
  'customer balance reflects the remaining credit debt'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000091'),
  1240::bigint,
  'customer payment increases cash exactly once'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000091'
     and (
       (entity_type='payment' and local_entity_id='22000000-0000-4000-8000-000000000091')
       or (entity_type='paymentAllocation' and local_entity_id='50000000-0000-4000-8000-000000000091')
     )),
  2,
  'payment and allocation both receive local-to-remote mappings'
);

select is(
  (
    public.apply_payment_sync_event(
      '10000000-0000-4000-8000-000000000091',
      '22000000-0000-4000-8000-000000000091',
      'payment-sync-event-091',
      date '2026-12-08',
      'customer',
      '40000000-0000-4000-8000-000000000091',
      40,
      jsonb_build_array(jsonb_build_object(
        'allocation_id','50000000-0000-4000-8000-000000000091',
        'allocation_order',1,
        'debt_id',(
          select remote_entity_id from public.sync_entity_mappings
          where store_id='10000000-0000-4000-8000-000000000091'
            and entity_type='debt'
            and local_entity_id='23000000-0000-4000-8000-000000000091'
        ),
        'amount',40
      )),
      'cash',
      'دفعة جزئية عبر المزامنة'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000091'
     and entity_type='payment'
     and local_entity_id='22000000-0000-4000-8000-000000000091'),
  'replaying payment sync returns the original remote payment identity'
);

select is(
  (select count(*)::integer from public.payments
   where store_id='10000000-0000-4000-8000-000000000091'),
  1,
  'payment replay does not duplicate the payment'
);

select throws_ok(
  $$
    select public.apply_payment_sync_event(
      '10000000-0000-4000-8000-000000000091',
      '22000000-0000-4000-8000-000000000091',
      'payment-sync-event-091',
      date '2026-12-08',
      'customer',
      '40000000-0000-4000-8000-000000000091',
      41,
      jsonb_build_array(jsonb_build_object(
        'allocation_id','50000000-0000-4000-8000-000000000091',
        'allocation_order',1,
        'debt_id',(
          select remote_entity_id from public.sync_entity_mappings
          where store_id='10000000-0000-4000-8000-000000000091'
            and entity_type='debt'
            and local_entity_id='23000000-0000-4000-8000-000000000091'
        ),
        'amount',41
      )),
      'cash',
      'حمولة مختلفة'
    )
  $$,
  'P0001',
  'idempotency_key_reused_with_different_payload',
  'payment replay rejects a changed amount under the same event key'
);

select throws_ok(
  $$
    select public.apply_payment_sync_event(
      '10000000-0000-4000-8000-000000000091',
      '22000000-0000-4000-8000-000000000092',
      'payment-map-conflict-event-091',
      date '2026-12-08',
      'customer',
      '40000000-0000-4000-8000-000000000091',
      10,
      jsonb_build_array(jsonb_build_object(
        'allocation_id','50000000-0000-4000-8000-000000000092',
        'allocation_order',1,
        'debt_id',(
          select remote_entity_id from public.sync_entity_mappings
          where store_id='10000000-0000-4000-8000-000000000091'
            and entity_type='debt'
            and local_entity_id='23000000-0000-4000-8000-000000000091'
        ),
        'amount',10
      )),
      'cash',
      'اختبار تعارض هوية السداد'
    )
  $$,
  'P0001',
  'payment_identity_mapping_conflict',
  'conflicting payment identity rejects and rolls back the operation'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000091'
     and id=(
       select remote_entity_id from public.sync_entity_mappings
       where store_id='10000000-0000-4000-8000-000000000091'
         and entity_type='debt'
         and local_entity_id='23000000-0000-4000-8000-000000000091'
     )),
  60::bigint,
  'payment identity conflict leaves debt unchanged'
);

select is(
  (select count(*)::integer from public.payments
   where store_id='10000000-0000-4000-8000-000000000091'),
  1,
  'payment identity conflict leaves no extra payment'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000091'),
  1240::bigint,
  'payment identity conflict leaves cash unchanged'
);

select throws_ok(
  $$
    select public.apply_payment_sync_event(
      '10000000-0000-4000-8000-000000000091',
      '22000000-0000-4000-8000-000000000093',
      'payment-allocation-conflict-event-091',
      date '2026-12-08',
      'customer',
      '40000000-0000-4000-8000-000000000091',
      5,
      jsonb_build_array(jsonb_build_object(
        'allocation_id','50000000-0000-4000-8000-000000000093',
        'allocation_order',1,
        'debt_id',(
          select remote_entity_id from public.sync_entity_mappings
          where store_id='10000000-0000-4000-8000-000000000091'
            and entity_type='debt'
            and local_entity_id='23000000-0000-4000-8000-000000000091'
        ),
        'amount',5
      )),
      'cash',
      'اختبار تعارض هوية توزيع الدين'
    )
  $$,
  'P0001',
  'payment_allocation_identity_mapping_conflict',
  'conflicting allocation identity rejects and rolls back the payment'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000091'
     and id=(
       select remote_entity_id from public.sync_entity_mappings
       where store_id='10000000-0000-4000-8000-000000000091'
         and entity_type='debt'
         and local_entity_id='23000000-0000-4000-8000-000000000091'
     )),
  60::bigint,
  'allocation identity conflict leaves debt unchanged'
);

select is(
  (select count(*)::integer from public.payments
   where store_id='10000000-0000-4000-8000-000000000091'),
  1,
  'allocation identity conflict leaves no extra payment'
);

select * from finish();
rollback;
