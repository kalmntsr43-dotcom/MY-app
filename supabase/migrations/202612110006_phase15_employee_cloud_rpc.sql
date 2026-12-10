-- Phase 15: extend the legacy employee tables with owner/manager-only cloud RPCs.
-- The preceding Phase 6 migration already creates the four employee tables.
-- Payroll is deliberately excluded from the generic cashier change feed.
begin;

create or replace function public.employee_cloud_role_ok(p_store_id uuid)
returns boolean language sql stable security definer
set search_path=pg_catalog,public
as $$
  select coalesce(public.current_store_role(p_store_id) in ('owner','manager'),false)
     and auth.uid() is not null;
$$;

alter table public.employees enable row level security;
alter table public.employee_pay_terms enable row level security;
alter table public.employee_work_entries enable row level security;
alter table public.employee_ledger_entries enable row level security;

drop policy if exists employee_owner_read on public.employees;
drop policy if exists employee_owner_insert on public.employees;
drop policy if exists employee_owner_update on public.employees;
drop policy if exists employee_cloud_read on public.employees;
drop policy if exists employee_pay_terms_owner_read on public.employee_pay_terms;
drop policy if exists employee_pay_terms_cloud_read on public.employee_pay_terms;
drop policy if exists employee_work_owner_read on public.employee_work_entries;
drop policy if exists employee_work_cloud_read on public.employee_work_entries;
drop policy if exists employee_ledger_owner_read on public.employee_ledger_entries;
drop policy if exists employee_ledger_cloud_read on public.employee_ledger_entries;

create policy employee_cloud_read on public.employees for select to authenticated using(public.employee_cloud_role_ok(store_id));
create policy employee_pay_terms_cloud_read on public.employee_pay_terms for select to authenticated using(public.employee_cloud_role_ok(store_id));
create policy employee_work_cloud_read on public.employee_work_entries for select to authenticated using(public.employee_cloud_role_ok(store_id));
create policy employee_ledger_cloud_read on public.employee_ledger_entries for select to authenticated using(public.employee_cloud_role_ok(store_id));

revoke all on public.employees,public.employee_pay_terms,public.employee_work_entries,public.employee_ledger_entries from anon,authenticated;
grant select on public.employees,public.employee_pay_terms,public.employee_work_entries,public.employee_ledger_entries to authenticated;

create or replace function public.employee_cloud_create(
  p_store_id uuid,p_full_name text,p_phone text default null,p_job_title text default null,
  p_started_on date default null,p_notes text default null
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_full_name,''))) not between 1 and 160 then raise exception 'employee_name_invalid'; end if;
  insert into public.employees(store_id,full_name,phone,job_title,started_on,notes,created_by)
  values(p_store_id,trim(p_full_name),nullif(trim(p_phone),''),nullif(trim(p_job_title),''),p_started_on,nullif(trim(p_notes),''),auth.uid())
  returning id into v_id;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
  values(p_store_id,auth.uid(),'employee.created','employee',v_id,jsonb_build_object('full_name',trim(p_full_name)));
  return v_id;
end $$;

