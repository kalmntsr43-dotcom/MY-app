# F14-76 — Employee cloud-sync vertical-slice implementation contract

**Status: IMPLEMENTATION CONTRACT / EMPLOYEE CLOUD SYNC STILL DISABLED**  
**Date:** 2026-12-10  
**Master baseline:** `d115a9ab9ee97d3a8efd8d87bd0971b670e73eac`  
**Validated workflow:** `48596447398` — both `validate` and `database-integration` completed successfully.

## 1. Why this contract exists

F14-74 established that employee writes are currently local Dexie writes and do not enqueue Outbox events. It also established that an unsupported queued event can prevent `processStoreSync()` from reaching the pull phase. Therefore employee cloud sync must be released as one compatible vertical slice. This document fixes the minimum cross-layer contract before any event producer is enabled.

The current local domain entities are:
- `Employee`
- `EmployeePayTerm`
- `EmployeeWorkEntry`
- `EmployeeLedgerEntry`

Their source definitions are in `src/domain/types.ts`; local domain operations are in `src/domain/employeeLedger.ts`.

## 2. Release boundary

No employee event type may be added to the active Outbox allowlist and no employee producer may write to `syncOutbox` until all of the following ship together:
1. Production-ready employee tables, constraints, tenant authorization, and RLS.
2. Server-side idempotent command RPCs and durable receipts.
3. Feed capture and full snapshot projection for all employee entity types.
4. Local entity mapping support for every server-created row.
5. Dependency extraction and server dispatch for every released event type.
6. Atomic Dexie business mutation + Outbox insertion.
7. Recovery, timeout-after-commit, duplicate, and two-device acceptance tests.

An intermediate client-only release is expressly prohibited because an unknown event can block the store's pull cycle.

## 3. Proposed canonical cloud entities

Use tenant-scoped UUID rows with immutable identity and server timestamps. The final SQL migration must be forward-only and must not mutate old migration history.

### 3.1 `public.employees`

Required columns:
- `id uuid primary key default gen_random_uuid()`
- `store_id uuid not null references public.stores(id) on delete cascade`
- `full_name text not null` with trimmed non-empty and bounded length
- `phone text null`
- `job_title text null`
- `started_on date null`
- `status text not null check (status in ('active','inactive'))`
- `notes text null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`

Index by `(store_id, status, full_name)`. All reads and writes must be scoped by the authenticated user's active store membership. Do not expose direct client writes.

### 3.2 `public.employee_pay_terms`

Required columns:
- `id uuid primary key default gen_random_uuid()`
- `store_id uuid not null references public.stores(id) on delete cascade`
- `employee_id uuid not null references public.employees(id)`
- `frequency text not null check (frequency in ('daily','weekly','monthly'))`
- `amount_yer bigint not null check (amount_yer > 0)`
- `work_unit text not null check (work_unit in ('day','shift','hour'))`
- `standard_units_per_period integer not null check (standard_units_per_period > 0)`
- `effective_from date not null`
- `effective_to date null`
- timestamps

Require employee/store consistency through a composite unique key and composite foreign key (or an equivalent trigger-backed invariant). Reject inverted ranges and overlapping effective intervals for one employee. Serialize changes by locking the employee row in the RPC, not by relying only on client validation.

### 3.3 `public.employee_work_entries`

Required columns:
- `id uuid primary key default gen_random_uuid()`
- `store_id uuid not null references public.stores(id) on delete cascade`
- `employee_id uuid not null references public.employees(id)`
- `pay_term_id uuid not null references public.employee_pay_terms(id)`
- `work_date date not null`
- `work_unit text not null check (work_unit in ('day','shift','hour'))`
- `quantity integer not null check (quantity > 0)`
- `status text not null check (status in ('draft','approved','reversed'))`
- `note text null`
- `approved_by uuid null`
- `approved_at timestamptz null`
- `reversed_by_entry_id uuid null`
- `idempotency_key text not null`
- timestamps

