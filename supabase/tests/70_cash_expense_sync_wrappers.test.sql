begin;

select plan(25);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  '00000000-0000-4000-8000-000000000071',
  'authenticated','authenticated','cash-expense-sync-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000071',
  '00000000-0000-4000-8000-000000000071',
  'متجر اختبار مزامنة الصندوق والمصروف','mixed'
);

-- Preseed conflicting local identities before switching to authenticated.
insert into public.sync_entity_mappings(
  store_id,entity_type,local_entity_id,remote_entity_id,source_event_key,created_by
) values
(
  '10000000-0000-4000-8000-000000000071',
  'expense',
  '22000000-0000-4000-8000-000000000072',
  '24000000-0000-4000-8000-000000000072',
  'conflicting-expense-map',
  '00000000-0000-4000-8000-000000000071'
),
(
  '10000000-0000-4000-8000-000000000071',
  'cashMovement',
  '23000000-0000-4000-8000-000000000073',
  '24000000-0000-4000-8000-000000000073',
  'conflicting-cash-map',
  '00000000-0000-4000-8000-000000000071'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000071',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$
    select public.open_cash_account(
      '10000000-0000-4000-8000-000000000071',
      date '2026-12-08',
      1000,
      'cash-open-sync-071'
    )
  $$,
  'open a cash account before testing expense and withdrawal sync'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000071'),
  1000::bigint,
  'cash account starts at the opening balance'
);

select lives_ok(
  $$
    select public.apply_cash_withdrawal_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '23000000-0000-4000-8000-000000000071',
      'cash-withdraw-sync-071',
      date '2026-12-08',
      200,
      'سحب نقدي عبر المزامنة',
      false
    )
  $$,
  'cash withdrawal sync posts an authorized cash outflow'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000071'),
  800::bigint,
  'cash withdrawal sync reduces the account balance'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000071'
     and entity_type='cashMovement'
     and local_entity_id='23000000-0000-4000-8000-000000000071'),
  1,
  'cash withdrawal creates its local-to-remote movement mapping'
);

select is(
  (
    public.apply_cash_withdrawal_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '23000000-0000-4000-8000-000000000071',
      'cash-withdraw-sync-071',
      date '2026-12-08',
      200,
      'سحب نقدي عبر المزامنة',
      false
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000071'
     and entity_type='cashMovement'
     and local_entity_id='23000000-0000-4000-8000-000000000071'),
  'cash withdrawal replay returns the same remote movement'
);

select is(
  (select count(*)::integer from public.cash_movements
   where store_id='10000000-0000-4000-8000-000000000071'
     and movement_type='withdrawal'),
  1,
  'cash withdrawal replay does not duplicate the movement'
);

select throws_ok(
  $$
    select public.apply_cash_withdrawal_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '23000000-0000-4000-8000-000000000071',
      'cash-withdraw-sync-071',
      date '2026-12-08',
      201,
      'سحب نقدي عبر المزامنة',
      false
    )
  $$,
  'P0001',
  'idempotency_key_reused_with_different_payload',
  'cash withdrawal rejects changed payload under the same event key'
);

select throws_ok(
  $$
    select public.apply_cash_withdrawal_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '23000000-0000-4000-8000-000000000074',
      'cash-withdraw-insufficient-071',
      date '2026-12-08',
      900,
      'سحب أكبر من الرصيد',
      false
    )
  $$,
  'P0001',
  'insufficient_cash_balance',
  'cash withdrawal cannot overdraw when negative cash is disabled'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000071'),
  800::bigint,
  'rejected withdrawal leaves cash unchanged'
);

select lives_ok(
  $$
    select public.apply_expense_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '22000000-0000-4000-8000-000000000071',
      '23000000-0000-4000-8000-000000000072',
      'expense-sync-071',
      date '2026-12-08',
      100,
      'rent',
      'إيجار عبر المزامنة'
    )
  $$,
  'expense sync posts an expense and its cash movement'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000071'),
  700::bigint,
  'expense sync reduces the cash account balance'
);

select is(
  (select amount from public.expenses
   where store_id='10000000-0000-4000-8000-000000000071'
     and idempotency_key='expense-sync-071'),
  100::bigint,
  'expense record preserves the synced amount'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000071'
     and (
       (entity_type='expense' and local_entity_id='22000000-0000-4000-8000-000000000071')
       or (entity_type='cashMovement' and local_entity_id='23000000-0000-4000-8000-000000000072')
     )),
  2,
  'expense and cash movement receive their local-to-remote mappings'
);

select is(
  (
    public.apply_expense_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '22000000-0000-4000-8000-000000000071',
      '23000000-0000-4000-8000-000000000072',
      'expense-sync-071',
      date '2026-12-08',
      100,
      'rent',
      'إيجار عبر المزامنة'
    )->>'remoteId'
  ),
  (select remote_entity_id::text from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000071'
     and entity_type='expense'
     and local_entity_id='22000000-0000-4000-8000-000000000071'),
  'expense replay returns the same remote expense identity'
);

select is(
  (select count(*)::integer from public.expenses
   where store_id='10000000-0000-4000-8000-000000000071'),
  1,
  'expense replay does not duplicate the expense'
);

select throws_ok(
  $$
    select public.apply_expense_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '22000000-0000-4000-8000-000000000075',
      '23000000-0000-4000-8000-000000000075',
      'expense-insufficient-071',
      date '2026-12-08',
      800,
      'rent',
      'مصروف أكبر من الرصيد'
    )
  $$,
  'P0001',
  'insufficient_cash_balance',
  'expense sync cannot spend more cash than is available'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000071'),
  700::bigint,
  'rejected expense leaves cash unchanged'
);

select throws_ok(
  $$
    select public.apply_expense_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '22000000-0000-4000-8000-000000000072',
      '23000000-0000-4000-8000-000000000076',
      'expense-mapping-conflict-071',
      date '2026-12-08',
      50,
      'rent',
      'تعارض ربط المصروف'
    )
  $$,
  'P0001',
  'expense_identity_mapping_conflict',
  'expense sync rejects a conflicting local expense mapping'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000071'),
  700::bigint,
  'expense mapping conflict rolls back the cash debit'
);

select is(
  (select count(*)::integer from public.expenses
   where store_id='10000000-0000-4000-8000-000000000071'),
  1,
  'expense mapping conflict leaves no extra expense'
);

select throws_ok(
  $$
    select public.apply_cash_withdrawal_sync_event(
      '10000000-0000-4000-8000-000000000071',
      '23000000-0000-4000-8000-000000000073',
      'cash-map-conflict-071',
      date '2026-12-08',
      50,
      'تعارض ربط حركة الصندوق',
      false
    )
  $$,
  'P0001',
  'cash_withdrawal_identity_mapping_conflict',
  'cash withdrawal sync rejects a conflicting movement mapping'
);

select is(
  (select balance from public.cash_accounts
   where store_id='10000000-0000-4000-8000-000000000071'),
  700::bigint,
  'cash movement mapping conflict rolls back the cash debit'
);

select is(
  (select count(*)::integer from public.cash_movements
   where store_id='10000000-0000-4000-8000-000000000071'),
  3,
  'only opening cash, successful withdrawal, and successful expense remain'
);

select is(
  (select count(*)::integer from public.sync_entity_mappings
   where store_id='10000000-0000-4000-8000-000000000071'),
  5,
  'successful mappings and two explicit conflict fixtures are retained'
);

select * from finish();
rollback;
