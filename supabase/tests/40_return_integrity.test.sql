begin;

select plan(34);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000041',
  'authenticated','authenticated','return-sale-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000042',
  'authenticated','authenticated','return-purchase-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
(
  '10000000-0000-4000-8000-000000000041',
  '00000000-0000-4000-8000-000000000041',
  'متجر اختبار مرتجع البيع','mixed'
),
(
  '10000000-0000-4000-8000-000000000042',
  '00000000-0000-4000-8000-000000000042',
  'متجر اختبار مرتجع الشراء','mixed'
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values
(
  '20000000-0000-4000-8000-000000000041',
  '10000000-0000-4000-8000-000000000041',
  'منتج مرتجع البيع','piece',10,1000,100,150
),
(
  '20000000-0000-4000-8000-000000000042',
  '10000000-0000-4000-8000-000000000042',
  'منتج مرتجع الشراء','piece',0,0,0,150
);

insert into public.customers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000041',
  '10000000-0000-4000-8000-000000000041',
  'عميل مرتجع اختبار',0
);

insert into public.suppliers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000042',
  '10000000-0000-4000-8000-000000000042',
  'مورد مرتجع اختبار',0
);

-- Fund the cash account before purchasing, as required by the local domain contract.
insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
values ('10000000-0000-4000-8000-000000000042',300,300,date '2026-12-08');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000041',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.post_sale(
      '10000000-0000-4000-8000-000000000041',
      date '2026-12-08',
      300,0,300,200,100,
      'sale-for-return-001',
      jsonb_build_array(
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000041',
          'product_id','20000000-0000-4000-8000-000000000041',
          'quantity',3,'entered_quantity',3,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_price',100,'line_total',300
        )
      ),
      '40000000-0000-4000-8000-000000000041'
    )
  $$,
  'create a mixed cash and credit sale for return tests'
);

select lives_ok(
  $$
    select public.post_sale_credit_return(
      '10000000-0000-4000-8000-000000000041',
      (select id from public.sales
       where store_id='10000000-0000-4000-8000-000000000041'
         and idempotency_key='sale-for-return-001'),
      date '2026-12-08','credit',
      jsonb_build_array(jsonb_build_object(
        'sale_line_id','30000000-0000-4000-8000-000000000041',
        'quantity',1
      )),
      'sale-credit-return-001','اختبار مرتجع آجل'
    )
  $$,
  'credit sale return applies against the outstanding customer debt first'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000041'
     and party_type='customer'),
  0::bigint,
  'credit return reduces the outstanding customer debt'
);

select is(
  (select balance from public.customers
   where id='40000000-0000-4000-8000-000000000041'),
  0::bigint,
  'credit return reduces the customer account balance'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000041'),
  8::numeric,
  'credit return restores one unit to stock'
);

reset role;

select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000041'),
  800::bigint,
  'credit return restores its recorded cost value'
);

set local role authenticated;

select is(
  public.post_sale_credit_return(
    '10000000-0000-4000-8000-000000000041',
    (select id from public.sales
     where store_id='10000000-0000-4000-8000-000000000041'
       and idempotency_key='sale-for-return-001'),
    date '2026-12-08','credit',
    jsonb_build_array(jsonb_build_object(
      'sale_line_id','30000000-0000-4000-8000-000000000041',
      'quantity',1
    )),
    'sale-credit-return-001','اختبار مرتجع آجل'
  ),
  (select id from public.sale_returns
   where store_id='10000000-0000-4000-8000-000000000041'
     and idempotency_key='sale-credit-return-001'),
  'credit return replay returns the original return'
);

select is(
  (select count(*)::integer from public.sale_returns
   where store_id='10000000-0000-4000-8000-000000000041'
     and refund_mode='credit'),
  1,
  'credit return replay does not duplicate the return'
);

select lives_ok(
  $$
    select public.post_sale_return(
      '10000000-0000-4000-8000-000000000041',
      (select id from public.sales
       where store_id='10000000-0000-4000-8000-000000000041'
         and idempotency_key='sale-for-return-001'),
      date '2026-12-08','cash',
      jsonb_build_array(jsonb_build_object(
        'sale_line_id','30000000-0000-4000-8000-000000000041',
        'quantity',1
      )),
      'sale-cash-return-001','اختبار مرتجع نقدي'
    )
  $$,
  'cash sale return refunds cash after outstanding debt has been cleared'
);

select is(
  (select total_amount from public.sale_returns
   where store_id='10000000-0000-4000-8000-000000000041'
     and idempotency_key='sale-cash-return-001'),
  100::bigint,
  'cash return amount is calculated from the original sale line'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000041'),
  9::numeric,
  'cash return restores the second returned unit to stock'
);

reset role;

select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000041'),
  900::bigint,
  'cash return restores its recorded cost value'
);

set local role authenticated;

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000041'),
  100::bigint,
  'cash return reduces cash after the debt-first allocation'
);

select is(
  public.post_sale_return(
    '10000000-0000-4000-8000-000000000041',
    (select id from public.sales
     where store_id='10000000-0000-4000-8000-000000000041'
       and idempotency_key='sale-for-return-001'),
    date '2026-12-08','cash',
    jsonb_build_array(jsonb_build_object(
      'sale_line_id','30000000-0000-4000-8000-000000000041',
      'quantity',1
    )),
    'sale-cash-return-001','اختبار مرتجع نقدي'
  ),
  (select id from public.sale_returns
   where store_id='10000000-0000-4000-8000-000000000041'
     and idempotency_key='sale-cash-return-001'),
  'cash return replay returns the original return'
);

