-- Phase 6: isolated employee profiles, work agreements and append-only payroll ledger.
-- This migration is committed to the feature branch only; it is NOT applied to Supabase here.
begin;

create table public.employees (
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
create index employees_store_status_idx on public.employees(store_id,status,full_name);

create table public.employee_pay_terms (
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
create index employee_pay_terms_employee_idx on public.employee_pay_terms(store_id,employee_id,effective_from desc);

create table public.employee_work_entries (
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
create index employee_work_entries_employee_date_idx on public.employee_work_entries(store_id,employee_id,work_date desc);

create table public.employee_ledger_entries (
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
create index employee_ledger_employee_date_idx on public.employee_ledger_entries(store_id,employee_id,date_key desc,created_at desc);

create unique index employee_ledger_one_reversal_per_original_idx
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

create trigger employee_ledger_validate_reversal
before insert on public.employee_ledger_entries
for each row execute function public.validate_employee_ledger_reversal();


alter table public.employees enable row level security;
alter table public.employee_pay_terms enable row level security;
alter table public.employee_work_entries enable row level security;
alter table public.employee_ledger_entries enable row level security;

create policy employee_owner_read on public.employees for select to authenticated
using (public.current_store_role(store_id) = 'owner');
create policy employee_owner_insert on public.employees for insert to authenticated
with check (public.current_store_role(store_id) = 'owner' and created_by = auth.uid());
create policy employee_owner_update on public.employees for update to authenticated
using (public.current_store_role(store_id) = 'owner')
with check (public.current_store_role(store_id) = 'owner');

create policy employee_pay_terms_owner_read on public.employee_pay_terms for select to authenticated
using (public.current_store_role(store_id) = 'owner');
create policy employee_work_owner_read on public.employee_work_entries for select to authenticated
using (public.current_store_role(store_id) = 'owner');
create policy employee_ledger_owner_read on public.employee_ledger_entries for select to authenticated
using (public.current_store_role(store_id) = 'owner');

revoke all on public.employees,public.employee_pay_terms,public.employee_work_entries,public.employee_ledger_entries from anon;
revoke insert,update,delete,truncate,references,trigger on public.employee_pay_terms,public.employee_work_entries,public.employee_ledger_entries from authenticated;
grant select,insert,update on public.employees to authenticated;
grant select on public.employee_pay_terms,public.employee_work_entries,public.employee_ledger_entries to authenticated;

-- Direct client writes to pay agreements/work/ledger are intentionally denied.
-- Trusted atomic RPC workflows and sync integration are a separate release gate.
commit;
notify pgrst, 'reload schema';