Require unique `(store_id, idempotency_key)`. Validate that the employee and pay term belong to the same store and employee, that the work unit matches, and that the work date falls inside the effective pay-term range. Approval must be a server command, not a client status update.

### 3.4 `public.employee_ledger_entries`

Required columns:
- `id uuid primary key default gen_random_uuid()`
- `store_id uuid not null references public.stores(id) on delete cascade`
- `employee_id uuid not null references public.employees(id)`
- `movement_type text not null check (movement_type in ('wage_accrual','bonus_accrual','advance_issued','payment','deduction','advance_recovery','advance_repayment','reversal'))`
- `amount_yer bigint not null check (amount_yer > 0)`
- `payable_delta bigint not null`
- `advance_balance_delta bigint not null`
- `date_key date not null`
- `period_start date null`
- `period_end date null`
- `work_entry_id uuid null`
- `related_entry_id uuid null`
- `reversal_of_id uuid null`
- `payment_channel text null`
- `description text not null`
- `reason text null`
- `idempotency_key text not null`
- timestamps

Require unique `(store_id, idempotency_key)`, a single accrual per work entry, and a single reversal per original entry. Ledger rows are append-only: no update/delete path for authenticated clients. Compute signed deltas on the server after locking the employee row and checking current balances. A reversal is a new row; never mutate the original amount or deltas.

## 4. Command RPC and receipt contract

Use one durable receipt per store and client event key. Reuse the established receipt semantics in `public.sync_event_receipts` only after a preflight proves the existing constraint and columns can represent employee command families without weakening existing entity checks.

Every RPC must:
- Require `auth.uid()`, active account access, store membership, and owner/manager role for employee/payroll management.
- Validate every UUID, enum, date, integer amount, payload version, and bounded text field.
- Acquire locks in a documented deterministic order: event key first, then employee identity, then dependent work/ledger identity.
- Hash the normalized complete request; exact replay returns the stored result; same key with changed payload is rejected.
- Persist business rows, entity mappings, receipt, and audit record in one database transaction.
- Return all local-to-remote mappings required by the client, including server-generated accrual/reversal ledger IDs.
- Never acknowledge a client event based only on a status flag or a partial RPC result.

Required command families and atomic effects:

| Command | Required dependencies | Server transaction |
|---|---|---|
| `employee.profile_saved` | none for create; employee mapping for update | create/update profile + mapping + receipt |
| `employee.pay_term_saved` | employee mapping | validate interval + save term + mapping + receipt |
| `employee.work_recorded` | employee and pay-term mappings | create draft work row + mapping + receipt |
| `employee.work_approved` | employee, pay-term, work mappings | lock employee/work; create exactly one accrual; approve work; map both results; receipt |
| `employee.ledger_movement_posted` | employee mapping | lock employee; validate balance; append ledger row; map; receipt |
| `employee.ledger_movement_reversed` | employee and original-ledger mappings; work mapping when relevant | lock employee/original; validate inverse balances; append reversal; mark work reversed; map all results; receipt |

The event names above are proposed wire names and must be implemented consistently in TypeScript and SQL before release.

## 5. Change feed and snapshot requirements

The current feed and snapshot code enumerates supported entity types explicitly. Merely adding triggers to employee tables is insufficient.

The same migration must:
- Add `employee`, `employeePayTerm`, `employeeWorkEntry`, and `employeeLedgerEntry` to the feed capture table-name mapping.
- Attach capture triggers to all four tables.
- Include all four entity types in `begin_store_snapshot()` materialization.
- Confirm `applyStoreChangeTransaction` and snapshot hydration can apply all four types without dropping fields or accepting cross-store rows.
- Ensure employee ledger feed changes are append-only and preserve server-calculated deltas.
- Keep feed transaction revisions atomic with the business command transaction.

The migration must update receipt entity-type constraints through a guarded preflight. It must abort if it finds an unrecognized current receipt type rather than silently replacing the constraint.

## 6. Client contract

### Outbox payloads

