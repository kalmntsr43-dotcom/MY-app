-- TEST-ONLY Phase 14 adapter. Never add this file to supabase/migrations.
-- Install only in a disposable local database named phase14_test_*.
do $guard$
begin
  if left(current_database(),13) <> 'phase14_test_' then
    raise exception 'refusing_non_phase14_test_database';
  end if;
end;
$guard$;

create schema if not exists phase14_test;

create table if not exists phase14_test.fixtures (
  run_id uuid not null,
  scenario text not null check (scenario in ('last_unit_sale','concurrent_debt_payments','sale_vs_purchase_settlement')),
  session_name text not null check (session_name in ('A','B')),
  actor_user_id uuid not null references auth.users(id),
  store_id uuid not null references public.stores(id),
  payload jsonb not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (run_id, scenario, session_name)
);

create table if not exists phase14_test.arrivals (
  run_id uuid not null,
  scenario text not null,
  session_name text not null,
  backend_pid integer not null,
  arrived_at timestamptz not null default now(),
  primary key (run_id, scenario, session_name)
);

create table if not exists phase14_test.results (
  run_id uuid not null,
  scenario text not null,
  session_name text not null,
  backend_pid integer not null,
  outcome text not null check (outcome in ('committed','rejected','partial')),
  operation_id uuid,
  sqlstate text,
  error_message text,
  result_payload jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz not null default now(),
  primary key (run_id, scenario, session_name)
);

