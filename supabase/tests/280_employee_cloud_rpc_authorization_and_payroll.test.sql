begin;

select plan(21);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000281',
  'authenticated','authenticated','employee-owner-281@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000282',
  'authenticated','authenticated','employee-cashier-282@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000283',
  'authenticated','authenticated','employee-manager-283@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000281',
  '00000000-0000-4000-8000-000000000281',
  'متجر اختبار الموظفين','mixed'
);

insert into public.cash_accounts(id,store_id,balance,opening_balance,opened_date_key)
values (
  '50000000-0000-4000-8000-000000000281',
  '10000000-0000-4000-8000-000000000281',
  10000,10000,date '2026-12-01'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000281',
  '00000000-0000-4000-8000-000000000282',
  'cashier','active'
),
(
  '10000000-0000-4000-8000-000000000281',
  '00000000-0000-4000-8000-000000000283',
  'manager','active'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000282',true);
select set_config('request.jwt.claim.role','authenticated',true);

select throws_ok(
  $$ select public.employee_cloud_create(
    '10000000-0000-4000-8000-000000000281','موظف غير مصرح',null,null,null,null,'employee-cashier-key'
  ) $$,
  '42501',
  'employee_permission_denied',
  'cashier cannot create or access employee payroll records'
);

select throws_ok(
  $$ select public.employee_cloud_bundle('10000000-0000-4000-8000-000000000281') $$,
  '42501',
  'employee_permission_denied',
  'cashier cannot read employee names, wages, or payroll ledger'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000281',true);

select lives_ok(
  $$ select public.employee_cloud_create(
    '10000000-0000-4000-8000-000000000281','موظف اختبار',null,'بائع',date '2026-12-01',null,'employee-owner-key-1'
  ) $$,
  'owner can create an employee through the authorized RPC'
);

select set_config(
  'test.employee_id',
  public.employee_cloud_create(
    '10000000-0000-4000-8000-000000000281','موظف احتساب',null,'بائع',date '2026-12-01',null,'employee-owner-key-2'
  )::text,
  true
);

select set_config(
  'test.pay_term_id',
  public.employee_cloud_set_pay_term(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    'weekly',10000,'day',5,date '2026-12-01','employee-pay-term-key-281'
  )::text,
  true
);

select is(
  public.employee_cloud_set_pay_term(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    'weekly',10000,'day',5,date '2026-12-01','employee-pay-term-key-281'
  ),
  current_setting('test.pay_term_id')::uuid,
  'replayed pay-term creation returns the original row id'
);

select throws_ok(
  $q$ select public.employee_cloud_set_pay_term(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    'weekly',11000,'day',5,date '2026-12-01','employee-pay-term-key-281'
  ) $q$,
  'P0001',
  'idempotency_payload_mismatch',
  'same pay-term key with a changed amount is rejected'
);

select is(
  (select count(*) from public.employee_pay_terms
   where store_id='10000000-0000-4000-8000-000000000281'
     and idempotency_key='employee-pay-term-key-281'),
  1::bigint,
  'pay-term replay creates exactly one row'
);

select set_config(
  'test.legacy_pay_term_id',
  public.employee_cloud_set_pay_term(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    'weekly',11000,'day',5,date '2026-12-15'
  )::text,
  true
);

select is(
  public.employee_cloud_set_pay_term(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    'weekly',11000,'day',5,date '2026-12-15'
  ),
  current_setting('test.legacy_pay_term_id')::uuid,
  'legacy seven-argument pay-term RPC remains retry-safe'
);

select is(
  (select count(*) from public.employee_pay_terms
   where store_id='10000000-0000-4000-8000-000000000281'
     and idempotency_key like 'legacy-pay-term:%'),
  1::bigint,
  'legacy RPC retry creates exactly one pay-term row'
);

select set_config(
  'test.work_id',
  public.employee_cloud_record_work(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    current_setting('test.pay_term_id')::uuid,
    date '2026-12-10','day',1,'وردية اختبار','employee-work-281'
  )::text,
  true
);

select lives_ok(
  $$ select public.employee_cloud_approve_work(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.work_id')::uuid,
    'employee-accrual-281'
  ) $$,
  'owner approval creates a server-calculated payroll accrual'
);

select is(
  public.employee_cloud_approve_work(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.work_id')::uuid,
    'employee-accrual-281'
  ),
  (select id from public.employee_ledger_entries
   where store_id='10000000-0000-4000-8000-000000000281'
     and work_entry_id=current_setting('test.work_id')::uuid),
  'replayed approval returns the original accrual id'
);

select is(
  (select amount_yer from public.employee_ledger_entries
   where store_id='10000000-0000-4000-8000-000000000281'
     and work_entry_id=current_setting('test.work_id')::uuid),
  2000::bigint,
  'server calculates the wage from the effective pay term and quantity'
);

select is(
  (select count(*) from public.employee_ledger_entries
   where store_id='10000000-0000-4000-8000-000000000281'
     and work_entry_id=current_setting('test.work_id')::uuid),
  1::bigint,
  'replayed approval does not create a duplicate payroll entry'
);

select set_config(
  'test.payment_id',
  public.employee_cloud_post_cash_movement(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    '50000000-0000-4000-8000-000000000281',
    'payment',1000,date '2026-12-10','دفعة اختبار','employee-payment-281'
  )::text,
  true
);

select is(
  (select balance from public.cash_accounts where id='50000000-0000-4000-8000-000000000281'),
  9000::bigint,
  'employee payment debits the cash account atomically'
);

select is(
  public.employee_cloud_post_cash_movement(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    '50000000-0000-4000-8000-000000000281',
    'payment',1000,date '2026-12-10','دفعة اختبار','employee-payment-281'
  ),
  current_setting('test.payment_id')::uuid,
  'retry returns the same payment ledger entry'
);

select is(
  (select count(*) from public.cash_movements where store_id='10000000-0000-4000-8000-000000000281' and idempotency_key='employee-payment-281'),
  1::bigint,
  'retry does not duplicate the cash movement'
);

select lives_ok(
  $$ select public.employee_cloud_reverse_movement(
    '10000000-0000-4000-8000-000000000281',
    current_setting('test.employee_id')::uuid,
    current_setting('test.payment_id')::uuid,
    'عكس دفعة الاختبار'
  ) $$,
  'cash payout reversal records a matching cash inflow and ledger reversal'
);

select is(
  (select balance from public.cash_accounts where id='50000000-0000-4000-8000-000000000281'),
  10000::bigint,
  'reversing a payout restores the cash account balance'
);

select ok(
  not (select prosecdef from pg_proc where oid='public.employee_cloud_role_ok(uuid)'::regprocedure),
  'employee RLS helper runs as invoker, not as a privileged definer'
);

select ok(
  (select array_to_string(proconfig,',') like '%search_path=pg_catalog, public%'
   from pg_proc where oid='public.validate_employee_ledger_reversal()'::regprocedure),
  'employee reversal trigger has a fixed search_path'
);

select is(
  (select count(*) from pg_indexes where schemaname='public' and indexname in (
    'employees_created_by_idx','employee_pay_terms_created_by_idx',
    'employee_work_entries_approved_by_idx','employee_work_entries_created_by_idx',
    'employee_work_entries_store_pay_term_idx','employee_work_entries_store_reversed_by_idx',
    'employee_ledger_entries_created_by_idx','employee_ledger_entries_store_related_entry_idx'
  )),
  8::bigint,
  'employee foreign keys have supporting indexes'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000283',true);
select lives_ok(
  $$ select public.employee_cloud_bundle('10000000-0000-4000-8000-000000000281') $$,
  'manager can read the dedicated employee bundle'
);

select * from finish();
rollback;
