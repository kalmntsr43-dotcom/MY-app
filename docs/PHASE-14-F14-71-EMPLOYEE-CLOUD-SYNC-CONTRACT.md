# F14-71 — Employee cloud-sync contract and implementation gates

**Status: CONTRACT DEFINED / IMPLEMENTATION NOT YET ENABLED / NO LIVE DATABASE CHANGES**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Baseline HEAD:** `890500afa2168268ec26707bb389925495de4fdc`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Scope and non-goals

This contract defines the safe server-authoritative path for synchronizing the existing local employee domain:
- employee profiles;
- effective-dated pay terms;
- work entries and approvals;
- append-only employee payroll/advance ledger entries.

It does not change payroll formulas, local UI behavior, existing business data, or the current production schema. It does not claim that employee records are cloud-synchronized. The prior Phase 6 migration remains a schema reference only and must not be applied unchanged.

## 2. Verified integration gaps

The current sync implementation has explicit allowlists and projections. Employee support is absent from each of these boundaries:
1. `SyncEntityType` in `src/data/db.ts`;
2. `StoreChangeEntityType` and runtime `ENTITY_TYPES` in `src/data/storeChanges.ts`;
3. `ENTITY_TO_TABLE`, `MAPPABLE_TYPES`, and strict record normalization in `src/data/applyStoreChanges.ts`;
4. snapshot row parsing and hydration in `src/data/storeHydration.ts`;
5. server-side `capture_store_sync_change()` table-to-entity mapping and trigger installation;
6. `begin_store_snapshot()` materialization query;
7. Outbox event types, dependency ordering, RPC dispatch and acknowledgement in `src/data/syncWorker.ts`.

The snapshot and feed are independent correctness surfaces. Adding employee tables without adding both projections would create records that exist remotely but disappear from new-device restore or incremental pull.

## 3. Canonical entity and dependency model

Use the existing stable local UUIDs and per-store remote identity mappings. Do not derive remote identity from names, phone numbers, timestamps, or employee number.

| Entity | Local table | Cloud entity type | Parent/dependency |
|---|---|---|---|
| Employee | `employees` | `employee` | Store |
| Pay term | `employeePayTerms` | `employeePayTerm` | Employee |
| Work entry | `employeeWorkEntries` | `employeeWorkEntry` | Employee + pay term |
| Ledger entry | `employeeLedgerEntries` | `employeeLedgerEntry` | Employee; optional work/original/related ledger entry |

The server UUID is the canonical cloud identity after linking. Each device keeps a one-to-one mapping for `(storeId, entityType, localId)` and `(storeId, entityType, remoteId)`. Mapping creation and hydration must be committed in the same Dexie transaction as the corresponding rows and cursor.

## 4. Write authority and command model

Employee payroll data must not be synchronized by generic client upserts. The server is authoritative for authorization, effective pay terms, approval state, signed ledger deltas, balances, and reversal validation.

Required narrowly-scoped command families:
- profile create/update/status change;
- pay-term create/close/replace;
- work-entry create/edit while draft, approve, and reverse approval;
- ledger movement post and reversal.

Every command must:
1. require a real authenticated user and owner role for the target store; anonymous sessions are not employee administrators;
2. validate that all supplied entity IDs belong to the same store and employee;
3. accept a stable operation key and a canonical request fingerprint;
4. persist and return the exact prior result for a same-key/same-payload replay;
5. reject same-key/different-payload reuse;
6. lock the employee row before any employee-specific pay-term, work, or ledger row;
7. calculate all server-owned monetary deltas and balances; never trust client-supplied balance deltas;
8. commit the business rows, immutable ledger rows, completed operation receipt, and change-feed rows in one database transaction.

A failed command must leave no partial work, accrual, ledger, receipt, or feed revision. Outbox acknowledgement happens only after the server returns a completed durable result.

## 5. Payroll invariants

- Employee profile, pay term, work entry, and ledger entry must all reference the same store and employee.
- Pay terms are effective-dated and may not overlap for one employee. Serialize changes by locking the employee row before checking and writing intervals.
- A work entry must use the pay term effective on its work date and must match its work unit.
- Draft work entries do not create wage accruals. Approval and accrual creation are one atomic server operation.
- Each approved work entry can create at most one wage-accrual ledger entry.
- Ledger entries are append-only. Corrections are new reversal entries; never update or delete a posted entry.
- At most one reversal may reference an original entry. A reversal must belong to the same store and employee, carry the exact inverse signed deltas, preserve the original amount, and require a non-empty reason.
- **Recovered Phase 6 schema incompatibility:** the local `reverseEmployeeMovement()` stores the reversal ledger-entry ID in `EmployeeWorkEntry.reversedByEntryId`, but the old Phase 6 SQL declares `employee_work_entries.reversed_by_entry_id` as a foreign key to another `employee_work_entries` row. These contracts do not match. Do not reuse that FK. The new cloud schema should use an explicit `reversed_by_ledger_entry_id` reference to `employee_ledger_entries(id)` (added after the ledger table exists), and the client must map that column to the existing local `reversedByEntryId` property; alternatively, remove the denormalized pointer and derive it from the immutable ledger. The selected path must be covered by restore and reversal tests.
- A retry of the same reversal command returns the original reversal. A different reason or changed payload under the same key is rejected.
- Employee ledger totals are derived from ledger entries; no client-maintained balance is accepted as authoritative.
- Any future cash-account integration is a separate reviewed requirement. This contract does not silently connect payroll entries to shop cash.