select is(
  (select count(*)::integer from public.sale_returns
   where store_id='10000000-0000-4000-8000-000000000041'
     and refund_mode='cash'),
  1,
  'cash return replay does not duplicate the return'
);

select is(
  (select count(*)::integer from public.sale_returns
   where store_id='10000000-0000-4000-8000-000000000041'),
  2,
  'cash and credit return rows are both retained'
);

select is(
  (select count(*)::integer from public.cash_movements
   where store_id='10000000-0000-4000-8000-000000000041'),
  2,
  'only the cash return creates a refund cash movement'
);

select is(
  (select count(*)::integer from public.stock_movements
   where store_id='10000000-0000-4000-8000-000000000041'),
  3,
  'sale and both returns create their own stock movements'
);

select is(
  (select count(*)::integer from public.audit_logs
   where store_id='10000000-0000-4000-8000-000000000041'),
  3,
  'sale and both returns create audit events'
);

select throws_ok(
  $$
    select public.post_sale_return(
      '10000000-0000-4000-8000-000000000041',
      (select id from public.sales
       where store_id='10000000-0000-4000-8000-000000000041'
         and idempotency_key='sale-for-return-001'),
      date '2026-12-08','cash',
      jsonb_build_array(jsonb_build_object(
        'sale_line_id','30000000-0000-4000-8000-000000000041',
        'quantity',2
      )),
      'sale-over-return-001','اختبار تجاوز الكمية'
    )
  $$,
  'P0001',
  'return_quantity_exceeds_sold_quantity',
  'sale return rejects quantities above the remaining sold quantity'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000042',true);

select lives_ok(
  $$
    select public.post_purchase(
      '10000000-0000-4000-8000-000000000042',
      date '2026-12-08',
      500,300,200,
      'purchase-for-return-001',
      jsonb_build_array(
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000042',
          'product_id','20000000-0000-4000-8000-000000000042',
          'quantity',5,'entered_quantity',5,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_cost',100,'line_total',500
        )
      ),
      '40000000-0000-4000-8000-000000000042'
    )
  $$,
  'create a mixed cash and credit purchase for return tests'
);

select lives_ok(
  $$
    select public.post_purchase_return(
      '10000000-0000-4000-8000-000000000042',
      (select id from public.purchases
       where store_id='10000000-0000-4000-8000-000000000042'
         and idempotency_key='purchase-for-return-001'),
      date '2026-12-08','mixed',
      jsonb_build_array(jsonb_build_object(
        'purchase_line_id','30000000-0000-4000-8000-000000000042',
        'quantity',3
      )),
      'purchase-mixed-return-001','اختبار مرتجع مختلط'
    )
  $$,
  'mixed purchase return applies outstanding supplier debt before cash'
);

select is(
  (select total_amount from public.purchase_returns
   where store_id='10000000-0000-4000-8000-000000000042'
     and idempotency_key='purchase-mixed-return-001'),
  300::bigint,
  'mixed purchase return amount is calculated from original purchase line'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000042'
     and party_type='supplier'),
  0::bigint,
  'mixed purchase return applies the outstanding supplier debt first'
);

select is(
  (select balance from public.suppliers
   where id='40000000-0000-4000-8000-000000000042'),
  0::bigint,
  'mixed purchase return reduces supplier balance by the debt portion'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000042'),
  100::bigint,
  'mixed purchase return refunds only the remainder in cash'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000042'),
  2::numeric,
  'mixed purchase return removes the returned quantity from stock'
);

reset role;

select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000042'),
  200::bigint,
  'mixed purchase return removes the corresponding weighted stock value'
);

set local role authenticated;

select is(
  public.post_purchase_return(
    '10000000-0000-4000-8000-000000000042',
    (select id from public.purchases
     where store_id='10000000-0000-4000-8000-000000000042'
       and idempotency_key='purchase-for-return-001'),
    date '2026-12-08','mixed',
    jsonb_build_array(jsonb_build_object(
      'purchase_line_id','30000000-0000-4000-8000-000000000042',
      'quantity',3
    )),
    'purchase-mixed-return-001','اختبار مرتجع مختلط'
  ),
  (select id from public.purchase_returns
   where store_id='10000000-0000-4000-8000-000000000042'
     and idempotency_key='purchase-mixed-return-001'),
  'purchase return replay returns the original return'
);

select is(
  (select count(*)::integer from public.purchase_returns
   where store_id='10000000-0000-4000-8000-000000000042'),
  1,
  'purchase return replay does not duplicate the return'
);

select is(
  (select count(*)::integer from public.stock_movements
   where store_id='10000000-0000-4000-8000-000000000042'),
  2,
  'purchase and its return create two stock movements'
);

select is(
  (select count(*)::integer from public.cash_movements
   where store_id='10000000-0000-4000-8000-000000000042'),
  2,
  'purchase and its mixed return create two cash movements'
);

select is(
  (select count(*)::integer from public.audit_logs
   where store_id='10000000-0000-4000-8000-000000000042'),
  2,
  'purchase and its return create audit events'
);

select throws_ok(
  $$
    select public.post_purchase_return(
      '10000000-0000-4000-8000-000000000042',
      (select id from public.purchases
       where store_id='10000000-0000-4000-8000-000000000042'
         and idempotency_key='purchase-for-return-001'),
      date '2026-12-08','mixed',
      jsonb_build_array(jsonb_build_object(
        'purchase_line_id','30000000-0000-4000-8000-000000000042',
        'quantity',3
      )),
      'purchase-over-return-001','اختبار تجاوز الكمية'
    )
  $$,
  'P0001',
  'return_quantity_exceeds_purchased_quantity',
  'purchase return rejects quantities above the remaining purchased quantity'
);

select * from finish();
rollback;