Every event payload must be schema-versioned and contain:
- stable local entity IDs,
- store ID,
- exact command fields,
- immutable idempotency key,
- references to local dependencies.

Do not put server-derived balances or claimed approval authority in client payloads. The server computes these values.

### Atomic local enqueue

Extract a transaction-scoped Outbox insert primitive. Do not call the existing top-level `enqueueSyncEvent()` inside an existing Dexie transaction and assume nested transaction behavior.

Each employee domain mutation and its Outbox event must commit in one Dexie transaction:
- profile/status: employee + Outbox;
- pay term: employee/pay terms/work entries + Outbox;
- work record: employee/pay terms/work entries + Outbox;
- approval: employee/pay terms/work entries/ledger + Outbox;
- movement: employee/ledger + Outbox;
- reversal: employee/ledger/work + Outbox.

If local validation, serialization, or Outbox insertion fails, the entire transaction must roll back.

### Mapping and dependency handling

Extend `SyncEntityType` and dependency extraction only with matching server support. A pay-term command waits for employee mapping; work waits for employee and pay-term; approval waits for employee, pay-term, and work; movement waits for employee; reversal waits for employee and original ledger (plus work when present).

A missing mapping must defer the event without consuming retry attempts. When a mapping appears, retry the exact same event ID, key, and payload.

## 7. Acceptance suite — mandatory release gate

1. Empty database migration replay succeeds.
2. RLS denies cross-store employee reads and writes.
3. Cashier role cannot manage employees or payroll.
4. Manager/owner authorization follows the agreed role matrix.
5. Exact command retry returns the same receipt/result and creates one business effect.
6. Same key + altered amount/date/employee/reason is rejected.
7. Two different devices creating/updating the same employee serialize and do not fork identity.
8. Overlapping pay terms cannot be committed concurrently.
9. Two devices approving one work entry create one accrual only.
10. Two concurrent payments/advances cannot overspend the server-computed balance.
11. Two reversals of one ledger row produce one reversal.
12. Server commit followed by lost response replays the same result.
13. Missing dependencies defer without changing event identity or consuming attempts.
14. Feed and snapshot deliver all four employee entities and mappings.
15. Local Dexie rollback proves neither domain row nor Outbox event survives a forced failure.
16. After employee push succeeds, the same sync cycle pulls feed changes; no stranded employee event blocks the store.
17. Two-device end-to-end test converges to identical employee, pay-term, work, and ledger state.

## 8. Validation update and production boundary

The GitHub Actions run `48596447398` completed successfully on the F14-75 documentation PR:
- all repository migrations replayed against a fresh isolated local Supabase database;
- database behavior and tenant-isolation tests passed;
- concurrent Phase 10 cloud-link retry and Phase 14 product-variant/snapshot race checks passed;
- application tests, lint, and production build passed.

This establishes that the repository's current migration chain can replay from empty in CI. It does **not** reconcile the distinct live Supabase migration ledger, prove every live object matches the repository, or authorize a production migration.

No employee tables or RPCs were added by this contract. No employee Outbox events were enabled. No production SQL was applied by this document. Production remains blocked until the migration-history preflight is reconciled, the actual employee migration is implemented and reviewed, and the complete acceptance suite passes.

## 9. Next implementation order

1. Inspect the exact live definitions and constraints for `sync_event_receipts`, `sync_entity_mappings`, feed capture, snapshot function, and store role helpers.
2. Prepare the forward-only employee schema and guarded receipt/feed/snapshot changes in a new migration.
3. Add RPC functions and SQL integration tests, including concurrent approval, balance, and reversal tests.
4. Add client event types, mapping and dependency support, and dispatch.
5. Add transaction-scoped enqueue and refactor every employee mutation atomically.
6. Run full CI from an empty database and all two-device acceptance tests.
7. Resolve live migration ledger drift and apply the reviewed migration only after a separate production gate.

**Disposition: design contract fixed; implementation and production sync remain disabled.**
