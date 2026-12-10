-- Read-only Phase 14 financial RPC and durable-operation inventory.
-- Safe for schema inspection only: no DDL, DML, function calls, or migrations.

select
  n.nspname as schema_name,
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as identity_arguments,
  pg_get_function_result(p.oid) as result_type,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  pg_get_userbyid(p.proowner) as owner,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'post_sale',
    'post_purchase',
    'post_payment',
    'apply_sale_sync_event',
    'apply_purchase_sync_event',
    'apply_payment_sync_event'
  )
order by p.proname, pg_get_function_identity_arguments(p.oid);

select
  c.table_name,
  c.column_name,
  c.data_type,
  c.is_nullable,
  c.column_default
from information_schema.columns c
where c.table_schema = 'public'
  and c.table_name in (
    'sales','sale_lines','purchases','purchase_lines',
    'payments','payment_allocations','debts',
    'stock_movements','cash_movements','cash_accounts',
    'operation_requests','sync_entity_mappings','audit_logs'
  )
order by c.table_name, c.ordinal_position;

select
  tc.table_name,
  tc.constraint_name,
  tc.constraint_type
from information_schema.table_constraints tc
where tc.constraint_schema = 'public'
  and tc.table_name in (
    'operation_requests','sales','purchases','payments',
    'payment_allocations','sync_entity_mappings'
  )
order by tc.table_name, tc.constraint_type, tc.constraint_name;
