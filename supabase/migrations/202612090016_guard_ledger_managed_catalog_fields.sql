-- Phase 10.21: prevent direct catalog writes from bypassing append-only ledgers.
-- Trusted SECURITY DEFINER sync/RPC workflows remain able to update these fields.
-- Direct authenticated API writes may edit descriptive catalog fields only.

begin;

create or replace function public.guard_ledger_managed_catalog_fields()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  -- SECURITY DEFINER RPCs execute with their owner role; browser/API writes execute
  -- as authenticated and must use the ledger-aware RPC instead.
  if current_user in ('authenticated', 'anon') then
    if tg_table_name = 'products' then
      if tg_op = 'INSERT' then
        if coalesce(new.quantity, 0) <> 0 or coalesce(new.stock_value, 0) <> 0 then
          raise exception 'product_opening_stock_requires_ledger_rpc'
            using errcode = '42501';
        end if;
      elsif tg_op = 'UPDATE' then
        if new.quantity is distinct from old.quantity
           or new.stock_value is distinct from old.stock_value
           or new.last_known_cost is distinct from old.last_known_cost then
          raise exception 'product_stock_changes_require_ledger_rpc'
            using errcode = '42501';
        end if;
      end if;
    elsif tg_table_name = 'customers' then
      if tg_op = 'INSERT' and coalesce(new.balance, 0) <> 0 then
        raise exception 'customer_opening_balance_requires_ledger_rpc'
          using errcode = '42501';
      elsif tg_op = 'UPDATE' and new.balance is distinct from old.balance then
        raise exception 'customer_balance_changes_require_ledger_rpc'
          using errcode = '42501';
      end if;
    elsif tg_table_name = 'suppliers' then
      if tg_op = 'INSERT' and coalesce(new.balance, 0) <> 0 then
        raise exception 'supplier_opening_balance_requires_ledger_rpc'
          using errcode = '42501';
      elsif tg_op = 'UPDATE' and new.balance is distinct from old.balance then
        raise exception 'supplier_balance_changes_require_ledger_rpc'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists guard_products_ledger_fields on public.products;
create trigger guard_products_ledger_fields
before insert or update on public.products
for each row execute function public.guard_ledger_managed_catalog_fields();

drop trigger if exists guard_customers_ledger_fields on public.customers;
create trigger guard_customers_ledger_fields
before insert or update on public.customers
for each row execute function public.guard_ledger_managed_catalog_fields();

drop trigger if exists guard_suppliers_ledger_fields on public.suppliers;
create trigger guard_suppliers_ledger_fields
before insert or update on public.suppliers
for each row execute function public.guard_ledger_managed_catalog_fields();

revoke all on function public.guard_ledger_managed_catalog_fields() from public, anon, authenticated;

commit;