## 6. Access-control boundary

For every employee table:
- enable and FORCE RLS;
- deny `anon` all table privileges;
- deny direct authenticated INSERT/UPDATE/DELETE on pay terms, work entries, and ledger entries;
- permit only the minimum owner-scoped reads needed by the app;
- expose writes only through reviewed RPCs with explicit EXECUTE grants;
- keep internal receipts and helper tables out of the exposed Data API surface where possible;
- set a fixed safe `search_path` on privileged functions, revoke default PUBLIC execute, and check `auth.uid()` plus owner membership inside each privileged command;
- never use user-editable `user_metadata` for authorization.

RLS alone is not the write API: RPC authorization and grants are separately tested. No table should become reachable merely because it was created in `public`.

## 7. Feed and snapshot requirements

The employee migration must extend both server projections atomically:
- map the four table names to the four canonical entity types in the capture trigger;
- install capture triggers for the four employee tables;
- add all four entities to the snapshot's materialization query;
- preserve one transaction revision for all employee rows changed by a single command;
- never add raw in-progress operation requests or intermediate outbox payloads to the feed;
- publish only committed business rows and durable completed results;
- ensure snapshot base revision and feed cursor remain gap-free under concurrent writes.

The client must then add the same entity types to runtime parser allowlists, mapping allowlists, table routing, dependency-aware normalization, hydration, and atomic incremental apply. Unknown employee entity types must fail closed without advancing the cursor.

## 8. Outbox and dependency ordering

The local mutation and Outbox enqueue must be in one Dexie transaction. Generate and persist the operation key before the first network attempt; retries must preserve event ID, key, payload, and dependency identity.

Required ordering:
1. employee profile before its pay terms;
2. employee and pay term before work entry;
3. employee before manual ledger movement;
4. work entry before its approval/accrual result;
5. original ledger entry before reversal.

A server command that creates several durable rows returns a complete result projection. The client must not fabricate server-generated ledger IDs or infer successful approval from a local optimistic status. Replayed acknowledgements and interrupted push-after-commit must not create duplicate movements.

## 9. Restore and migration behavior

- New snapshots include employee rows and their identity mappings.
- Hydration validates employee/pay-term/work/ledger references, same-store ownership, pay-term date ranges, approval-to-accrual linkage, and reversal parity before applying.
- Each snapshot page is staged; no partial live hydration is visible.
- Incremental apply includes all changes from a revision and saves its cursor in the same Dexie transaction.
- Existing schema-v2 backups remain importable under the F14-70 compatibility rules; missing employee collections become empty arrays.
- A new backup schema version is required only if the export format changes beyond the already committed F14-70 schema-v3 addition.

## 10. Required test matrix

### Authorization and isolation
- anonymous user denied;
- cashier/manager denied employee payroll operations;
- owner of store A cannot read or mutate store B;
- forged employee/pay-term/work/ledger cross-store references rejected;
- direct authenticated ledger/pay-term/work writes denied;
- privileged RPC cannot be invoked through PUBLIC/anon grants.

### Idempotency and atomicity
- same key + same payload returns identical result;
- same key + changed amount/date/employee/reason rejected;
- crash after server commit but before local acknowledgement safely replays;
- failed validation leaves no business rows, ledger rows, receipt, or feed revision.

### Payroll correctness
- effective pay term chosen by work date;
- overlapping pay-term changes serialized and rejected;
- draft-to-approved transition creates exactly one accrual;
- concurrent approvals produce one accrual;
- reversal is one-time, same employee/store, inverse deltas, reason required;
- duplicate and altered reversal retries behave deterministically;
- payment/advance/deduction/recovery cannot create invalid negative balances.

### Multi-device and recovery
- two sessions concurrently post movements for one employee;
- two sessions approve the same work entry;
- pay-term change races with work approval;
- ledger reversal races with another movement;
- snapshot contains all four entity types;
- feed captures all four entity types and one command's rows share one revision;
- restore on a second device preserves identity mappings and references;
- incremental pull applies an entire revision atomically;
- interrupted sync resumes without duplicated accruals or reversals.

## 11. Implementation sequence

1. Reconcile current live migration history and canonical local migration files before choosing a new migration version.
2. Build the employee schema and security boundary in a new forward-only migration.
3. Implement operation receipts and server-authoritative RPC commands.
4. Add employee trigger/feed and snapshot projections.
5. Add client mapping, hydration, incremental apply, and dependency-aware Outbox commands.
6. Extend integration tests, including genuine two-session concurrency.
7. Verify empty-database migration replay, security advisors, cross-store isolation, backup/restore, and two-device recovery.
8. Only after all gates pass, separately review whether production rollout is safe.

## 12. Explicit hold

No SQL was applied to production. No Supabase branch was created. No existing account, store, sale, purchase, debt, inventory, cash, or employee data was modified. No merge or deployment was performed.

**Disposition: F14-71 CONTRACT COMPLETE / EMPLOYEE CLOUD SYNC STILL DISABLED / IMPLEMENTATION MAY PROCEED IN ISOLATED, REVIEWABLE STEPS.**
