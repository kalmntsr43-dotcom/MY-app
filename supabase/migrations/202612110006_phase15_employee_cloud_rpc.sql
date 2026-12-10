-- Phase 15 employee cloud foundation. Safe for both fresh and legacy installations.
-- Creates the employee tables if absent, then adds dedicated owner/manager RPCs.
begin;

create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  full_name text not null check (length(trim(full_name)) between 1 and 160),
  phone text,
  job_title text,
  started_on date,
  status text not null default 'active' check (status in ('active','inactive')),
  notes text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id,id)
);
create index if not exists employees_store_status_idx on public.employees(store_id,status,full_name);

create table if not exists public.employee_pay_terms (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  employee_id uuid not null,
  frequency text not null check (frequency in ('daily','weekly','monthly')),
  amount_yer bigint not null check (amount_yer > 0),
  work_unit text not null check (work_unit in ('day','shift','hour')),
  standard_units_per_period integer not null check (standard_units_per_period > 0),
  effective_from date not null,
  effective_to date,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id,id),
  foreign key (store_id,employee_id) references public.employees(store_id,id) on delete restrict,
  check (effective_to is null or effective_to >= effective_from),
  check (frequency <> 'daily' or standard_units_per_period = 1)
);
create index if not exists employee_pay_terms_employee_idx on public.employee_pay_terms(store_id,employee_id,effective_from desc);

create table if not exists public.employee_work_entries (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  employee_id uuid not null,
  pay_term_id uuid not null,
  work_date date not null,
  work_unit text not null check (work_unit in ('day','shift','hour')),
  quantity integer not null check (quantity > 0),
  status text not null default 'draft' check (status in ('draft','approved','reversed')),
  note text,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  reversed_by_entry_id uuid,
  idempotency_key text not null check (length(trim(idempotency_key)) between 8 and 160),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id,id),
  unique (store_id,idempotency_key),
  foreign key (store_id,employee_id) references public.employees(store_id,id) on delete restrict,
  foreign key (store_id,pay_term_id) references public.employee_pay_terms(store_id,id) on delete restrict,
  foreign key (store_id,reversed_by_entry_id) references public.employee_work_entries(store_id,id) on delete restrict
);
create index if not exists employee_work_entries_employee_date_idx on public.employee_work_entries(store_id,employee_id,work_date desc);

create table if not exists public.employee_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  employee_id uuid not null,
  movement_type text not null check (movement_type in ('wage_accrual','bonus_accrual','advance_issued','payment','deduction','advance_recovery','advance_repayment','reversal')),
  amount_yer bigint not null check (amount_yer > 0),
  payable_delta bigint not null default 0,
  advance_balance_delta bigint not null default 0,
  date_key date not null,
  period_start date,
  period_end date,
  work_entry_id uuid,
  related_entry_id uuid,
  reversal_of_id uuid,
  payment_channel text,
  description text not null check (length(trim(description)) between 1 and 240),
  reason text,
  idempotency_key text not null check (length(trim(idempotency_key)) between 8 and 160),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id,id),
  unique (store_id,idempotency_key),
  unique (store_id,work_entry_id),
  foreign key (store_id,employee_id) references public.employees(store_id,id) on delete restrict,
  foreign key (store_id,work_entry_id) references public.employee_work_entries(store_id,id) on delete restrict,
  foreign key (store_id,related_entry_id) references public.employee_ledger_entries(store_id,id) on delete restrict,
  foreign key (store_id,reversal_of_id) references public.employee_ledger_entries(store_id,id) on delete restrict,
  check ((movement_type = 'reversal' and reversal_of_id is not null and length(trim(coalesce(reason,''))) > 0)
      or (movement_type <> 'reversal' and reversal_of_id is null)),
  check ((movement_type in ('wage_accrual','bonus_accrual') and payable_delta = amount_yer and advance_balance_delta = 0)
      or (movement_type = 'advance_issued' and payable_delta = 0 and advance_balance_delta = amount_yer)
      or (movement_type in ('payment','deduction') and payable_delta = -amount_yer and advance_balance_delta = 0)
      or (movement_type = 'advance_repayment' and payable_delta = 0 and advance_balance_delta = -amount_yer)
      or (movement_type = 'advance_recovery' and payable_delta = -amount_yer and advance_balance_delta = -amount_yer)
      or movement_type = 'reversal')
);
create index if not exists employee_ledger_employee_date_idx on public.employee_ledger_entries(store_id,employee_id,date_key desc,created_at desc);

create unique index if not exists employee_ledger_one_reversal_per_original_idx
  on public.employee_ledger_entries(store_id,reversal_of_id)
  where reversal_of_id is not null;

