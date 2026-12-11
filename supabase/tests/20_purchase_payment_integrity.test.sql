begin;

select plan(18);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values (
  '00000000-0000-4000-8000-000000000011',
  'authenticated','authenticated','purchase-test-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000011',
  'متجر اختبار المشتريات','mixed'
);

insert into public.products(
  id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price
) values (
  '20000000-0000-4000-8000-000000000011',
  '10000000-0000-4000-8000-000000000011',
  'منتج مشتريات','piece',0,0,0,150
);

insert into public.suppliers(id,store_id,name,balance)
values (
  '40000000-0000-4000-8000-000000000011',
  '10000000-0000-4000-8000-000000000011',
  'مورد اختبار',0
);

-- Fund the cash account before purchasing, as required by the local domain contract.
insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
values ('10000000-0000-4000-8000-000000000011',400,400,date '2026-12-08');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.post_purchase(
      '10000000-0000-4000-8000-000000000011',
      date '2026-12-08',
      500,300,200,
      'purchase-repeat-lines-001',
      jsonb_build_array(
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000011',
          'product_id','20000000-0000-4000-8000-000000000011',
          'quantity',2,'entered_quantity',2,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_cost',100,'line_total',200
        ),
        jsonb_build_object(
          'line_id','30000000-0000-4000-8000-000000000012',
          'product_id','20000000-0000-4000-8000-000000000011',
          'quantity',3,'entered_quantity',3,'entered_unit','piece',
          'conversion_factor_snapshot',null,'unit_cost',100,'line_total',300
        )
      ),
      '40000000-0000-4000-8000-000000000011'
    )
  $$,
  'purchase accepts repeated product lines and mixed cash/credit settlement'
);

select is(
  (select count(*)::integer from public.purchase_lines
   where store_id='10000000-0000-4000-8000-000000000011'),
  2,
  'purchase preserves both repeated product lines'
);

select is(
  (select quantity from public.products
   where id='20000000-0000-4000-8000-000000000011'),
  5::numeric,
  'purchase adds the aggregate quantity once'
);

reset role;

select is(
  (select stock_value from public.products
   where id='20000000-0000-4000-8000-000000000011'),
  500::bigint,
  'purchase adds the full acquisition value to stock'
);

set local role authenticated;

select is(
  (select balance from public.suppliers
   where id='40000000-0000-4000-8000-000000000011'),
  200::bigint,
  'supplier balance reflects only the unpaid purchase amount'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000011'),
  100::bigint,
  'cash account reflects the cash portion of the purchase'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000011'
     and party_type='supplier'),
  200::bigint,
  'supplier debt is created for the credit portion'
);

select is(
  public.post_purchase(
    '10000000-0000-4000-8000-000000000011',
    date '2026-12-08',
    500,300,200,
    'purchase-repeat-lines-001',
    jsonb_build_array(
      jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000011',
        'product_id','20000000-0000-4000-8000-000000000011',
        'quantity',2,'entered_quantity',2,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_cost',100,'line_total',200
      ),
      jsonb_build_object(
        'line_id','30000000-0000-4000-8000-000000000012',
        'product_id','20000000-0000-4000-8000-000000000011',
        'quantity',3,'entered_quantity',3,'entered_unit','piece',
        'conversion_factor_snapshot',null,'unit_cost',100,'line_total',300
      )
    ),
    '40000000-0000-4000-8000-000000000011'
  ),
  (select id from public.purchases
   where store_id='10000000-0000-4000-8000-000000000011'
     and idempotency_key='purchase-repeat-lines-001'),
  'purchase replay returns the original purchase'
);

select is(
  (select count(*)::integer from public.purchases
   where store_id='10000000-0000-4000-8000-000000000011'),
  1,
  'purchase replay does not duplicate the purchase'
);

