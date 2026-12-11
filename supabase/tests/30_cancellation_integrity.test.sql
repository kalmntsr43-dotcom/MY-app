begin;

select plan(30);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000021',
  'authenticated','authenticated','cancel-sale-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000022',
  'authenticated','authenticated','cancel-sale-cashier@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000031',
  'authenticated','authenticated','cancel-purchase-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
(
  '10000000-0000-4000-8000-000000000021',
  '00000000-0000-4000-8000-000000000021',
  'متجر اختبار إلغاء البيع','mixed'
),
(
  '10000000-0000-4000-8000-000000000031',
  '00000000-0000-4000-8000-000000000031',
  'متجر اختبار إلغاء الشراء','mixed'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000021',
  '00000000-0000-4000-8000-000000000022',
  'cashier','active'
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values
(
  '20000000-0000-4000-8000-000000000021',
  '10000000-0000-4000-8000-000000000021',
  'منتج إلغاء البيع','piece',10,1000,100,150
),
(
  '20000000-0000-4000-8000-000000000031',
  '10000000-0000-4000-8000-000000000031',
  'منتج إلغاء الشراء','piece',0,0,0,150
);

insert into public.customers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000021',
  '10000000-0000-4000-8000-000000000021',
  'عميل اختبار الإلغاء',0
);

insert into public.suppliers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000031',
  '10000000-0000-4000-8000-000000000031',
  'مورد اختبار الإلغاء',0
);

-- Fund the cash account before purchasing, as required by the local domain contract.
insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
values ('10000000-0000-4000-8000-000000000031',300,300,date '2026-12-08');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000021',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.post_sale(
      '10000000-0000-4000-8000-000000000021',
      date '2026-12-08',
      300,0,300,200,100,
      'sale-before-cancel-001',
      jsonb_build_array(
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000021',
          'product_id','20000000-0000-4000-8000-000000000021',
          'quantity',3,'entered_quantity',3,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_price',100,'line_total',300
        )
      ),
      '40000000-0000-4000-8000-000000000021'
    )
  $$,
  'create a mixed cash and credit sale for cancellation'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000022',true);

select throws_ok(
  $$
    select public.cancel_sale(
      '10000000-0000-4000-8000-000000000021',
      (select id from public.sales
       where store_id='10000000-0000-4000-8000-000000000021'
         and idempotency_key='sale-before-cancel-001'),
      date '2026-12-08','اختبار صلاحية الكاشير','sale-cancel-cashier-001'
    )
  $$,
  'P0001',
  'sale_cancel_role_not_allowed',
  'cashier cannot cancel a sale'
);

select is(
  (select status from public.sales
   where store_id='10000000-0000-4000-8000-000000000021'
     and idempotency_key='sale-before-cancel-001'),
  'confirmed',
  'rejected cashier cancellation leaves the sale confirmed'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000021',true);

select lives_ok(
  $$
    select public.cancel_sale(
      '10000000-0000-4000-8000-000000000021',
      (select id from public.sales
       where store_id='10000000-0000-4000-8000-000000000021'
         and idempotency_key='sale-before-cancel-001'),
      date '2026-12-08','إلغاء اختبار البيع','sale-cancel-owner-001'
    )
  $$,
  'owner cancels the sale atomically'
);

select is(
  (select status from public.sales
   where store_id='10000000-0000-4000-8000-000000000021'
     and idempotency_key='sale-before-cancel-001'),
  'cancelled',
  'sale status changes to cancelled'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000021'),
  10::numeric,
  'sale cancellation restores product quantity'
);

reset role;

select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000021'),
  1000::bigint,
  'sale cancellation restores the recorded cost value'
);

set local role authenticated;

select is(
  (select balance from public.customers
   where id='40000000-0000-4000-8000-000000000021'),
  0::bigint,
  'sale cancellation reverses the customer balance'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000021'
     and party_type='customer'),
  0::bigint,
  'sale cancellation closes the unpaid sale debt'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000021'),
  0::bigint,
  'sale cancellation refunds the cash portion'
);

select is(
  public.cancel_sale(
    '10000000-0000-4000-8000-000000000021',
    (select id from public.sales
     where store_id='10000000-0000-4000-8000-000000000021'
       and idempotency_key='sale-before-cancel-001'),
    date '2026-12-08','إلغاء اختبار البيع','sale-cancel-owner-001'
  ),
  (select id from public.sales
   where store_id='10000000-0000-4000-8000-000000000021'
     and idempotency_key='sale-before-cancel-001'),
  'replaying sale cancellation returns the original result'
);

select is(
  (select count(*)::integer from public.sales
   where store_id='10000000-0000-4000-8000-000000000021'),
  1,
  'sale cancellation replay does not duplicate the sale'
);