create or replace function public.employee_cloud_set_pay_term(
  p_store_id uuid,p_employee_id uuid,p_frequency text,p_amount_yer bigint,
  p_work_unit text,p_standard_units integer,p_effective_from date
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if p_amount_yer<=0 or p_standard_units<=0 or p_frequency not in ('daily','weekly','monthly') or p_work_unit not in ('day','shift','hour') or (p_frequency='daily' and p_standard_units<>1) then raise exception 'employee_pay_term_invalid'; end if;
  perform 1 from public.employees where store_id=p_store_id and id=p_employee_id and status='active' for update;
  if not found then raise exception 'employee_not_found_or_inactive'; end if;
  if exists(select 1 from public.employee_pay_terms where store_id=p_store_id and employee_id=p_employee_id and effective_to is null and effective_from>=p_effective_from) then raise exception 'employee_pay_term_overlap'; end if;
  update public.employee_pay_terms set effective_to=p_effective_from-1,updated_at=now()
   where store_id=p_store_id and employee_id=p_employee_id and effective_to is null and effective_from<p_effective_from;
  insert into public.employee_pay_terms(store_id,employee_id,frequency,amount_yer,work_unit,standard_units_per_period,effective_from,created_by)
  values(p_store_id,p_employee_id,p_frequency,p_amount_yer,p_work_unit,p_standard_units,p_effective_from,auth.uid()) returning id into v_id;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
  values(p_store_id,auth.uid(),'employee.pay_term.created','employeePayTerm',v_id,jsonb_build_object('employee_id',p_employee_id,'frequency',p_frequency,'amount_yer',p_amount_yer));
  return v_id;
end $$;

create or replace function public.employee_cloud_record_work(
  p_store_id uuid,p_employee_id uuid,p_pay_term_id uuid,p_work_date date,
  p_work_unit text,p_quantity integer,p_note text,p_idempotency_key text
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare v_id uuid; v_existing public.employee_work_entries%rowtype;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_idempotency_key,''))) not between 8 and 160 or p_quantity<=0 then raise exception 'employee_work_invalid'; end if;
  select * into v_existing from public.employee_work_entries where store_id=p_store_id and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.employee_id<>p_employee_id or v_existing.pay_term_id<>p_pay_term_id or v_existing.work_date<>p_work_date or v_existing.work_unit<>p_work_unit or v_existing.quantity<>p_quantity then raise exception 'idempotency_payload_mismatch'; end if;
    return v_existing.id;
  end if;
  if not exists(select 1 from public.employee_pay_terms where store_id=p_store_id and id=p_pay_term_id and employee_id=p_employee_id and work_unit=p_work_unit and effective_from<=p_work_date and (effective_to is null or effective_to>=p_work_date)) then raise exception 'employee_pay_term_not_effective'; end if;
  insert into public.employee_work_entries(store_id,employee_id,pay_term_id,work_date,work_unit,quantity,note,idempotency_key,created_by)
  values(p_store_id,p_employee_id,p_pay_term_id,p_work_date,p_work_unit,p_quantity,nullif(trim(p_note),''),p_idempotency_key,auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function public.employee_cloud_approve_work(
  p_store_id uuid,p_work_entry_id uuid,p_accrual_key text
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare v_work public.employee_work_entries%rowtype; v_term public.employee_pay_terms%rowtype; v_ledger_id uuid; v_wage bigint;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_accrual_key,''))) not between 8 and 160 then raise exception 'employee_idempotency_invalid'; end if;
  select * into v_work from public.employee_work_entries where store_id=p_store_id and id=p_work_entry_id for update;
  if not found then raise exception 'employee_work_not_found'; end if;
  if v_work.status='approved' then
    select id into v_ledger_id from public.employee_ledger_entries where store_id=p_store_id and work_entry_id=v_work.id;
    if v_ledger_id is not null then return v_ledger_id; end if;
  end if;
  if v_work.status<>'draft' then raise exception 'employee_work_not_approvable'; end if;
  select * into v_term from public.employee_pay_terms where store_id=p_store_id and id=v_work.pay_term_id and employee_id=v_work.employee_id for share;
  if not found or v_term.work_unit<>v_work.work_unit or v_term.effective_from>v_work.work_date or (v_term.effective_to is not null and v_term.effective_to<v_work.work_date) then raise exception 'employee_pay_term_not_effective'; end if;
  v_wage := greatest(1,round((v_term.amount_yer::numeric/v_term.standard_units_per_period)*v_work.quantity)::bigint);
  insert into public.employee_ledger_entries(store_id,employee_id,movement_type,amount_yer,payable_delta,date_key,work_entry_id,description,idempotency_key,created_by)
  values(p_store_id,v_work.employee_id,'wage_accrual',v_wage,v_wage,v_work.work_date,v_work.id,'استحقاق عمل معتمد',p_accrual_key,auth.uid()) returning id into v_ledger_id;
  update public.employee_work_entries set status='approved',approved_by=auth.uid(),approved_at=now(),updated_at=now() where store_id=p_store_id and id=v_work.id;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
  values(p_store_id,auth.uid(),'employee.work.approved','employeeWorkEntry',v_work.id,jsonb_build_object('ledger_entry_id',v_ledger_id,'amount_yer',v_wage));
  return v_ledger_id;
end $$;

