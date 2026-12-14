-- FIN03 payroll parity, historical posting protection, and exact amounts.
-- Forward-only: no existing records, account balances, or historical dates are rewritten.
begin;

create or replace function public.employee_cloud_approve_work(
  p_store_id uuid,p_work_entry_id uuid,p_accrual_key text
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare v_work public.employee_work_entries%rowtype; v_term public.employee_pay_terms%rowtype; v_ledger_id uuid; v_wage numeric;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_accrual_key,''))) not between 8 and 160 then raise exception 'employee_idempotency_invalid'; end if;
  -- Use the same employee lock order as the adjustment and reversal RPCs.
  select * into v_work from public.employee_work_entries where store_id=p_store_id and id=p_work_entry_id;
  if not found then raise exception 'employee_work_not_found'; end if;
  perform 1 from public.employees where store_id=p_store_id and id=v_work.employee_id for update;
  if not found then raise exception 'employee_not_found'; end if;
  select * into v_work from public.employee_work_entries where store_id=p_store_id and id=p_work_entry_id for update;
  if not found then raise exception 'employee_work_not_found'; end if;
  if v_work.status='approved' then
    select id into v_ledger_id from public.employee_ledger_entries where store_id=p_store_id and work_entry_id=v_work.id;
    if v_ledger_id is not null then return v_ledger_id; end if;
  end if;
  if v_work.status<>'draft' then raise exception 'employee_work_not_approvable'; end if;
  select * into v_term from public.employee_pay_terms where store_id=p_store_id and id=v_work.pay_term_id and employee_id=v_work.employee_id for share;
  if not found or v_term.work_unit<>v_work.work_unit or v_term.effective_from>v_work.work_date or (v_term.effective_to is not null and v_term.effective_to<v_work.work_date) then raise exception 'employee_pay_term_not_effective'; end if;
  -- Integer half-up rounding, identical to calculateEmployeeWage in the client.
  -- Do not fabricate a minimum wage of one rial when the computed result is zero.
  if v_term.amount_yer > 9007199254740991 then
    raise exception 'employee_wage_out_of_safe_range';
  end if;
  v_wage := div(2 * v_term.amount_yer::numeric * v_work.quantity + v_term.standard_units_per_period,
                2 * v_term.standard_units_per_period::numeric);
  if v_wage < 1 or v_wage > 9007199254740991 then
    raise exception 'employee_wage_out_of_safe_range';
  end if;
  insert into public.employee_ledger_entries(store_id,employee_id,movement_type,amount_yer,payable_delta,date_key,work_entry_id,description,idempotency_key,created_by)
  values(p_store_id,v_work.employee_id,'wage_accrual',v_wage::bigint,v_wage::bigint,v_work.work_date,v_work.id,'استحقاق عمل معتمد',p_accrual_key,auth.uid()) returning id into v_ledger_id;
  update public.employee_work_entries set status='approved',approved_by=auth.uid(),approved_at=now(),updated_at=now() where store_id=p_store_id and id=v_work.id;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
  values(p_store_id,auth.uid(),'employee.work.approved','employeeWorkEntry',v_work.id,jsonb_build_object('ledger_entry_id',v_ledger_id,'amount_yer',v_wage));
  return v_ledger_id;
end $$;

