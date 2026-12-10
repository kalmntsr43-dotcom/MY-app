# F14-51 — Server migration, trigger, RPC, and snapshot coverage audit

**Status: READ-ONLY REPOSITORY SOURCE AUDIT — NOT LIVE DATABASE VERIFICATION.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `10277bb5d988759329eb2d6fed6430b4ae4e6348`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Scope and evidence boundary

Reviewed current-branch migration inventory and relevant SQL sources:
- `202612070001_phase9_database_foundation.sql`;
- `202612070003_phase9_atomic_sales_rpc.sql`;
- `202612070005_phase9_atomic_payments_rpc.sql`;
- `202612070006_phase9_expenses_cash_controls.sql`;
- `202612070010_phase9_controlled_cancellations.sql`;
- `202612080002_sync_entity_mappings.sql`;
- `202612080003_missing_inventory_cash_rpcs.sql`;
- `202612080007_opening_debt_sync_rpc.sql`;
- `202612080008_cash_opening_sync_mapping.sql`;
- `202612080010_payment_sync_identity.sql`;
- `202612080014_cancellation_sync_wrappers.sql`;
- `202612080015_inventory_adjustment_sync_wrappers.sql`;
- `20261208191440_store_incremental_change_feed.sql`;
- `202612100001_phase10_security_privilege_closure.sql`;
- `202612100002_phase10_snapshot_request_idempotency.sql`;
- `20261210084721_phase10_cloud_link_rpc.sql`.

Also inspected the employee-payroll migration on branch `feature/phase-6-employee-ledger-2026-12-09` and the day-close sync migration on branch `development/audit-remediation-2026-12-09`. These are comparison sources from other refs, **not files in the current Phase 14 branch**.

The current branch migration directory contains 53 SQL files. This is repository evidence only. No linked migration list, live PostgreSQL catalog, deployed function body, trigger state, or production data was queried during F14-51. A Git file does not prove it was applied, and an SQL function in another branch is not part of this branch's effective chain.

## 2. Executive decision

**F14-51 confirms that the current Phase 14 branch does not contain a complete server-side migration chain for the employee and day-close sync contracts, and the current feed/snapshot does not replicate server operation/audit provenance.**

The most important distinctions:
- Employee payroll schema exists as a source file on a separate Phase 6 branch, but is absent from this branch and has no corresponding feed/snapshot integration in the reviewed current definitions.
- Day-close is a real server table and is included in current Change Feed and snapshot SQL. A dedicated `apply_day_close_sync_event` exists on another branch, but is absent from the current Phase 14 branch and the current Outbox event allowlist.
- `operation_requests` and `audit_logs` exist in the server foundation and are written by many business RPCs, but neither is in the current Change Feed trigger table list or snapshot entity union.
- `cashAccount` is present in current feed, snapshot, and mapping contracts. The F14-49 claim that it was missing was incorrect and remains withdrawn.
- Migration history/source completeness is not reconciled. Do not generate or apply a new official migration until the source tree, linked ledger, and authoritative deployed definitions are reconciled.

## 3. Current-branch server object coverage

| Server object | Base schema in current branch | Change Feed trigger | Snapshot | Outbound event / producer | Current disposition |
|---|---:|---:|---:|---:|---|
| employees | No in reviewed current foundation | No | No | No | HOLD; source migration is on another branch |
| employee_pay_terms | No in reviewed current foundation | No | No | No | HOLD |
| employee_work_entries | No in reviewed current foundation | No | No | No | HOLD |
| employee_ledger_entries | No in reviewed current foundation | No | No | No | HOLD |
| operation_requests | Yes | No | No | Used by business RPCs | P1 provenance gap |
| audit_logs | Yes | No | No | Written by business RPCs | P1 provenance gap |
| day_closes | Yes | Yes | Yes | No event in current `SUPPORTED_EVENTS` | P1 producer/migration gap |
| cash_accounts | Yes | Yes | Yes | `cash.opening_created` | Entity coverage present; semantic proof still required |
| cash_movements | Yes | Yes | Yes | Produced by business RPC effects | Covered as entity; effect graph proof pending |
| customers | Yes | Yes | Yes | `customer.created` only in worker | Update path incomplete |
| suppliers | Yes | Yes | Yes | `supplier.created` only in worker | Update path incomplete |
| payment_allocations | Yes | Yes | Yes | Embedded in payment RPC | Effect graph/identity proof pending |
| sales + lines | Yes | Yes | Yes | sale create/cancel | Static server path present; concurrency proof separate |
| purchases + lines | Yes | Yes | Yes | purchase create/cancel | Static server path present; concurrency proof separate |
| stock movements/counts/damage | Yes | Yes | Yes | inventory events | Static server path present; F14-04 and graph gates remain |

