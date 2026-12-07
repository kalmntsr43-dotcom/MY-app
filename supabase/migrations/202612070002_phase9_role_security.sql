-- Phase 9.2: least-privilege access controls for the commercial schema.
-- Apply after 202612070001_phase9_database_foundation.sql.
-- This migration does not touch legacy app_access/movements or delete business data.
-- Direct writes to financial/inventory ledgers are intentionally blocked until
-- trusted, atomic RPC workflows are added in the next database phase.

begin;

create or replace function public.is_store_manager_or_owner(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.current_store_role(p_store_id) in ('owner', 'manager'), false);
$$;

revoke all on function public.is_store_manager_or_owner(uuid) from public, anon;
grant execute on function public.is_store_manager_or_owner(uuid) to authenticated;

-- Remove the broad FOR ALL policy created by phase 9.1.
do $$
declare
  t text;
begin
  foreach t in array array[
    'products','customers','suppliers','sales','sale_lines','purchases','purchase_lines',
    'stock_movements','stock_counts','damages','debts','payments','payment_allocations',
    'cash_accounts','cash_movements','expenses','day_closes','sale_returns','sale_return_lines',
    'purchase_returns','purchase_return_lines','operation_requests','audit_logs','suspended_carts'
  ]
  loop
    execute format('drop policy if exists tenant_member_access on public.%I', t);
  end loop;
end $$;

-- Every active store member may read operational data, subject to tenant isolation.
do $$
declare
  t text;
begin
  foreach t in array array[
    'products','customers','suppliers','sales','sale_lines','purchases','purchase_lines',
    'stock_movements','stock_counts','damages','debts','payments','payment_allocations',
    'cash_accounts','cash_movements','expenses','day_closes','sale_returns','sale_return_lines',
    'purchase_returns','purchase_return_lines','suspended_carts'
  ]
  loop
    execute format('drop policy if exists tenant_member_read on public.%I', t);
    execute format(
      'create policy tenant_member_read on public.%I for select to authenticated using (public.is_store_member(store_id))',
      t
    );
  end loop;
end $$;

-- Audit and idempotency internals are visible only to owners and managers.
drop policy if exists tenant_member_read on public.operation_requests;
create policy tenant_manager_read on public.operation_requests
for select to authenticated
using (public.is_store_manager_or_owner(store_id));

drop policy if exists tenant_member_read on public.audit_logs;
create policy tenant_manager_read on public.audit_logs
for select to authenticated
using (public.is_store_manager_or_owner(store_id));

-- Catalog writes: owner/manager only. Cashiers receive read-only catalog access.
drop policy if exists catalog_manager_insert on public.products;
create policy catalog_manager_insert on public.products
for insert to authenticated
with check (public.is_store_manager_or_owner(store_id));
drop policy if exists catalog_manager_update on public.products;
create policy catalog_manager_update on public.products
for update to authenticated
using (public.is_store_manager_or_owner(store_id))
with check (public.is_store_manager_or_owner(store_id));

drop policy if exists customers_manager_insert on public.customers;
create policy customers_manager_insert on public.customers
for insert to authenticated
with check (public.is_store_manager_or_owner(store_id));
drop policy if exists customers_manager_update on public.customers;
create policy customers_manager_update on public.customers
for update to authenticated
using (public.is_store_manager_or_owner(store_id))
with check (public.is_store_manager_or_owner(store_id));

drop policy if exists suppliers_manager_insert on public.suppliers;
create policy suppliers_manager_insert on public.suppliers
for insert to authenticated
with check (public.is_store_manager_or_owner(store_id));
drop policy if exists suppliers_manager_update on public.suppliers;
create policy suppliers_manager_update on public.suppliers
for update to authenticated
using (public.is_store_manager_or_owner(store_id))
with check (public.is_store_manager_or_owner(store_id));

