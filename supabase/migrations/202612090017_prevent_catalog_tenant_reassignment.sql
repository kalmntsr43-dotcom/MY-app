-- Phase 10.22: keep catalog records permanently bound to their original tenant.
-- Prevents a manager who belongs to multiple stores from moving records across them.
-- Trusted server-side RPCs cannot change these identity columns either.

begin;

create or replace function public.prevent_catalog_tenant_reassignment()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.id is distinct from old.id
     or new.store_id is distinct from old.store_id then
    raise exception 'catalog_tenant_identity_is_immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_product_tenant_reassignment on public.products;
create trigger prevent_product_tenant_reassignment
before update on public.products
for each row execute function public.prevent_catalog_tenant_reassignment();

drop trigger if exists prevent_customer_tenant_reassignment on public.customers;
create trigger prevent_customer_tenant_reassignment
before update on public.customers
for each row execute function public.prevent_catalog_tenant_reassignment();

drop trigger if exists prevent_supplier_tenant_reassignment on public.suppliers;
create trigger prevent_supplier_tenant_reassignment
before update on public.suppliers
for each row execute function public.prevent_catalog_tenant_reassignment();

revoke all on function public.prevent_catalog_tenant_reassignment() from public, anon, authenticated;

commit;