The table is limited to the reviewed effective current-branch definitions; it does not assert a live production catalog.

## 4. Employee payroll migration: source exists elsewhere, but not in this branch

The file `202612090014_phase6_employee_payroll_ledger.sql` is absent from the current Phase 14 branch migration directory (direct path fetch returns 404). It is available on `feature/phase-6-employee-ledger-2026-12-09` with blob:

`c3204247213d53601a525cfb9a0089fd3dd3aab7`

The source defines:
- `employees`;
- `employee_pay_terms`;
- `employee_work_entries`;
- `employee_ledger_entries`.

Positive controls in that source:
- store-scoped foreign keys with delete restriction;
- unique `(store_id,idempotency_key)` for work and ledger entries;
- unique `(store_id,work_entry_id)` for wage-accrual cardinality;
- unique partial index for one reversal per original ledger entry;
- a trigger validating reversal target, amount, opposite signed deltas, and non-empty reason;
- RLS policies and denial of direct authenticated writes to pay terms, work entries, and ledger entries.

Critical limitations:
- this migration is not present in the current Phase 14 branch chain;
- it is schema-only: no employee command RPCs are defined in the file;
- its only employee trigger is reversal validation, not `capture_store_sync_change`;
- the current Change Feed entity resolver/trigger inventory and snapshot union have no employee families;
- current `sync_entity_mappings` type check has no employee entity types.

Therefore the existence of this SQL on another branch does **not** close employee cloud synchronization. Do not cherry-pick or apply it as a stand-alone fix; first reconcile migration history and design the complete RPC/feed/snapshot/apply chain.

## 5. Day-close: current entity feed exists, producer SQL is on another branch

Current Phase 14 branch evidence:
- base table `public.day_closes` exists in `202612070001_phase9_database_foundation.sql`;
- unique constraints enforce `(store_id,date_key)` and `(store_id,idempotency_key)`;
- `capture_store_sync_change()` maps `day_closes` to `dayClose`;
- trigger installation includes `day_closes`;
- the effective `begin_store_snapshot` in `202612100002_phase10_snapshot_request_idempotency.sql` includes `dayClose`;
- current worker `SUPPORTED_EVENTS` and `SyncEventType` have no day-close event.

A separate migration exists on `development/audit-remediation-2026-12-09`:
`20261209084547_day_close_sync.sql`, blob `65ffe68523c573a200318c2a5c941c9d748dc90a`.

That source defines `apply_day_close_sync_event` as SECURITY INVOKER, checks store membership, inserts the local ID, date, expected/actual cash, difference, note, and event key, then reads back by date or key and rejects a mismatched existing row. It grants authenticated INSERT on `day_closes` with a member policy and grants EXECUTE on the RPC.

However, this migration is absent from the current Phase 14 branch. It also relies on the table's one-close-per-store/date uniqueness, so a second same-date recount is a conflict rather than a new historical close. A future recount policy needs a deliberate schema/contract change; do not silently weaken the unique constraint.

The alternate-branch day-close RPC does not prove it is deployed or compatible with the current worker. Current Phase 14 remains without an Outbox producer event.

## 6. Operation requests and audit logs are not part of feed/snapshot

The current foundation defines:
- `operation_requests` with unique `(store_id,idempotency_key)`, request hash, operation type, result ID, status, and actor;
- `audit_logs` with actor, action, entity type/ID, reason, details, and optional idempotency key.

Reviewed atomic business RPCs use these tables:
- `post_sale` writes sale, lines, stock, debt/cash effects, audit log, and completes its operation request;
- `post_payment` validates allocation totals, locks debts in stable order, writes payment/allocations/debt changes/cash/audit, and completes the request;
- `post_expense` and cash adjustment write their operation request, cash/account effects, audit, and completion;
- cancellation RPCs write reversal effects and audit records.

