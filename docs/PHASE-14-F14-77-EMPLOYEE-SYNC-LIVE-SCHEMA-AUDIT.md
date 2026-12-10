# F14-77 — Employee sync live-schema and client-path audit

**Date:** 2026-12-10  
**Baseline:** master `d115a9ab9ee97d3a8efd8d87bd0971b670e73eac`  
**Related:** F14-74 readiness audit; F14-76 vertical-slice contract  
**Scope:** read-only inspection of the linked Supabase project and current client implementation.

## 1. Executive result

Employee records exist in the local Dexie domain, but employee cloud synchronization is not implemented. The live Supabase project currently has no employee tables, no employee feed capture, no employee snapshot projection, and no employee command RPCs.

The active Outbox worker intentionally does not support employee event types. This is the correct fail-closed behavior today: adding employee producers or adding names to the worker allowlist alone would be unsafe and could block the store's normal pull cycle.

**Disposition: keep employee cloud writes disabled. No production schema was changed by this audit.**

## 2. Live Supabase facts (read-only)

Project: `yazhaltlreodwbyeclus`, database PostgreSQL 17.12, project status `ACTIVE_HEALTHY`.

At audit time the cleanup left:
- `public.stores`: 0 rows.
- `public.store_memberships`: 0 rows.
- No public table whose name contains `employee`.
- Existing sync receipts, mappings, feed, snapshots, state, and transaction infrastructure remain present.

### 2.1 Receipt contract is not employee-ready

The live `public.sync_event_receipts` table has:
- Unique `(store_id, event_key)`.
- `event_type`, `entity_type`, local/remote IDs, result JSON, request hash, actor, timestamp.
- Entity-type CHECK currently permits only `product`, `customer`, `supplier`, `debt`, `cashAccount`, and `productVariant`.

### 2.2 Mapping contract is not employee-ready

The live `public.sync_entity_mappings` table has unique `(store_id, entity_type, local_entity_id)`. Its entity-type CHECK currently permits existing catalog/transaction entities through `productVariant`, but not:
- `employee`
- `employeePayTerm`
- `employeeWorkEntry`
- `employeeLedgerEntry`

Both CHECK constraints must be expanded in a guarded migration. The migration must inspect existing distinct values first and abort on unknown values; it must not blindly replace constraints.

### 2.3 Feed capture is not employee-ready

Live `public.capture_store_sync_change()` maps the currently supported table names explicitly. It has no employee table mappings. A new employee trigger without updating this function would fail with `sync_change_table_not_supported`.

The existing feed uses one store revision per database transaction and a sequence number for multiple changes in that transaction. Employee command RPCs must commit their related rows atomically so feed consumers cannot observe partial payroll state.

### 2.4 Snapshot projection is not employee-ready

Live `public.begin_store_snapshot(uuid,text)` explicitly unions the supported store tables into `store_sync_snapshot_rows`. It currently has no employee entities. All four employee tables must be added to the same snapshot transaction and hydration contract.

### 2.5 Existing authorization building blocks

Live `store_memberships.role` allows `owner`, `manager`, and `cashier`; status allows `active`, `invited`, and `suspended`. Existing helper functions include `is_store_member`, `is_store_manager_or_owner`, and `current_store_role`. Employee management RPCs should use the established owner/manager authorization helper, not client-supplied role claims. Employee read permissions must be separately specified and tested.

### 2.6 Security posture for new RPCs

Existing privileged sync RPCs commonly use `SECURITY DEFINER` with a pinned `search_path = pg_catalog, public`, and check `auth.uid()` plus store membership/role inside the function. Employee RPCs must follow the same explicit defense-in-depth checks, have narrowly scoped EXECUTE grants, and be audited individually. Do not bulk-change grants on existing functions.

## 3. Client implementation facts

### 3.1 Local schema already exists

`src/data/db.ts` Dexie version 8 creates:
- `employees`
- `employeePayTerms`
- `employeeWorkEntries`
- `employeeLedgerEntries`