create or replace function public.employee_cloud_reverse_movement(
  p_store_id uuid,p_employee_id uuid,p_ledger_entry_id uuid,p_reason text
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare
  v_original public.employee_ledger_entries%rowtype;
  v_existing public.employee_ledger_entries%rowtype;
  v_cash public.cash_accounts%rowtype;
  v_cash_account_id uuid;
  v_cash_movement_id uuid;
  v_cash_direction text;
  v_id uuid;
  v_key text;
  v_action text;
  v_posting_date date := (now() at time zone 'Asia/Aden')::date;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_reason,'')))<2 or length(trim(p_reason))>240 then raise exception 'employee_reversal_reason_required'; end if;
  perform 1 from public.employees where store_id=p_store_id and id=p_employee_id for update;
  if not found then raise exception 'employee_not_found'; end if;
  select * into v_original from public.employee_ledger_entries
    where store_id=p_store_id and employee_id=p_employee_id and id=p_ledger_entry_id for update;
  if not found or v_original.movement_type='reversal' then raise exception 'employee_ledger_entry_not_reversible'; end if;

  select * into v_existing from public.employee_ledger_entries where store_id=p_store_id and reversal_of_id=v_original.id;
  if found then
    if v_existing.reason<>trim(p_reason) then raise exception 'employee_reversal_reason_mismatch'; end if;
    return v_existing.id;
  end if;

  if (select coalesce(sum(payable_delta),0) from public.employee_ledger_entries where store_id=p_store_id and employee_id=p_employee_id)-v_original.payable_delta<0
     or (select coalesce(sum(advance_balance_delta),0) from public.employee_ledger_entries where store_id=p_store_id and employee_id=p_employee_id)-v_original.advance_balance_delta<0 then
    raise exception 'employee_reversal_would_make_negative_balance';
  end if;

  if v_original.movement_type in ('payment','advance_issued','advance_repayment') then
    v_action := case when v_original.movement_type='advance_repayment'
      then 'employee.adjustment.advance_repayment'
      else 'employee.cash.'||v_original.movement_type end;
    select (a.details->>'cash_account_id')::uuid into v_cash_account_id
      from public.audit_logs a
      where a.store_id=p_store_id and a.entity_id=v_original.id and a.action=v_action
      order by a.created_at desc limit 1;
    if v_cash_account_id is null then raise exception 'employee_cash_account_reference_missing'; end if;
    select * into v_cash from public.cash_accounts
      where store_id=p_store_id and id=v_cash_account_id for update;
    if not found then raise exception 'cash_account_not_found'; end if;
    if v_original.movement_type='advance_repayment' then
      if v_cash.balance<v_original.amount_yer then raise exception 'insufficient_cash_for_reversal'; end if;
      update public.cash_accounts set balance=balance-v_original.amount_yer,updated_at=now()
        where store_id=p_store_id and id=v_cash_account_id;
      v_cash_direction:='out';
    else
      update public.cash_accounts set balance=balance+v_original.amount_yer,updated_at=now()
        where store_id=p_store_id and id=v_cash_account_id;
      v_cash_direction:='in';
    end if;
  end if;

  v_key:='employee-reversal:'||v_original.id;
  insert into public.employee_ledger_entries(store_id,employee_id,movement_type,amount_yer,payable_delta,advance_balance_delta,date_key,reversal_of_id,description,reason,idempotency_key,created_by)
  values(p_store_id,p_employee_id,'reversal',v_original.amount_yer,-v_original.payable_delta,-v_original.advance_balance_delta,v_posting_date,
    v_original.id,'عكس حركة موظف',trim(p_reason),v_key,auth.uid()) returning id into v_id;

  if v_cash_direction is not null then
    insert into public.cash_movements(store_id,date_key,movement_type,amount,direction,reference_id,description,idempotency_key,created_by)
    values(p_store_id,v_posting_date,'employee_reversal',v_original.amount_yer,v_cash_direction,v_id,
      'عكس حركة مالية لموظف',v_key,auth.uid()) returning id into v_cash_movement_id;
  end if;

  if v_original.work_entry_id is not null then
    update public.employee_work_entries set status='reversed',updated_at=now()
      where store_id=p_store_id and id=v_original.work_entry_id;
  end if;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
  values(p_store_id,auth.uid(),'employee.ledger.reversed','employeeLedgerEntry',v_id,
    jsonb_build_object('reversal_of_id',v_original.id,'reason',trim(p_reason),
      'cash_account_id',v_cash_account_id,'cash_movement_id',v_cash_movement_id));
  return v_id;
end $$;

-- The existing close trigger serializes via store_sync_state. Payroll entries are
-- delivered through the dedicated employee bundle (not the incremental feed),
-- so explicitly acquire that SAME per-store row lock without changing revision.
-- Existing cash operations already lock their cash account before posting.
-- AFTER INSERT only: exact completed RPC replays return before this guard.
create or replace function public.fin03_guard_employee_ledger_insert()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $guard$
declare
  v_limit constant numeric := 9007199254740991;