create or replace function public.validate_employee_ledger_reversal()
returns trigger
language plpgsql
as $function$
declare
  original public.employee_ledger_entries%rowtype;
begin
  if new.movement_type <> 'reversal' then
    return new;
  end if;

  select * into original
  from public.employee_ledger_entries
  where store_id = new.store_id
    and employee_id = new.employee_id
    and id = new.reversal_of_id;

  if not found
     or original.movement_type = 'reversal'
     or new.amount_yer <> original.amount_yer
     or new.payable_delta <> -original.payable_delta
     or new.advance_balance_delta <> -original.advance_balance_delta
     or length(trim(coalesce(new.reason, ''))) = 0 then
    raise exception 'Invalid employee ledger reversal: original, reason, amount or balance deltas do not match';
  end if;

  return new;
end;
$function$;

drop trigger if exists employee_ledger_validate_reversal on public.employee_ledger_entries;
create trigger employee_ledger_validate_reversal
before insert on public.employee_ledger_entries
for each row execute function public.validate_employee_ledger_reversal();



alter table public.cash_movements drop constraint if exists cash_movements_movement_type_check;
alter table public.cash_movements add constraint cash_movements_movement_type_check
  check (movement_type = any (array[
    'sale','purchase','customer_payment','supplier_payment','expense','withdrawal','opening',
    'cash_deposit','sale_return','purchase_return','damage','stock_count','sale_cancel','purchase_cancel',
    'employee_payment','employee_advance_issued','employee_advance_repayment','employee_reversal'
  ]::text[]));

alter table public.employees add column if not exists idempotency_key text;
create unique index if not exists employees_store_idempotency_key_idx on public.employees(store_id,idempotency_key) where idempotency_key is not null;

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
  p_started_on date default null,p_notes text default null,p_idempotency_key text default null
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare v_id uuid; v_existing public.employees%rowtype;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_full_name,''))) not between 1 and 160 or length(trim(coalesce(p_idempotency_key,''))) not between 8 and 160 then raise exception 'employee_name_or_key_invalid'; end if;
  select * into v_existing from public.employees where store_id=p_store_id and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.full_name<>trim(p_full_name) or coalesce(v_existing.phone,'')<>coalesce(nullif(trim(p_phone),''),'') or coalesce(v_existing.job_title,'')<>coalesce(nullif(trim(p_job_title),''),'') or v_existing.started_on is distinct from p_started_on or coalesce(v_existing.notes,'')<>coalesce(nullif(trim(p_notes),''),'') then raise exception 'idempotency_payload_mismatch'; end if;
    return v_existing.id;
  end if;
  insert into public.employees(store_id,full_name,phone,job_title,started_on,notes,idempotency_key,created_by)
  values(p_store_id,trim(p_full_name),nullif(trim(p_phone),''),nullif(trim(p_job_title),''),p_started_on,nullif(trim(p_notes),''),p_idempotency_key,auth.uid())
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
  if exists(select 1 from public.employee_pay_terms where store_id=p_store_id and employee_id=p_employee_id
      and effective_to is not null and effective_from<=p_effective_from and effective_to>=p_effective_from) then
    raise exception 'employee_pay_term_overlap';
  end if;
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
    if v_existing.employee_id<>p_employee_id or v_existing.pay_term_id<>p_pay_term_id or v_existing.work_date<>p_work_date or v_existing.work_unit<>p_work_unit or v_existing.quantity<>p_quantity or coalesce(v_existing.note,'')<>coalesce(nullif(trim(p_note),''),'') then raise exception 'idempotency_payload_mismatch'; end if;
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
    if v_old.employee_id<>p_employee_id or v_old.movement_type<>p_movement_type or v_old.amount_yer<>p_amount_yer or v_old.date_key<>p_date_key or v_old.description<>coalesce(nullif(trim(p_description),''),'صرف مستحقات موظف')
       or exists(select 1 from public.audit_logs a where a.store_id=p_store_id and a.entity_id=v_old.id and a.action='employee.cash.'||p_movement_type and a.details->>'cash_account_id' is distinct from p_cash_account_id::text) then raise exception 'idempotency_payload_mismatch'; end if;
    return v_old.id;
  end if;
  perform 1 from public.employees where store_id=p_store_id and id=p_employee_id for update;
  if not found then raise exception 'employee_not_found'; end if;
  select * into v_cash from public.cash_accounts where store_id=p_store_id and id=p_cash_account_id for update;
  if not found then raise exception 'cash_account_not_found'; end if;
  if v_cash.balance<p_amount_yer then raise exception 'insufficient_cash_balance'; end if;
  if p_movement_type='payment' then
    if (select coalesce(sum(payable_delta),0) from public.employee_ledger_entries where store_id=p_store_id and employee_id=p_employee_id)<p_amount_yer then raise exception 'employee_payable_insufficient'; end if;
    v_payable:=-p_amount_yer;
  else v_advance:=p_amount_yer; end if;
  insert into public.employee_ledger_entries(store_id,employee_id,movement_type,amount_yer,payable_delta,advance_balance_delta,date_key,payment_channel,description,idempotency_key,created_by)
  values(p_store_id,p_employee_id,p_movement_type,p_amount_yer,v_payable,v_advance,p_date_key,'cash',coalesce(nullif(trim(p_description),''),'صرف مستحقات موظف'),p_idempotency_key,auth.uid()) returning id into v_id;
  update public.cash_accounts set balance=balance-p_amount_yer,updated_at=now() where store_id=p_store_id and id=p_cash_account_id;
  insert into public.cash_movements(store_id,date_key,movement_type,amount,direction,reference_id,description,idempotency_key,created_by)
  values(p_store_id,p_date_key,'employee_'||p_movement_type,p_amount_yer,'out',v_id,coalesce(nullif(trim(p_description),''),'صرف مستحقات موظف'),p_idempotency_key,auth.uid()) returning id into v_cash_id;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key)
  values(p_store_id,auth.uid(),'employee.cash.'||p_movement_type,'employeeLedgerEntry',v_id,jsonb_build_object('cash_account_id',p_cash_account_id,'cash_movement_id',v_cash_id,'amount_yer',p_amount_yer),p_idempotency_key);
  return v_id;