The local `SyncEntityType` union already contains all four employee entity names. This is only a TypeScript type declaration; it does not mean server mapping/feed/dispatch exists.

### 3.2 Employee writes are local-only

Inspection of `src/domain/employeeLedger.ts` confirms:
- `createEmployee`: direct local add; no Outbox event.
- `setEmployeeStatus`: direct local update; no Outbox event.
- `createPayTerm`: local Dexie transaction; no Outbox event.
- `closePayTerm`: read/update without a multi-table transaction; no Outbox event.
- `recordWork`: direct local add; no Outbox event.
- `approveWork`: local transaction creates a ledger accrual and marks work approved; sets `approvedBy: 'owner-local'`; no server approval or Outbox event.
- `postEmployeeMovement`: local transaction only.
- `reverseEmployeeMovement`: local transaction only.

The client-side checks are useful for immediate UX but cannot enforce cross-device payroll invariants. In particular, server-side balance locking and one-accrual/one-reversal constraints are mandatory.

### 3.3 Outbox worker deliberately excludes employees

`src/data/db.ts` `SyncEventType` has no employee event names.

`src/data/syncWorker.ts` `SUPPORTED_EVENTS` has no employee events and `expectedEntityType()` has no employee event cases. This must remain unchanged until matching RPCs and response mapping are implemented.

`src/data/syncDependencies.ts` has no employee dependency cases. `src/data/syncOutbox.ts` exposes a top-level enqueue helper that starts its own transaction; employee domain changes need a transaction-scoped insert primitive so the local mutation and Outbox event share the same Dexie transaction.

### 3.4 Pull path gap

The server feed function, snapshot query, and client entity hydration need matching employee support. Updating only the push worker is incomplete. The full slice must ensure employee push succeeds and the same sync cycle can still pull all revisions, including server-generated ledger effects and identity mappings.

## 4. Required migration design before implementation

One forward-only migration should:
1. Create the four employee tables with composite store/entity consistency constraints and indexes.
2. Enable RLS on all four tables and define explicit role-aware policies; do not expose direct payroll writes.
3. Add append-only enforcement for ledger rows.
4. Add guarded CHECK expansion for receipt and mapping entity types.
5. Extend `capture_store_sync_change()` mapping and attach triggers to all four employee tables.
6. Extend `begin_store_snapshot()` with all four employee projections.
7. Add command RPCs with authenticated actor checks, owner/manager authorization, deterministic lock order, normalized request hashing, durable receipts, mappings, audit rows, and atomic results.
8. Add narrowly scoped grants and verify function privileges.
9. Add SQL integration tests for tenant isolation, role matrix, idempotency, concurrent approvals, concurrent balance movements, reversal uniqueness, and feed/snapshot completeness.

Do not add a production migration or alter live migration history as part of this audit. The repo migration chain has passed fresh-database replay in CI, but the live migration ledger still has a separate historical reconciliation task.

## 5. Required client implementation sequence

1. Extract a transaction-scoped Outbox insert helper without changing existing enqueue semantics.
2. Define versioned employee payload schemas and event constants.
3. Add employee dependencies and identity mappings.
4. Implement server dispatch and strict RPC response validation.
5. Refactor every employee mutation to atomically persist local rows plus its Outbox event.
6. Apply server-generated identity mappings and ledger rows without creating duplicate local effects.
7. Add snapshot/feed hydration for all employee types.
8. Test recovery after a server commit with a lost response and exact replay.
9. Test two-device convergence with the ordinary store sync cycle.

## 6. CI status at audit time

F14-76 PR workflow `48597218484`:
- `validate`: passed (tests, lint, production build).
- `database-integration`: still running its empty-database migration replay at the latest poll.

Do not describe this run as fully green until the database-integration job completes successfully.

## 7. Production and release gate

- No employee tables exist in live Supabase at audit time.
- No employee SQL was applied.
- No employee Outbox producers or worker allowlist entries were enabled.
- No Vercel deployment was made.
- No migration ledger rows were edited.

**Release decision: employee cloud sync remains disabled until the full server/client vertical slice and two-device acceptance suite pass.**