begin
  if new.date_key < date '0001-01-01' or new.date_key > date '9999-12-31' then
    raise exception 'employee_posting_date_invalid';
  end if;
  if new.amount_yer < 1 or new.amount_yer::numeric > v_limit
     or abs(new.payable_delta::numeric) > v_limit
     or abs(new.advance_balance_delta::numeric) > v_limit then
    raise exception 'employee_ledger_out_of_safe_range';
  end if;

  insert into public.store_sync_state(store_id,revision)
  values(new.store_id,0) on conflict(store_id) do nothing;
  perform 1 from public.store_sync_state where store_id=new.store_id for update;
  if exists(select 1 from public.day_closes d
      where d.store_id=new.store_id and d.date_key>=new.date_key) then
    raise exception 'employee_posting_day_closed';
  end if;

  -- Keep each employee's running ledger within the client integer domain,
  -- including signed corrections and every category shown in EmployeeBalance.
  if exists(select 1 from public.employee_ledger_entries e
    where e.store_id=new.store_id and e.employee_id=new.employee_id
      and (e.amount_yer::numeric > v_limit or abs(e.payable_delta::numeric)>v_limit
        or abs(e.advance_balance_delta::numeric)>v_limit)) then
    raise exception 'employee_ledger_out_of_safe_range';
  end if;
  if exists(
    select 1 from public.employee_ledger_entries e
    where e.store_id=new.store_id and e.employee_id=new.employee_id
    having abs(sum(e.payable_delta::numeric))>v_limit
        or abs(sum(e.advance_balance_delta::numeric))>v_limit
  ) or exists(
    select 1
    from public.employee_ledger_entries e
    left join public.employee_ledger_entries original
      on original.store_id=e.store_id and original.employee_id=e.employee_id
      and original.id=e.reversal_of_id
    where e.store_id=new.store_id and e.employee_id=new.employee_id
    group by case when coalesce(original.movement_type,e.movement_type) in ('wage_accrual','bonus_accrual')
        then 'earned' else coalesce(original.movement_type,e.movement_type) end
    having abs(sum(case when e.movement_type='reversal' then -e.amount_yer::numeric else e.amount_yer::numeric end))>v_limit
  ) then
    raise exception 'employee_ledger_out_of_safe_range';
  end if;
  return new;
end;
$guard$;
revoke all on function public.fin03_guard_employee_ledger_insert() from public,anon,authenticated;
create trigger zz_fin03_employee_ledger_insert
after insert on public.employee_ledger_entries
for each row execute function public.fin03_guard_employee_ledger_insert();

-- SQL dates reject impossible calendar days, but infinity and out-of-domain
-- years are valid PostgreSQL values. Reject new incompatible rows only.
create or replace function public.fin03_guard_employee_source_insert()
returns trigger
language plpgsql
security invoker
set search_path=pg_catalog,public
as $guard$
declare
  v_date date;
begin
  if tg_table_name='employee_pay_terms' then
    v_date:=new.effective_from;
    if new.amount_yer::numeric > 9007199254740991 then
      raise exception 'employee_wage_out_of_safe_range';
    end if;
    if new.effective_to is not null and
       (new.effective_to < date '0001-01-01' or new.effective_to > date '9999-12-31') then
      raise exception 'employee_posting_date_invalid';
    end if;
  elsif tg_table_name='employee_work_entries' then
    v_date:=new.work_date;
  else
    v_date:=new.started_on;
  end if;
  if v_date is not null and (v_date < date '0001-01-01' or v_date > date '9999-12-31') then
    raise exception 'employee_posting_date_invalid';
  end if;
  return new;
end;
$guard$;
revoke all on function public.fin03_guard_employee_source_insert() from public,anon,authenticated;
create trigger fin03_employee_term_insert before insert on public.employee_pay_terms
for each row execute function public.fin03_guard_employee_source_insert();
create trigger fin03_employee_work_insert before insert on public.employee_work_entries
for each row execute function public.fin03_guard_employee_source_insert();
create trigger fin03_employee_create_insert before insert on public.employees
for each row execute function public.fin03_guard_employee_source_insert();

commit;
