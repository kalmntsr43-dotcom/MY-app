-- Phase 15 follow-up: harden helper execution context and index employee foreign keys.
begin;

alter function public.validate_employee_ledger_reversal()
  set search_path = pg_catalog, public;

alter function public.employee_cloud_role_ok(uuid) security invoker;

create index if not exists employees_created_by_idx
  on public.employees(created_by);
create index if not exists employee_pay_terms_created_by_idx
  on public.employee_pay_terms(created_by);
create index if not exists employee_work_entries_approved_by_idx
  on public.employee_work_entries(approved_by);
create index if not exists employee_work_entries_created_by_idx
  on public.employee_work_entries(created_by);
create index if not exists employee_work_entries_store_pay_term_idx
  on public.employee_work_entries(store_id,pay_term_id);
create index if not exists employee_work_entries_store_reversed_by_idx
  on public.employee_work_entries(store_id,reversed_by_entry_id);
create index if not exists employee_ledger_entries_created_by_idx
  on public.employee_ledger_entries(created_by);
create index if not exists employee_ledger_entries_store_related_entry_idx
  on public.employee_ledger_entries(store_id,related_entry_id);

commit;