But the current incremental Change Feed's table-to-entity mapping and trigger installation list omit both `operation_requests` and `audit_logs`. The effective snapshot union in `202612100002` also omits both. The client-local `operations` and `audits` tables are not interchangeable with these server tables.

Result: server operation receipts and audit context may exist for an operation but cannot be reconstructed as dedicated entities from the current Change Feed/snapshot contract. A future import/relink engine must not infer that an invoice row proves all receipt/audit provenance.

Required remediation: either add versioned, authorized, append-only receipt/audit feed entities and snapshot rows, or stage/import authoritative receipts through a separately secured endpoint. Preserve original actor/reason/details and stable operation identity. Never synthesize a server receipt from local `operations`.

## 7. Cash and financial RPC observations

Current SQL establishes several useful server-side atomic paths:
- `open_cash_account` creates the account opening baseline and corresponding cash movement, records operation request and audit, and checks idempotency hash.
- `apply_cash_opening_sync_event` uses a server receipt keyed by event key and creates the account mapping.
- sale, payment, expense, withdrawal, returns, cancellation, damage, and stock-count RPCs have corresponding operation-level server logic across the reviewed migrations.
- payment logic validates allocation totals and debt ownership and locks debts in stable order.

Still required:
- exact effective function-body/RPC wrapper crosswalk for every current Outbox event;
- exact hash argument coverage, including wrapper-local IDs and base snapshots;
- proof that each operation's full cash/stock/debt/audit graph is atomic and appears in the expected feed revision;
- no double-counting of account stored balance plus movement history.

This source audit does not supersede F14-24 through F14-36 findings or the F14-04 variant guard.

## 8. Migration history and source mismatch

The current Phase 14 branch directory contains 53 SQL files. The current `20261210084721_phase10_cloud_link_rpc.sql` comments still refer to an earlier state of 51 committed SQL files and a latest local migration `202612090014_phase6_employee_payroll_ledger.sql`; that file is absent from the current branch.

The repository's Phase 10 isolated validation report separately documents production-only migration sources and a production ledger with migrations not present in the current isolated branch. It specifically identifies `20261209084547_day_close_sync` among the production-ledger migration names, while the SQL source is available on another branch rather than the current Phase 14 branch. The production migration record says the payroll migration was excluded from the three Phase 10 production applications.

These are distinct facts:
1. a migration source can exist on another Git branch;
2. a migration can appear in a historical production ledger;
3. a migration can be absent from the current branch;
4. a current live database catalog may contain resulting objects.

None proves the others. Do not reconstruct, retimestamp, mark-applied, cherry-pick, or apply migrations to make the counts appear equal. Obtain an authoritative linked migration listing and source/body/checksum evidence before any migration work.

## 9. Required next actions

1. Freeze current Phase 14 branch and record the 53-file migration inventory.
2. Obtain a read-only authoritative migration ledger export for the intended Supabase project only when separately authorized; do not use service-role credentials in chat.
3. Reconcile every applied version against exact Git source or a trusted deployment artifact, including the payroll exclusion and day-close source.
4. Decide whether employee schema is intentionally not deployed, deployed from an excluded migration, or has another authoritative source. Do not guess.
5. Add employee RPC/feed/snapshot/mapping/apply contracts only after source and migration history are reconciled.
6. Add day-close event producer only after deciding how the existing one-close-per-date rule handles recounts and retries.
7. Add receipt/audit feed or secure provenance retrieval; do not expose internal receipt tables as unrestricted public API.
8. Rebuild an isolated database from the exact reconciled migration set and run migration, RLS, idempotency, concurrency, and Change Feed reconstruction tests.
9. Keep portable relink disabled until the above is proven.

## 10. Explicit non-claims and scope

F14-51 is a read-only source audit. It does not establish which migrations are applied to the live Supabase project, whether current live RPC definitions match repository SQL, or whether a branch-specific migration was ever deployed. No Supabase connection, SQL query, DDL, migration application, tests, lint, typecheck, build, browser IndexedDB, or device run was performed.

No source code, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production data, stores/accounts, `master`, or Vercel changes were made.

**Disposition: F14-51 SOURCE AUDIT RECORDED / MIGRATION RECONCILIATION HOLD. Phase 14 remains NOT VERIFIED / HOLD.**