create or replace function public.employee_cloud_post_cash_movement(
  p_store_id uuid,p_employee_id uuid,p_cash_account_id uuid,p_movement_type text,
  p_amount_yer bigint,p_date_key date,p_description text,p_idempotency_key text
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare v_old public.employee_ledger_entries%rowtype; v_id uuid; v_payable bigint:=0; v_advance bigint:=0; v_cash public.cash_accounts%rowtype; v_cash_id uuid;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if p_amount_yer<=0 or p_movement_type not in ('payment','advance_issued') or length(trim(coalesce(p_idempotency_key,''))) not between 8 and 160 then raise exception 'employee_cash_movement_invalid'; end if;
  select * into v_old from public.employee_ledger_entries where store_id=p_store_id and idempotency_key=p_idempotency_key;
  if found then
    if v_old.employee_id<>p_employee_id or v_old.movement_type<>p_movement_type or v_old.amount_yer<>p_amount_yer then raise exception 'idempotency_payload_mismatch'; end if;
    return v_old.id;
  end if;
  perform 1 from public.employees where store_id=p_store_id and id=p_employee_id for update;
  if not found then raise exception 'employee_not_found'; end if;
  select * into v_cash from public.cash_accounts where store_id=p_store_id and id=p_cash_account_id for update;
  if not found then raise exception 'cash_account_not_found'; end if;
  if v_cash.balance<p_amount_yer then raise exception 'insufficient_cash_balance'; end if;
  if p_movement_type='payment' then v_payable:=-p_amount_yer; else v_advance:=p_amount_yer; end if;
  insert into public.employee_ledger_entries(store_id,employee_id,movement_type,amount_yer,payable_delta,advance_balance_delta,date_key,payment_channel,description,idempotency_key,created_by)
  values(p_store_id,p_employee_id,p_movement_type,p_amount_yer,v_payable,v_advance,p_date_key,'cash',coalesce(nullif(trim(p_description),''),'صرف مستحقات موظف'),p_idempotency_key,auth.uid()) returning id into v_id;
  update public.cash_accounts set balance=balance-p_amount_yer,updated_at=now() where store_id=p_store_id and id=p_cash_account_id;
  insert into public.cash_movements(store_id,date_key,movement_type,amount,direction,reference_id,description,idempotency_key,created_by)
  values(p_store_id,p_date_key,'employee_'||p_movement_type,p_amount_yer,'out',v_id,coalesce(nullif(trim(p_description),''),'صرف مستحقات موظف'),p_idempotency_key,auth.uid()) returning id into v_cash_id;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key)
  values(p_store_id,auth.uid(),'employee.cash.'||p_movement_type,'employeeLedgerEntry',v_id,jsonb_build_object('cash_account_id',p_cash_account_id,'cash_movement_id',v_cash_id,'amount_yer',p_amount_yer),p_idempotency_key);
  return v_id;
end $$;

create or replace function public.employee_cloud_bundle(p_store_id uuid)
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public
as $$
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  return jsonb_build_object(
    'employees',coalesce((select jsonb_agg(to_jsonb(e) order by e.full_name) from public.employees e where e.store_id=p_store_id),'[]'::jsonb),
    'pay_terms',coalesce((select jsonb_agg(to_jsonb(t) order by t.employee_id,t.effective_from) from public.employee_pay_terms t where t.store_id=p_store_id),'[]'::jsonb),
    'work_entries',coalesce((select jsonb_agg(to_jsonb(w) order by w.work_date desc) from public.employee_work_entries w where w.store_id=p_store_id),'[]'::jsonb),
    'ledger_entries',coalesce((select jsonb_agg(to_jsonb(l) order by l.date_key desc,l.created_at desc) from public.employee_ledger_entries l where l.store_id=p_store_id),'[]'::jsonb)
  );
end $$;

revoke all on function public.employee_cloud_role_ok(uuid) from public,anon,authenticated;
revoke all on function public.employee_cloud_create(uuid,text,text,text,date,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date) from public,anon,authenticated;
revoke all on function public.employee_cloud_record_work(uuid,uuid,uuid,date,text,integer,text,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_approve_work(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_post_cash_movement(uuid,uuid,uuid,text,bigint,date,text,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_bundle(uuid) from public,anon,authenticated;
grant execute on function public.employee_cloud_role_ok(uuid) to authenticated;
grant execute on function public.employee_cloud_create(uuid,text,text,text,date,text) to authenticated;
grant execute on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date) to authenticated;
grant execute on function public.employee_cloud_record_work(uuid,uuid,uuid,date,text,integer,text,text) to authenticated;
grant execute on function public.employee_cloud_approve_work(uuid,uuid,text) to authenticated;
grant execute on function public.employee_cloud_post_cash_movement(uuid,uuid,uuid,text,bigint,date,text,text) to authenticated;
grant execute on function public.employee_cloud_bundle(uuid) to authenticated;

commit;
notify pgrst,'reload schema';