-- Suspended carts are temporary operational drafts; any active member may manage them.
drop policy if exists suspended_carts_member_insert on public.suspended_carts;
create policy suspended_carts_member_insert on public.suspended_carts
for insert to authenticated
with check (public.is_store_member(store_id));
drop policy if exists suspended_carts_member_update on public.suspended_carts;
create policy suspended_carts_member_update on public.suspended_carts
for update to authenticated
using (public.is_store_member(store_id))
with check (public.is_store_member(store_id));
drop policy if exists suspended_carts_member_delete on public.suspended_carts;
create policy suspended_carts_member_delete on public.suspended_carts
for delete to authenticated
using (public.is_store_member(store_id));

-- Reset authenticated table privileges to a deliberate allow-list.
revoke insert, update, delete, truncate, references, trigger
on public.profiles, public.stores, public.store_memberships,
   public.products, public.customers, public.suppliers,
   public.sales, public.sale_lines, public.purchases, public.purchase_lines,
   public.stock_movements, public.stock_counts, public.damages,
   public.debts, public.payments, public.payment_allocations,
   public.cash_accounts, public.cash_movements, public.expenses, public.day_closes,
   public.sale_returns, public.sale_return_lines, public.purchase_returns,
   public.purchase_return_lines, public.operation_requests, public.audit_logs,
   public.suspended_carts
from authenticated;

-- Profile is self-service only; store and membership rules remain enforced by RLS.
grant select, insert, update on public.profiles to authenticated;

-- Store creation and owner-controlled updates.
grant select, insert, update on public.stores to authenticated;

-- Membership administration: only an existing owner can invite/manage other users.
-- The store owner's own membership is created by the stores trigger and cannot be
-- inserted, reassigned, demoted, or deleted through the client.
drop policy if exists memberships_read_self_or_owner on public.store_memberships;
create policy memberships_read_self_or_owner on public.store_memberships
for select to authenticated
using (user_id = auth.uid() or public.current_store_role(store_id) = 'owner');

drop policy if exists memberships_owner_manage on public.store_memberships;
create policy memberships_owner_insert_others on public.store_memberships
for insert to authenticated
with check (
  public.current_store_role(store_id) = 'owner'
  and user_id <> auth.uid()
  and role in ('manager','cashier')
);

create policy memberships_owner_update_others on public.store_memberships
for update to authenticated
using (
  public.current_store_role(store_id) = 'owner'
  and user_id <> auth.uid()
  and role <> 'owner'
)
with check (
  public.current_store_role(store_id) = 'owner'
  and user_id <> auth.uid()
  and role in ('manager','cashier')
);

create policy memberships_owner_delete_others on public.store_memberships
for delete to authenticated
using (
  public.current_store_role(store_id) = 'owner'
  and user_id <> auth.uid()
  and role <> 'owner'
);

grant select, insert, update, delete on public.store_memberships to authenticated;

-- Catalog: managers/owners can add and edit; no direct hard-delete.
grant select, insert, update on public.products, public.customers, public.suppliers to authenticated;

-- All commercial ledgers remain read-only through the client until RPCs exist.
grant select on
  public.sales, public.sale_lines, public.purchases, public.purchase_lines,
  public.stock_movements, public.stock_counts, public.damages,
  public.debts, public.payments, public.payment_allocations,
  public.cash_accounts, public.cash_movements, public.expenses, public.day_closes,
  public.sale_returns, public.sale_return_lines, public.purchase_returns,
  public.purchase_return_lines, public.operation_requests, public.audit_logs
to authenticated;

-- Temporary carts are the only non-catalog operational rows directly mutable by members.
grant select, insert, update, delete on public.suspended_carts to authenticated;

-- Ensure the new helper and all commercial tables remain unavailable to anon.
revoke all on function public.is_store_manager_or_owner(uuid) from anon;
revoke all on
  public.profiles, public.stores, public.store_memberships,
  public.products, public.customers, public.suppliers,
  public.sales, public.sale_lines, public.purchases, public.purchase_lines,
  public.stock_movements, public.stock_counts, public.damages,
  public.debts, public.payments, public.payment_allocations,
  public.cash_accounts, public.cash_movements, public.expenses, public.day_closes,
  public.sale_returns, public.sale_return_lines, public.purchase_returns,
  public.purchase_return_lines, public.operation_requests, public.audit_logs,
  public.suspended_carts
from anon;

commit;