end $$;

create or replace function public.employee_cloud_set_status(
  p_store_id uuid,p_employee_id uuid,p_status text
) returns void language plpgsql security definer
set search_path=pg_catalog,public
as $$
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if p_status not in ('active','inactive') then raise exception 'employee_status_invalid'; end if;
  update public.employees set status=p_status,updated_at=now()
   where store_id=p_store_id and id=p_employee_id;
  if not found then raise exception 'employee_not_found'; end if;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details)
  values(p_store_id,auth.uid(),'employee.status.changed','employee',p_employee_id,jsonb_build_object('status',p_status));
end $$;

create or replace function public.employee_cloud_post_adjustment(
  p_store_id uuid,p_employee_id uuid,p_movement_type text,p_amount_yer bigint,
  p_date_key date,p_description text,p_reason text,p_idempotency_key text,
  p_cash_account_id uuid default null
) returns uuid language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare
  v_existing public.employee_ledger_entries%rowtype;
  v_id uuid;
  v_payable bigint:=0;
  v_advance bigint:=0;
  v_current_payable bigint:=0;
  v_current_advance bigint:=0;
  v_cash public.cash_accounts%rowtype;
  v_cash_id uuid;
begin
  if auth.uid() is null or not public.employee_cloud_role_ok(p_store_id) then raise exception 'employee_permission_denied' using errcode='42501'; end if;
  if p_amount_yer<=0 or p_movement_type not in ('bonus_accrual','deduction','advance_recovery','advance_repayment')
     or length(trim(coalesce(p_idempotency_key,''))) not between 8 and 160 then raise exception 'employee_adjustment_invalid'; end if;
  select * into v_existing from public.employee_ledger_entries where store_id=p_store_id and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.employee_id<>p_employee_id or v_existing.movement_type<>p_movement_type or v_existing.amount_yer<>p_amount_yer or v_existing.date_key<>p_date_key
       or v_existing.description<>coalesce(nullif(trim(p_description),''),'تسوية مستحقات موظف') or coalesce(v_existing.reason,'')<>coalesce(nullif(trim(p_reason),''),'')
       or (p_movement_type='advance_repayment' and exists(select 1 from public.audit_logs a where a.store_id=p_store_id and a.entity_id=v_existing.id and a.action='employee.adjustment.advance_repayment' and a.details->>'cash_account_id' is distinct from p_cash_account_id::text)) then raise exception 'idempotency_payload_mismatch'; end if;
    return v_existing.id;
  end if;
  perform 1 from public.employees where store_id=p_store_id and id=p_employee_id for update;
  if not found then raise exception 'employee_not_found'; end if;
  select coalesce(sum(payable_delta),0),coalesce(sum(advance_balance_delta),0)
    into v_current_payable,v_current_advance
    from public.employee_ledger_entries where store_id=p_store_id and employee_id=p_employee_id;
  if p_movement_type='bonus_accrual' then
    v_payable:=p_amount_yer;
  elsif p_movement_type='deduction' then
    if v_current_payable<p_amount_yer then raise exception 'employee_payable_insufficient'; end if;
    v_payable:=-p_amount_yer;
  elsif p_movement_type='advance_recovery' then
    if v_current_payable<p_amount_yer or v_current_advance<p_amount_yer then raise exception 'employee_advance_recovery_exceeds_balance'; end if;
    v_payable:=-p_amount_yer; v_advance:=-p_amount_yer;
  else
    if p_cash_account_id is null or v_current_advance<p_amount_yer then raise exception 'employee_advance_repayment_exceeds_balance'; end if;
    select * into v_cash from public.cash_accounts where store_id=p_store_id and id=p_cash_account_id for update;
    if not found then raise exception 'cash_account_not_found'; end if;
    v_advance:=-p_amount_yer;
  end if;
  insert into public.employee_ledger_entries(store_id,employee_id,movement_type,amount_yer,payable_delta,advance_balance_delta,date_key,payment_channel,description,reason,idempotency_key,created_by)
  values(p_store_id,p_employee_id,p_movement_type,p_amount_yer,v_payable,v_advance,p_date_key,
    case when p_movement_type='advance_repayment' then 'cash' else null end,
    coalesce(nullif(trim(p_description),''),'تسوية مستحقات موظف'),nullif(trim(p_reason),''),p_idempotency_key,auth.uid())
  returning id into v_id;
  if p_movement_type='advance_repayment' then
    update public.cash_accounts set balance=balance+p_amount_yer,updated_at=now()
      where store_id=p_store_id and id=p_cash_account_id;
    insert into public.cash_movements(store_id,date_key,movement_type,amount,direction,reference_id,description,idempotency_key,created_by)
    values(p_store_id,p_date_key,'employee_advance_repayment',p_amount_yer,'in',v_id,
      coalesce(nullif(trim(p_description),''),'إعادة سداد سلفة موظف'),p_idempotency_key,auth.uid())
    returning id into v_cash_id;
  end if;
  insert into public.audit_logs(store_id,actor_user_id,action,entity_type,entity_id,details,idempotency_key)
  values(p_store_id,auth.uid(),'employee.adjustment.'||p_movement_type,'employeeLedgerEntry',v_id,
    jsonb_build_object('amount_yer',p_amount_yer,'cash_movement_id',v_cash_id,'cash_account_id',p_cash_account_id),p_idempotency_key);
  return v_id;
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
  values(p_store_id,p_employee_id,'reversal',v_original.amount_yer,-v_original.payable_delta,-v_original.advance_balance_delta,current_date,
    v_original.id,'عكس حركة موظف',trim(p_reason),v_key,auth.uid()) returning id into v_id;

  if v_cash_direction is not null then
    insert into public.cash_movements(store_id,date_key,movement_type,amount,direction,reference_id,description,idempotency_key,created_by)
    values(p_store_id,current_date,'employee_reversal',v_original.amount_yer,v_cash_direction,v_id,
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
revoke all on function public.employee_cloud_create(uuid,text,text,text,date,text,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date) from public,anon,authenticated;
revoke all on function public.employee_cloud_record_work(uuid,uuid,uuid,date,text,integer,text,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_approve_work(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_post_cash_movement(uuid,uuid,uuid,text,bigint,date,text,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_bundle(uuid) from public,anon,authenticated;
grant execute on function public.employee_cloud_role_ok(uuid) to authenticated;
grant execute on function public.employee_cloud_create(uuid,text,text,text,date,text,text) to authenticated;
grant execute on function public.employee_cloud_set_pay_term(uuid,uuid,text,bigint,text,integer,date) to authenticated;
grant execute on function public.employee_cloud_record_work(uuid,uuid,uuid,date,text,integer,text,text) to authenticated;
grant execute on function public.employee_cloud_approve_work(uuid,uuid,text) to authenticated;
grant execute on function public.employee_cloud_post_cash_movement(uuid,uuid,uuid,text,bigint,date,text,text) to authenticated;
revoke all on function public.employee_cloud_set_status(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.employee_cloud_post_adjustment(uuid,uuid,text,bigint,date,text,text,text,uuid) from public,anon,authenticated;
revoke all on function public.employee_cloud_reverse_movement(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.employee_cloud_set_status(uuid,uuid,text) to authenticated;
grant execute on function public.employee_cloud_post_adjustment(uuid,uuid,text,bigint,date,text,text,text,uuid) to authenticated;
grant execute on function public.employee_cloud_reverse_movement(uuid,uuid,uuid,text) to authenticated;
grant execute on function public.employee_cloud_bundle(uuid) to authenticated;


commit;
notify pgrst,'reload schema';