select is(
  (select count(*)::integer
   from jsonb_to_recordset(
     jsonb_build_array(jsonb_build_object(
       'allocation_id','50000000-0000-4000-8000-000000000011',
        'allocation_order',1,
        'debt_id',
       (select id::text from public.debts
        where store_id='10000000-0000-4000-8000-000000000011'
          and party_type='supplier'),
       'amount',100
     ))
   ) as x(allocation_id uuid,allocation_order integer,debt_id uuid,amount bigint)
   where x.debt_id is not null and x.amount > 0),
  1,
  'payment allocation JSON contains one valid debt and positive amount'
);

select is(
  (select coalesce(sum(x.amount),0)::bigint
   from jsonb_to_recordset(
     jsonb_build_array(jsonb_build_object(
       'allocation_id','50000000-0000-4000-8000-000000000011',
        'allocation_order',1,
        'debt_id',
       (select id::text from public.debts
        where store_id='10000000-0000-4000-8000-000000000011'
          and party_type='supplier'),
       'amount',100
     ))
   ) as x(allocation_id uuid,allocation_order integer,debt_id uuid,amount bigint)
   where x.debt_id is not null and x.amount > 0),
  100::bigint,
  'payment allocation JSON amount matches the requested partial payment'
);

select lives_ok(
  $$
    select public.post_payment(
      p_store_id => '10000000-0000-4000-8000-000000000011',
      p_date_key => date '2026-12-08',
      p_party_type => 'supplier',
      p_party_id => '40000000-0000-4000-8000-000000000011',
      p_amount => 100,
      p_idempotency_key => 'supplier-payment-001',
      p_allocations => jsonb_build_array(
        jsonb_build_object(
          'allocation_id','50000000-0000-4000-8000-000000000011',
        'allocation_order',1,
        'debt_id',
          (select id::text from public.debts
           where store_id='10000000-0000-4000-8000-000000000011'
             and party_type='supplier'),
          'amount',100
        )
      ),
      p_channel => 'cash',
      p_note => 'اختبار سداد جزئي'
    )
  $$,
  'supplier payment applies a partial allocation'
);

select is(
  (select remaining_amount from public.debts
   where store_id='10000000-0000-4000-8000-000000000011'
     and party_type='supplier'),
  100::bigint,
  'partial payment reduces the supplier debt by the allocated amount'
);

select is(
  (select balance from public.suppliers
   where id='40000000-0000-4000-8000-000000000011'),
  100::bigint,
  'supplier balance decreases by the payment amount'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000011'),
  0::bigint,
  'supplier payment reduces cash by the paid amount'
);

select is(
  public.post_payment(
      p_store_id => '10000000-0000-4000-8000-000000000011',
      p_date_key => date '2026-12-08',
      p_party_type => 'supplier',
      p_party_id => '40000000-0000-4000-8000-000000000011',
      p_amount => 100,
      p_idempotency_key => 'supplier-payment-001',
      p_allocations => jsonb_build_array(
      jsonb_build_object(
        'allocation_id','50000000-0000-4000-8000-000000000011',
        'allocation_order',1,
        'debt_id',
        (select id::text from public.debts
         where store_id='10000000-0000-4000-8000-000000000011'
           and party_type='supplier'),
        'amount',100
      )
    ),
    p_channel => 'cash',
    p_note => 'اختبار سداد جزئي'
  ),
  (select id from public.payments
   where store_id='10000000-0000-4000-8000-000000000011'
     and idempotency_key='supplier-payment-001'),
  'payment replay returns the original payment'
);

select is(
  (select id from public.payment_allocations
   where payment_id=(
     select id from public.payments
     where store_id='10000000-0000-4000-8000-000000000011'
       and idempotency_key='supplier-payment-001'
   )
   and allocation_order=1),
  '50000000-0000-4000-8000-000000000011'::uuid,
  'payment allocation preserves its stable client identity and order'
);

select is(
  (select count(*)::integer from public.payments
   where store_id='10000000-0000-4000-8000-000000000011'),
  1,
  'payment replay does not create a duplicate payment'
);

select * from finish();
rollback;