create or replace function public.phase14_test_arrive(
  p_scenario text,
  p_session text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, phase14_test
as $function$
declare
  v_fixture phase14_test.fixtures%rowtype;
begin
  select * into v_fixture
  from phase14_test.fixtures
  where scenario=p_scenario and session_name=p_session and active
  order by created_at desc limit 1;
  if not found then raise exception 'phase14_fixture_missing'; end if;

  insert into phase14_test.arrivals(run_id,scenario,session_name,backend_pid)
  values(v_fixture.run_id,p_scenario,p_session,pg_backend_pid())
  on conflict(run_id,scenario,session_name) do nothing;

  return format('PHASE14_ARRIVED scenario=%s session=%s run_id=%s',
    p_scenario,p_session,v_fixture.run_id);
end;
$function$;

create or replace function public.phase14_test_run_session(
  p_scenario text,
  p_session text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, phase14_test
as $function$
declare
  v_fixture phase14_test.fixtures%rowtype;
  v_payload jsonb;
  v_op jsonb;
  v_result jsonb := '{}'::jsonb;
  v_purchase_result jsonb;
  v_payment_result jsonb;
  v_allocations jsonb;
  v_arrival_count integer := 0;
  v_wait_started timestamptz := clock_timestamp();
  v_outcome text := 'committed';
  v_operation_id uuid;
  v_sqlstate text;
  v_error text;
begin
  if p_scenario not in ('last_unit_sale','concurrent_debt_payments','sale_vs_purchase_settlement')
     or p_session not in ('A','B') then
    raise exception 'invalid_phase14_scenario_or_session';
  end if;

  select * into v_fixture
  from phase14_test.fixtures
  where scenario = p_scenario and session_name = p_session and active
  order by created_at desc
  limit 1;

  if not found then raise exception 'phase14_fixture_missing'; end if;
  if (select count(*) from phase14_test.fixtures f
      where f.run_id = v_fixture.run_id and f.scenario = p_scenario and f.active) <> 2 then
    raise exception 'phase14_fixture_requires_exactly_two_sessions';
  end if;
  if exists (select 1 from phase14_test.results r
             where r.run_id=v_fixture.run_id and r.scenario=p_scenario) then
    raise exception 'phase14_run_already_has_results_create_fresh_fixtures';
  end if;

  -- Each schedule commits its arrival in a separate statement before
  -- calling this function. The committed rows make the barrier deterministic.
  loop
    select count(*)::integer into v_arrival_count
    from phase14_test.arrivals
    where run_id=v_fixture.run_id and scenario=p_scenario;

    exit when v_arrival_count=2;
    if clock_timestamp() - v_wait_started > interval '30 seconds' then
      raise exception 'phase14_two_session_barrier_timeout';
    end if;
    perform pg_sleep(0.05);
  end loop;

  if (select count(distinct backend_pid) from phase14_test.arrivals
      where run_id=v_fixture.run_id and scenario=p_scenario) <> 2 then
    raise exception 'phase14_requires_two_independent_postgres_sessions';
  end if;

  -- The RPCs derive the actor from auth.uid(); establish isolated claims for
  -- this PostgreSQL session without changing database roles or memberships.
  perform set_config('request.jwt.claim.sub', v_fixture.actor_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',v_fixture.actor_user_id,'role','authenticated','aud','authenticated')::text,
    true);

  v_payload := v_fixture.payload;

  begin
    if p_scenario = 'last_unit_sale' or
       (p_scenario = 'sale_vs_purchase_settlement' and p_session = 'A') then
      v_op := v_payload->'sale';
      v_result := public.apply_sale_sync_event(
        (v_op->>'store_id')::uuid,
        (v_op->>'local_sale_id')::uuid,
        nullif(v_op->>'local_debt_id','')::uuid,
        (v_op->>'date_key')::date,
        (v_op->>'subtotal')::bigint,
        (v_op->>'discount')::bigint,
        (v_op->>'total')::bigint,
        (v_op->>'cash_paid')::bigint,
        (v_op->>'credit_paid')::bigint,
        v_op->>'event_key',
        v_op->'lines',
        nullif(v_op->>'customer_id','')::uuid
      );
      v_operation_id := nullif(v_result->>'remoteId','')::uuid;

    elsif p_scenario = 'concurrent_debt_payments' then
      v_op := v_payload->'payment';
      v_result := public.apply_payment_sync_event(
        (v_op->>'store_id')::uuid,
        (v_op->>'local_payment_id')::uuid,
        v_op->>'event_key',
        (v_op->>'date_key')::date,
        v_op->>'party_type',
        (v_op->>'party_id')::uuid,
        (v_op->>'amount')::bigint,
        v_op->'allocations',
        v_op->>'channel',
        v_op->>'note'
      );
      v_operation_id := nullif(v_result->>'remoteId','')::uuid;

    elsif p_scenario = 'sale_vs_purchase_settlement' and p_session = 'B' then
      -- Purchase creates the supplier payable first. Only after its durable
      -- debt mapping exists do we submit the supplier settlement payment.
      v_op := v_payload->'purchase';
      v_purchase_result := public.apply_purchase_sync_event(
        (v_op->>'store_id')::uuid,
        (v_op->>'local_purchase_id')::uuid,
        (v_op->>'local_debt_id')::uuid,
        (v_op->>'date_key')::date,
        (v_op->>'total')::bigint,
        (v_op->>'cash_paid')::bigint,
        (v_op->>'credit_paid')::bigint,
        v_op->>'event_key',
        v_op->'lines',
        (v_op->>'supplier_id')::uuid
      );
      v_operation_id := nullif(v_purchase_result->>'remoteId','')::uuid;
      if nullif(v_purchase_result->>'debtRemoteId','') is null then
        raise exception 'purchase_did_not_create_expected_supplier_debt';
      end if;

      v_op := v_payload->'supplier_payment';
      v_allocations := jsonb_set(
        v_op->'allocations',
        '{0,debt_id}',
        to_jsonb(v_purchase_result->>'debtRemoteId'),
        true
      );

      begin
        v_payment_result := public.apply_payment_sync_event(
          (v_op->>'store_id')::uuid,
          (v_op->>'local_payment_id')::uuid,
          v_op->>'event_key',
          (v_op->>'date_key')::date,
          'supplier',
          (v_op->>'party_id')::uuid,
          (v_op->>'amount')::bigint,
          v_allocations,
          v_op->>'channel',
          v_op->>'note'
        );
        v_result := jsonb_build_object(
          'purchase',v_purchase_result,
          'supplier_payment',v_payment_result
        );
      exception when others then
        get stacked diagnostics v_sqlstate = returned_sqlstate, v_error = message_text;
        v_outcome := 'partial';
        v_result := jsonb_build_object(
          'purchase',v_purchase_result,
          'supplier_payment_error',v_error
        );
      end;
    end if;
  exception when others then
    get stacked diagnostics v_sqlstate = returned_sqlstate, v_error = message_text;
    v_outcome := 'rejected';
    v_result := jsonb_build_object('error',v_error);
  end;

  insert into phase14_test.results(
    run_id,scenario,session_name,backend_pid,outcome,operation_id,
    sqlstate,error_message,result_payload
  ) values (
    v_fixture.run_id,p_scenario,p_session,pg_backend_pid(),v_outcome,
    v_operation_id,v_sqlstate,v_error,v_result
  );

  return format(
    'PHASE14_RESULT scenario=%s session=%s outcome=%s operation_id=%s sqlstate=%s',
    p_scenario,p_session,v_outcome,coalesce(v_operation_id::text,'null'),coalesce(v_sqlstate,'none')
  );
end;
$function$;

create or replace function public.phase14_test_assert_scenario(p_scenario text)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, phase14_test
as $function$
declare
  v_run_id uuid;
  v_store_id uuid;
  v_payload jsonb;
  v_product_id uuid;
  v_customer_id uuid;
  v_debt_id uuid;
  v_supplier_id uuid;
  v_purchase_id uuid;
  v_committed integer;
  v_rejected integer;
  v_count integer;
  v_quantity numeric;
  v_remaining bigint;
  v_cash bigint;
begin
  select f.run_id,f.store_id,f.payload into v_run_id,v_store_id,v_payload
  from phase14_test.fixtures f
  where f.scenario=p_scenario and f.session_name='A' and f.active
  order by f.created_at desc limit 1;
  if not found then raise exception 'phase14_fixture_missing_for_assertion'; end if;

  select count(*) filter (where outcome='committed'),
         count(*) filter (where outcome='rejected')
  into v_committed,v_rejected
  from phase14_test.results
  where run_id=v_run_id and scenario=p_scenario;

  if p_scenario='last_unit_sale' then
    if v_committed<>1 or v_rejected<>1 then raise exception 'last_unit_sale_expected_one_commit_one_rejection'; end if;
    v_product_id := (v_payload->'sale'->'lines'->0->>'product_id')::uuid;
    select quantity into v_quantity from public.products where store_id=v_store_id and id=v_product_id;
    select count(*) into v_count from public.sales where store_id=v_store_id;
    if v_quantity<>0 or v_count<>1 then raise exception 'last_unit_sale_ledger_mismatch'; end if;
    select count(*) into v_count from public.stock_movements where store_id=v_store_id and product_id=v_product_id and movement_type='sale';
    if v_count<>1 then raise exception 'last_unit_sale_stock_movement_mismatch'; end if;
    select count(*) into v_count from public.operation_requests where store_id=v_store_id and operation_type='sale' and status='completed';
    if v_count<>1 then raise exception 'last_unit_sale_operation_receipt_mismatch'; end if;
    select count(*) into v_count from public.sync_entity_mappings where store_id=v_store_id and entity_type in ('sale','saleLine');
    if v_count<>2 then raise exception 'last_unit_sale_identity_mapping_mismatch'; end if;
    select count(*) into v_count from public.cash_movements where store_id=v_store_id and movement_type='sale';
    if v_count<>1 then raise exception 'last_unit_sale_cash_movement_mismatch'; end if;
    select balance into v_cash from public.cash_accounts where store_id=v_store_id;
    if v_cash<>150 then raise exception 'last_unit_sale_cash_balance_mismatch'; end if;

  elsif p_scenario='concurrent_debt_payments' then
    if v_committed<>1 or v_rejected<>1 then raise exception 'debt_payment_expected_one_commit_one_rejection'; end if;
    v_customer_id := (v_payload->'payment'->>'party_id')::uuid;
    v_debt_id := (v_payload->'payment'->'allocations'->0->>'debt_id')::uuid;
    select remaining_amount into v_remaining from public.debts where store_id=v_store_id and id=v_debt_id and customer_id=v_customer_id;
    if v_remaining<>30 then raise exception 'concurrent_payment_debt_balance_mismatch'; end if;
    select count(*) into v_count from public.payments where store_id=v_store_id and party_type='customer' and customer_id=v_customer_id;
    if v_count<>1 then raise exception 'concurrent_payment_document_count_mismatch'; end if;
    select count(*) into v_count from public.payment_allocations where store_id=v_store_id and debt_id=v_debt_id;
    if v_count<>1 then raise exception 'concurrent_payment_allocation_count_mismatch'; end if;
    select count(*) into v_count from public.operation_requests where store_id=v_store_id and operation_type='payment' and status='completed';
    if v_count<>1 then raise exception 'concurrent_payment_operation_receipt_mismatch'; end if;
    select count(*) into v_count from public.sync_entity_mappings where store_id=v_store_id and entity_type in ('payment','paymentAllocation');
    if v_count<>2 then raise exception 'concurrent_payment_identity_mapping_mismatch'; end if;
    select count(*) into v_count from public.cash_movements where store_id=v_store_id and movement_type='customer_payment';
    if v_count<>1 then raise exception 'concurrent_payment_cash_movement_mismatch'; end if;
    select balance into v_cash from public.cash_accounts where store_id=v_store_id;
    if v_cash<>70 then raise exception 'concurrent_payment_cash_balance_mismatch'; end if;

  elsif p_scenario='sale_vs_purchase_settlement' then
    if v_committed<>2 or exists (
      select 1 from phase14_test.results where run_id=v_run_id and scenario=p_scenario and outcome<>'committed'
    ) then raise exception 'sale_purchase_settlement_sessions_not_both_committed'; end if;
    v_product_id := (v_payload->'sale'->'lines'->0->>'product_id')::uuid;
    v_supplier_id := (select (payload->'purchase'->>'supplier_id')::uuid
      from phase14_test.fixtures where run_id=v_run_id and scenario=p_scenario and session_name='B');
    select quantity into v_quantity from public.products where store_id=v_store_id and id=v_product_id;
    if v_quantity<>6 then raise exception 'sale_purchase_stock_quantity_mismatch'; end if;
    select count(*) into v_count from public.sales where store_id=v_store_id;
    if v_count<>1 then raise exception 'sale_purchase_sale_count_mismatch'; end if;
    select count(*) into v_count from public.purchases where store_id=v_store_id and supplier_id=v_supplier_id;
    if v_count<>1 then raise exception 'sale_purchase_purchase_count_mismatch'; end if;
    select id into v_purchase_id from public.purchases where store_id=v_store_id and supplier_id=v_supplier_id;
    select remaining_amount into v_remaining from public.debts
      where store_id=v_store_id and party_type='supplier' and supplier_id=v_supplier_id and reference_id=v_purchase_id;
    if v_remaining<>0 then raise exception 'supplier_payable_not_fully_settled'; end if;
    select count(*) into v_count from public.payments where store_id=v_store_id and party_type='supplier' and supplier_id=v_supplier_id;
    if v_count<>1 then raise exception 'supplier_settlement_payment_count_mismatch'; end if;
    select count(*) into v_count from public.operation_requests where store_id=v_store_id and status='completed';
    if v_count<>3 then raise exception 'sale_purchase_payment_operation_receipt_count_mismatch'; end if;
    select count(*) into v_count from public.sync_entity_mappings
      where store_id=v_store_id and entity_type in ('sale','saleLine','purchase','purchaseLine','debt','payment','paymentAllocation');
    if v_count<>7 then raise exception 'sale_purchase_identity_mapping_count_mismatch'; end if;
    select count(*) into v_count from public.stock_movements where store_id=v_store_id and product_id=v_product_id;
    if v_count<>2 then raise exception 'sale_purchase_stock_movement_count_mismatch'; end if;
    select count(*) into v_count from public.cash_movements where store_id=v_store_id;
    if v_count<>4 then raise exception 'sale_purchase_cash_movement_count_mismatch'; end if;
    select count(*) into v_count from public.cash_movements where store_id=v_store_id and movement_type='opening' and amount=1000 and direction='in';
    if v_count<>1 then raise exception 'sale_purchase_opening_movement_mismatch'; end if;
    select balance into v_remaining from public.suppliers where store_id=v_store_id and id=v_supplier_id;
    if v_remaining<>0 then raise exception 'supplier_balance_not_fully_settled'; end if;
    select count(*) into v_count from public.audit_logs where store_id=v_store_id;
    if v_count<3 then raise exception 'sale_purchase_audit_log_count_mismatch'; end if;
    select balance into v_cash from public.cash_accounts where store_id=v_store_id;
    if v_cash<>950 then raise exception 'sale_purchase_cash_balance_mismatch'; end if;
  else
    raise exception 'unknown_phase14_assertion_scenario';
  end if;

  return format('PHASE14_ASSERT scenario=%s status=passed run_id=%s',p_scenario,v_run_id);
end;
$function$;

revoke all on function public.phase14_test_arrive(text,text) from public, anon, authenticated;
revoke all on function public.phase14_test_run_session(text,text) from public, anon, authenticated;
revoke all on function public.phase14_test_assert_scenario(text) from public, anon, authenticated;
grant execute on function public.phase14_test_arrive(text,text) to postgres;
grant execute on function public.phase14_test_run_session(text,text) to postgres;
grant execute on function public.phase14_test_assert_scenario(text) to postgres;
