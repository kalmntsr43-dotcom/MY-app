-- Phase 9.2 verification — read-only; safe to run repeatedly.
with rls as (
  select c.relname as object_name,
         'RLS'::text as check_type,
         format('enabled=%s; forced=%s', c.relrowsecurity, c.relforcerowsecurity) as details
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r','p')
    and c.relname in (
      'profiles','stores','store_memberships','products','customers','suppliers',
      'sales','sale_lines','purchases','purchase_lines','stock_movements','stock_counts',
      'damages','debts','payments','payment_allocations','cash_accounts','cash_movements',
      'expenses','day_closes','sale_returns','sale_return_lines','purchase_returns',
      'purchase_return_lines','operation_requests','audit_logs','suspended_carts'
    )
),
policies as (
  select tablename as object_name,
         'POLICY'::text as check_type,
         format('%s | %s | roles=%s | using=%s | check=%s',
           policyname, cmd, roles::text, coalesce(qual,'-'), coalesce(with_check,'-')) as details
  from pg_policies
  where schemaname = 'public'
    and tablename in (
      'profiles','stores','store_memberships','products','customers','suppliers',
      'sales','sale_lines','purchases','purchase_lines','stock_movements','stock_counts',
      'damages','debts','payments','payment_allocations','cash_accounts','cash_movements',
      'expenses','day_closes','sale_returns','sale_return_lines','purchase_returns',
      'purchase_return_lines','operation_requests','audit_logs','suspended_carts'
    )
),
grants as (
  select table_name as object_name,
         'AUTHENTICATED_GRANT'::text as check_type,
         string_agg(privilege_type, ', ' order by privilege_type) as details
  from information_schema.role_table_grants
  where table_schema = 'public'
    and grantee = 'authenticated'
    and table_name in (
      'profiles','stores','store_memberships','products','customers','suppliers',
      'sales','sale_lines','purchases','purchase_lines','stock_movements','stock_counts',
      'damages','debts','payments','payment_allocations','cash_accounts','cash_movements',
      'expenses','day_closes','sale_returns','sale_return_lines','purchase_returns',
      'purchase_return_lines','operation_requests','audit_logs','suspended_carts'
    )
  group by table_name
)
select * from rls
union all
select * from policies
union all
select * from grants
order by object_name, check_type, details;