select is(
  (select count(*)::integer from public.stock_movements
   where store_id='10000000-0000-4000-8000-000000000021'),
  2,
  'sale and cancellation each record one stock movement'
);

select is(
  (select count(*)::integer from public.cash_movements
   where store_id='10000000-0000-4000-8000-000000000021'),
  2,
  'sale and cancellation each record one cash movement'
);

select is(
  (select count(*)::integer from public.audit_logs
   where store_id='10000000-0000-4000-8000-000000000021'),
  2,
  'sale and cancellation each record one audit event'
);

select throws_ok(
  $$
    select public.cancel_sale(
      '10000000-0000-4000-8000-000000000021',
      (select id from public.sales
       where store_id='10000000-0000-4000-8000-000000000021'
         and idempotency_key='sale-before-cancel-001'),
      date '2026-12-08','سبب مختلف','sale-cancel-owner-001'
    )
  $$,
  'P0001',
  'idempotency_key_reused_with_different_payload',
  'sale cancellation rejects a changed payload under the same key'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000031',true);

select lives_ok(
  $$
    select public.post_purchase(
      '10000000-0000-4000-8000-000000000031',
      date '2026-12-08',
      500,300,200,
      'purchase-before-cancel-001',
      jsonb_build_array(
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000031',
          'product_id','20000000-0000-4000-8000-000000000031',
          'quantity',5,'entered_quantity',5,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_cost',100,'line_total',500
        )
      ),
      '40000000-0000-4000-8000-000000000031'
    )
  $$,
  'create a mixed cash and credit purchase for cancellation'
);

select lives_ok(
  $$
    select public.cancel_purchase(
      '10000000-0000-4000-8000-000000000031',
      (select id from public.purchases
       where store_id='10000000-0000-4000-8000-000000000031'
         and idempotency_key='purchase-before-cancel-001'),
      date '2026-12-08','إلغاء اختبار الشراء','purchase-cancel-owner-001'
    )
  $$,
  'owner cancels the purchase atomically'
);

select is(
  (select status from public.purchases
   where store_id='10000000-0000-4000-8000-000000000031'
     and idempotency_key='purchase-before-cancel-001'),
  'cancelled',
  'purchase status changes to cancelled'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000031'),
  0::numeric,
  'purchase cancellation removes the received quantity'
);

reset role;

select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000031'),
  0::bigint,
  'purchase cancellation removes the received stock value'
);

set local role authenticated;

select is(
  (select balance from public.suppliers
   where id='40000000-0000-4000-8000-000000000031'),
  0::bigint,
  'purchase cancellation reverses the supplier balance'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000031'
     and party_type='supplier'),
  0::bigint,
  'purchase cancellation closes the unpaid supplier debt'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000031'),
  300::bigint,
  'purchase cancellation refunds the cash portion'
);

select is(
  public.cancel_purchase(
    '10000000-0000-4000-8000-000000000031',
    (select id from public.purchases
     where store_id='10000000-0000-4000-8000-000000000031'
       and idempotency_key='purchase-before-cancel-001'),
    date '2026-12-08','إلغاء اختبار الشراء','purchase-cancel-owner-001'
  ),
  (select id from public.purchases
   where store_id='10000000-0000-4000-8000-000000000031'
     and idempotency_key='purchase-before-cancel-001'),
  'replaying purchase cancellation returns the original result'
);

select is(
  (select count(*)::integer from public.purchases
   where store_id='10000000-0000-4000-8000-000000000031'),
  1,
  'purchase cancellation replay does not duplicate the purchase'
);

select is(
  (select count(*)::integer from public.stock_movements
   where store_id='10000000-0000-4000-8000-000000000031'),
  2,
  'purchase and cancellation each record one stock movement'
);

select is(
  (select count(*)::integer from public.cash_movements
   where store_id='10000000-0000-4000-8000-000000000031'),
  2,
  'purchase and cancellation each record one cash movement'
);

select is(
  (select count(*)::integer from public.audit_logs
   where store_id='10000000-0000-4000-8000-000000000031'),
  2,
  'purchase and cancellation each record one audit event'
);

select throws_ok(
  $$
    select public.cancel_purchase(
      '10000000-0000-4000-8000-000000000031',
      (select id from public.purchases
       where store_id='10000000-0000-4000-8000-000000000031'
         and idempotency_key='purchase-before-cancel-001'),
      date '2026-12-08','سبب مختلف','purchase-cancel-owner-001'
    )
  $$,
  'P0001',
  'idempotency_key_reused_with_different_payload',
  'purchase cancellation rejects a changed payload under the same key'
);

select * from finish();
rollback;
