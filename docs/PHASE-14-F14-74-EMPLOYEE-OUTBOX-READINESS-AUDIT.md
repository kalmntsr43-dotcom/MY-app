# F14-74 — Employee Outbox producer and dispatcher readiness audit

**Status: READ-ONLY CLIENT AUDIT COMPLETE / NO EMPLOYEE EVENTS ENQUEUED**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**HEAD at audit start:** `774880105f9bbe5d890b96b1a2264057fce6d696`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Verified current behavior

The local employee domain in `src/domain/employeeLedger.ts` performs writes directly to Dexie:
- `createEmployee` inserts an employee row;
- `setEmployeeStatus` updates the employee row;
- `createPayTerm` closes/replaces effective-dated pay terms and inserts the new term;
- `closePayTerm` updates the term;
- `recordWork` inserts a draft work row;
- `approveWork` inserts a wage-accrual ledger row and updates the work row in one Dexie transaction;
- `postEmployeeMovement` inserts a manual ledger movement in one Dexie transaction;
- `reverseEmployeeMovement` inserts a reversal and updates the work reversal pointer in one Dexie transaction.

None of these employee domain transactions includes `db.syncOutbox` or calls an Outbox producer. There are currently no employee-specific `SyncEventType` values, worker allowlist entries, RPC dispatch branches, or dependency extraction branches.

## 2. Critical queue behavior — do not add producers prematurely

`processSyncQueue()` claims only event types listed in `SUPPORTED_EVENTS`. It does not claim unknown/future employee event types.

After the push attempt, `processStoreSync()` inspects the entire store Outbox. If any non-conflict event remains, it stops before downloading other devices' changes. Therefore adding an employee event to the Outbox before adding a matching server RPC dispatcher would strand that event and block normal pull synchronization for the entire store.

This is a fail-closed behavior that protects data, but it means employee Outbox producers, event-type allowlists, dependency extraction, RPC dispatch, server receipts, and acknowledgement must be delivered as one compatible vertical slice. Do not enqueue employee events in an intermediate commit.

## 3. Required event-command model

Employee commands must preserve server authority. Avoid generic entity upsert events for payroll state. Recommended command envelope families:

| Command family | Required local identity and dependencies | Server-owned effect |
|---|---|---|
| `employee.profile_saved` | employee local ID, store ID, profile payload | create/update profile and mapping |
| `employee.pay_term_saved` | pay-term ID, employee ID; employee mapping | validate and serialize effective date range |
| `employee.work_recorded` | work-entry ID, employee ID, pay-term ID | validate work date/unit/quantity and persist draft |
| `employee.work_approved` | work-entry ID, employee ID, pay-term ID | atomically approve and create exactly one accrual |
| `employee.ledger_movement_posted` | ledger-entry ID, employee ID | compute signed deltas from current server balance |
| `employee.ledger_movement_reversed` | reversal ID, employee ID, original ledger ID; work ID when applicable | create one inverse ledger row and update the work reversal reference |

These are command families for implementation planning, not active event types. Final event names, payload versioning, and RPC signatures must be fixed alongside the server schema and receipt design.

## 4. Atomic local enqueue requirements

When producers are implemented, each local domain mutation and its matching Outbox record must commit in one Dexie transaction. In particular:
- employee profile save/status change: `employees + syncOutbox`;
- pay-term save/close: `employees + employeePayTerms + employeeWorkEntries + syncOutbox` as needed for the existing interval checks;
- draft work creation: `employees + employeePayTerms + employeeWorkEntries + syncOutbox`;
- approval: `employees + employeePayTerms + employeeWorkEntries + employeeLedgerEntries + syncOutbox`;
- manual movement: `employees + employeeLedgerEntries + syncOutbox`;
- reversal: `employeeLedgerEntries + employeeWorkEntries + syncOutbox`.

The producer must persist the exact operation key and immutable payload snapshot at the same commit point as the local business rows. Retries must preserve Outbox ID, idempotency key, payload, and local IDs. A failed transaction must leave neither the local mutation nor the queued event.

The existing `enqueueSyncEvent()` opens its own Dexie transaction. Do not call it from inside another Dexie transaction and assume nested transaction behavior. Extract a transaction-scoped insert primitive or write a dedicated producer that accepts the active transaction scope, then test atomic rollback.

## 5. Ordering and dependency rules

- Pay term waits for employee profile mapping.
- Work entry waits for employee and pay-term mappings.
- Approval waits for the work entry and pay-term mapping; the server creates/returns the authoritative accrual result.
- Manual movement waits for employee mapping.
- Reversal waits for employee and original ledger mapping; if it reverses a work accrual, it also validates the work mapping.
- Later commands for the same employee must be serialized server-side by locking the employee row, not merely ordered in one device's queue.

Independent employee commands may continue while a different employee's command is deferred, provided each command remains isolated by its own transaction and idempotency receipt.

## 6. Required dispatcher result contract

A successful RPC must return a complete durable result sufficient to save identity mappings for every created/changed employee entity, including server-created wage-accrual or reversal ledger entries. The client must validate the result against the original local intent before acknowledging the Outbox event.

A timeout after server commit must replay the same command key and payload and return the same durable result. A response that omits a required mapping or receipt must not cause Outbox deletion.

Do not infer server approval from a local `approved` status or infer a payroll balance from client totals.

## 7. Acceptance tests before enabling producers

1. Every employee mutation has a same-transaction Outbox row.
2. Force a Dexie transaction abort after the domain write and prove neither the business row nor Outbox event survives.
3. Retry identical command and verify exact same event ID/key/payload.
4. Attempt same key with altered employee, amount, date, work entry, or reversal reason and reject.
5. Verify unsupported employee events are never left queued in a release candidate.
6. Simulate server commit followed by dropped response; replay and prove one logical ledger effect.
7. Verify employee A and employee B commands remain isolated.
8. Verify approval, manual movement, and reversal use the server-returned ledger IDs and mappings.
9. Verify an event with a missing dependency defers without consuming attempts and resumes unchanged after mapping appears.
10. Verify the queue drains and the same sync cycle can pull feed revisions after employee commands complete.

## 8. Disposition

**No code was changed in this audit and no employee Outbox event was enqueued.** This is deliberate: the server employee schema, RPCs, receipts, and feed projection do not exist yet, and prematurely queued event types would block store pull synchronization.

The previous F14-73 client snapshot/feed support remains read/apply capability only. Employee cloud sync is still disabled. No SQL, production data, merge, or deployment occurred.

**Next implementation unit:** finish canonical migration-history reconciliation in a real Supabase CLI workspace; then create and review the forward-only employee schema, receipts, and RPCs before wiring any client Outbox producer.
