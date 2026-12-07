# Supabase database preparation — read-only audit first

Status: preparation only. This file does not create, alter, truncate, or delete database objects.
Target architecture: Supabase/Postgres is the canonical server source of truth; Dexie is the offline cache/queue. All money and stock mutations must be server-atomic and idempotent.

## Important current facts

- The active application currently stores shop data locally; Supabase is currently used by the device access gate.
- The current access gate reads `app_access` by a client-generated device ID and attempts to insert a pending row from the browser. This is not a sufficient identity or authorization boundary for a multi-tenant SaaS.
- The app's domain model and Dexie stores include: stores, products, customers, suppliers, sales, purchases, debts, payments, payment allocations, cash accounts, cash movements, expenses, operation logs, sale returns, purchase returns, damages, audit records, suspended carts, stock movements, stock counts, and day closes.
- Do not expose a Supabase service-role key in the browser. Do not treat a device ID or client-supplied store_id as proof of membership.
- Do not run any CREATE/ALTER/DROP/DELETE/UPDATE statements from this preparation file.

## Read-only SQL audit commands

Run these in Supabase SQL Editor only when ready to inspect the existing project. They are SELECT-only and safe to run repeatedly. Save the complete results for schema review; redact personal data if any appears.

### 1. Existing public tables and columns

```sql
select
  table_schema,
  table_name,
  ordinal_position,
  column_name,
  data_type,
  udt_name,
  is_nullable,
  column_default
from information_schema.columns
where table_schema = 'public'
order by table_name, ordinal_position;
```

### 2. Primary keys, foreign keys, unique and check constraints

```sql
select
  tc.table_name,
  tc.constraint_name,
  tc.constraint_type,
  kcu.column_name,
  ccu.table_name as foreign_table_name,
  ccu.column_name as foreign_column_name,
  check_constraints.check_clause
from information_schema.table_constraints tc
left join information_schema.key_column_usage kcu
  on tc.constraint_schema = kcu.constraint_schema
 and tc.constraint_name = kcu.constraint_name
left join information_schema.constraint_column_usage ccu
  on tc.constraint_schema = ccu.constraint_schema
 and tc.constraint_name = ccu.constraint_name
left join information_schema.check_constraints
  on tc.constraint_schema = check_constraints.constraint_schema
 and tc.constraint_name = check_constraints.constraint_name
where tc.table_schema = 'public'
order by tc.table_name, tc.constraint_type, tc.constraint_name, kcu.ordinal_position;
```

### 3. RLS status for public tables

```sql
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
order by c.relname;
```

### 4. Existing RLS policies

```sql
select
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
from pg_policies
where schemaname = 'public'
order by tablename, policyname;
```

### 5. Indexes

```sql
select
  schemaname,
  tablename,
  indexname,
  indexdef
from pg_indexes
where schemaname = 'public'
order by tablename, indexname;
```

### 6. Public functions and triggers

```sql
select
  n.nspname as schema_name,
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as arguments,
  pg_get_function_result(p.oid) as result_type,
  p.prosecdef as security_definer,
  p.proconfig as configuration
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by p.proname;
```

```sql
select
  event_object_table as table_name,
  trigger_name,
  action_timing,
  event_manipulation,
  action_statement
from information_schema.triggers
where trigger_schema = 'public'
order by event_object_table, trigger_name;
```

## Target entity map (design inventory, not yet executable DDL)

### Identity and tenant isolation
- `profiles`: authenticated user profile keyed to `auth.users`.
- `stores`: one business/shop tenant.
- `store_memberships`: user-to-store membership and role (owner, manager, cashier).
- `app_access`: device/subscription entitlement only; it must not grant access to shop records by itself. Its current device-ID-only model needs redesign before commercial launch.

### Catalog and counterparties
- `products`: store-owned products, unit/barcode definitions, prices and reorder settings.
- `customers`, `suppliers`: store-owned counterparties.

### Sales and purchases
- `sales`, `sale_lines`.
- `purchases`, `purchase_lines`.
- Snapshot price, quantity unit/conversion, and cost data on each line so later product edits do not rewrite history.

### Inventory ledger
- `stock_movements`: append-only signed quantity and cost movements.
- `stock_counts`: stock-count observations and reconciliations.
- `damages`: damage records linked to their stock movement and audit event.

### Debt and payments
- `debts`: original and remaining balance, party, source document.
- `payments`, `payment_allocations`: settlement events and deterministic allocation to debts.

### Cash and expenses
- `cash_accounts`, `cash_movements`, `expenses`, `day_closes`.
- Opening balances must remain distinct from period operating inflows/outflows.

### Returns, audit and idempotency
- `sale_returns`, `sale_return_lines`.
- `purchase_returns`, `purchase_return_lines`.
- `operation_requests` or equivalent unique idempotency ledger scoped to store and operation.
- `audit_logs`: append-only record of sensitive actions and reversals.
- `suspended_carts`: operational drafts; not financial ledger entries.

## Rules the final migration must enforce

1. Every tenant-owned row has a non-null `store_id`, foreign keys and indexes.
2. RLS is enabled and forced where appropriate; policies verify `auth.uid()` through `store_memberships`, not a client-supplied tenant ID alone.
3. No public anonymous insert/update path for commercial data. The device access gate must be separated from data authorization.
4. Money is integer Yemeni rials (no floating-point currency); quantities use a deliberate numeric precision appropriate for piece/gram inventory.
5. Sales, purchases, payments, returns, damage, stock count and day close execute in trusted database transactions/RPCs.
6. Each mutating request has a store-scoped idempotency key and unique constraint; retries must not duplicate money or stock changes.
7. Financial and stock ledgers are append-only. Corrections use reversal/return/adjustment records with audit reasons, not destructive edits.
8. Database functions use a fixed safe search_path, explicit authorization checks and least privilege. No service-role secret in client code.
9. Add automated tests for cross-tenant denial, duplicate requests, concurrent stock depletion, partial payments, returns, rollback and exact reconciliation.
10. The final schema and RPC signatures must be checked against the finished application workflows before execution.

## Execution gate

Do not create or alter the live Supabase schema yet. First review the read-only audit output and finalize the ER model. The executable migration will be produced in the database/security phase, tested against an isolated development Supabase project, then applied to the intended project only after a verified backup and explicit owner approval.
