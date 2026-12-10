# F14-11 — Phase 14 RPC coverage alignment and acceptance gates

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Starting baseline:** `e6d9bda7f5de83331b05eb5c131767ce9c46d58e`  
**Master baseline (must remain unchanged):** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Purpose:** Consolidate F14-01 through F14-10 implementation, audit, and test-design status; connect the 21-event F14-09 matrix to the seven F14-10 scenarios; define objective release gates for the eventual isolated verification stage.

**Disposition:** This is an alignment and acceptance-criteria document only. It does not certify Phase 14 as passed.

## 1. Executive disposition

Phase 14 has meaningful local synchronization safeguards and extensive test designs, but it is **not ready to claim verified multi-device financial consistency**. The following remain unproven until isolated PostgreSQL sessions and independent-device tests are run:

- server-side same-key concurrent request serialization and result replay for each RPC family;
- no duplicate business effects after commit/response loss;
- full idempotency for `productVariant.created`;
- safe server-side compare-and-swap and request replay for variant update/archive;
- cross-operation lock ordering and actual deadlock behavior;
- full financial/inventory reconciliation across separate devices.

F14-02 and F14-03 implementation work is present on this branch, but authored tests have not been executed. F14-04 remains intentionally fail-closed. F14-09 and F14-10 are static audit and test-plan deliverables, not runtime proof.

## 2. Consolidated work status

| Item | Current artifact / implementation | Status now | Evidence still required |
|---|---|---|---|
| F14-01: independent-session concurrency acceptance | Existing DB suites and overall concurrency matrix | OPEN / NOT PROVEN | Two independent PostgreSQL sessions in a disposable database; overlap and lock evidence |
| F14-02: sync failure classification and conflict progress | `syncErrors.ts`, Outbox conflict state, Change Feed conflict pinning | IMPLEMENTED IN SOURCE; tests authored, not run | Unit/integration tests; conflict and unrelated feed progression |
| F14-03: long-RPC lease renewal and fencing | Lease renewal heartbeat and expiry/token checks | IMPLEMENTED IN SOURCE; tests authored, not run | Two-worker overlap, suspension/expiry and stale-owner fencing |
| F14-04: product variant update/archive concurrency | Worker fail-closed guard and retained conflict events | SAFETY GATE ACTIVE; server fix OPEN | Separately reviewed migration with atomic expected-base/version check plus durable idempotency receipt; isolated tests |
| F14-05: financial/inventory race scenarios | Seven local domain concurrency tests (five core races plus two reversed-order cases) | TESTS AUTHORED; not run | Run in final verification; separately test independent DB sessions |
| F14-06: lock order/deadlock | Lock-order analysis and isolated deadlock test design | DESIGN / STATIC REVIEW ONLY | Review all implicit locks, then reproduce/deny deadlock under controlled two-session test |
| F14-07: interrupted sync recovery | Interruption scenarios and recovery assertions | TEST PLAN DOCUMENTED | Execute crash/replay/pull rollback matrix against isolated server and client |
| F14-08: sync interruption recovery | Ten interruption points and test matrix | TEST PLAN DOCUMENTED | Execute with response dropping, worker interruption, lease expiry and restore |
| F14-09: RPC idempotency coverage | 21-event mapping and migration review | STATIC AUDIT COMPLETE; not runtime verified | F10-01/02/03/06 per actual RPC signature and deployed migration |
| F14-10: concurrent RPC idempotency | Seven isolated scenarios and evidence template | TEST PLAN COMPLETE; not executed | Execute in disposable environment; publish per-RPC results |
| F14-11: final alignment and acceptance gates | This document and phase audit-plan index | DOCUMENTATION COMPLETE | All gates below |

“Implemented in source” means source changes exist; it does not mean runtime tests passed.

## 3. F14-09 event matrix connected to F14-10 evidence

F14-09 reviewed all 21 supported outbound event types:

| F14-09 classification | Event types | Required F14-10 coverage | Acceptance disposition |
|---|---:|---|---|
| Static receipt-backed coverage | 18 | F10-01 identical concurrent requests; F10-02 same-key mismatch; F10-03 commit/response-loss replay; F10-04 effect reconciliation; F10-06 wrapper rollback | Remains NOT PROVEN until each concrete RPC path passes |
| Partial protection | 1: `productVariant.created` | F10-05 A/B/C plus different-key/different-local-ID boundary cases | BLOCKED from “verified” until stable mapping and payload mismatch contract are proven |
| Client-blocked, server contract unsafe | 2: `productVariant.updated`, `productVariant.archived` | F10-05 related guard assertion; separate future server CAS/receipt review | MUST REMAIN BLOCKED by F14-04 |
| Product update/archive fingerprint caveat | Existing product update/archive events within catalog family | Same-key altered base snapshot review in F10-02 and separate receipt-fingerprint review | OPEN REVIEW NOTE; do not silently change semantics |

The “18” classification is a static code/migration finding, not an assertion that all 18 have passed simultaneous-request testing. The event list and exact worker routing remain authoritative in `PHASE-14-F14-09-RPC-IDEMPOTENCY-COVERAGE.md`.

### Required per-event traceability

Before running F14-10, create a run record for each concrete worker event/RPC signature containing:
- event type and exact RPC/wrapper function;
- migration definition/version under test;
- store-scoped key and canonical payload fingerprint;
- receipt/operation-request uniqueness boundary;
- stable response/result fields;
- business rows, movement rows, mappings and revision effects;
- linked F10 scenario IDs and final pass/fail evidence.

Do not infer coverage for a sibling RPC from a similar function name. Variant-aware and non-variant operations, wrappers and base RPCs must each be mapped to the actual invoked path.

## 4. Phase 14 acceptance gates

Phase 14 may be called **verified for multi-device financial/inventory concurrency** only when all mandatory gates pass. A documentation-only completion is not sufficient.

### Gate A — Local transaction and Outbox integrity

- [ ] A local financial/stock mutation and its Outbox event commit or roll back atomically.
- [ ] Outbox uniqueness is enforced by store + idempotency key.
- [ ] Reusing a key with a different event type or canonical payload is rejected.
- [ ] Event ID, event type, store ID, idempotency key and canonical payload remain stable through every retry, lease reclaim and backup restore.
- [ ] No retry path silently mints a new key or mutates the original financial payload.

**Evidence:** relevant domain/data tests, Outbox tests, backup restore tests and persisted before/after records.

### Gate B — Server-side idempotency for all supported RPC paths

- [ ] Every one of the 21 supported events is mapped to its exact deployed RPC and migration.
- [ ] Same store + same key + same payload under two simultaneous independent sessions yields one logical operation and a stable replay result.
- [ ] Same store + same key + different payload yields deterministic key-reuse rejection and no second effect.
- [ ] A committed operation with a dropped response can be replayed with the same key/payload and returns the original result.
- [ ] Receipt/operation-request uniqueness, request fingerprint and stored result are durable and scoped correctly.
- [ ] Wrapper mappings and base business effects commit/roll back atomically.
- [ ] Store-scoped keys do not collide across stores; authorization is enforced independently of uniqueness.
- [ ] No event is marked verified solely because the client passes an idempotency key or the SQL function validates its format.

**Evidence:** completed F10-01/02/03/06 results for each concrete RPC path, receipt snapshots, response IDs and effect counts.

### Gate C — Financial and inventory single-effect reconciliation

- [ ] Sales, purchases, payments, expenses, withdrawals, returns, cancellations, damage and stock counts are tested under duplicate and conflicting concurrency.
- [ ] Each logical event creates at most one invoice/payment/return/debt/cash/stock movement and one corresponding mapping/audit/change-feed effect.
- [ ] Stock quantity and value reconcile against committed movements.
- [ ] Debt remaining and party balances reconcile against payments, returns and cancellations.
- [ ] Cash balance reconciles against receipts, payments, expenses, withdrawals and refunds.
- [ ] No duplicate allocations, orphan lines, negative over-allocation or unexplained balance delta is present.
- [ ] Rejected operations leave no partial business effects.

**Evidence:** F10-04 balance snapshots and per-operation movement/row counts; independent-session runs, not only local Dexie tests.

### Gate D — Failure classification and Change Feed progress

- [ ] Transient failures remain retryable with bounded backoff and preserve original identity.
- [ ] Business/permanent conflicts remain durable and visible; they are not silently discarded or auto-repriced/reallocated.
- [ ] When only terminal conflicts remain, unrelated Change Feed progress is not indefinitely blocked.
- [ ] Rows explicitly pinned by a conflict are not overwritten by remote feed updates.
- [ ] Unrelated rows can advance with the correct revision, and row application plus cursor advancement are atomic.
- [ ] A revision gap or local apply failure does not advance the cursor.
- [ ] Conflict resolution remains an explicit workflow; row pinning is not misrepresented as full ledger reconciliation.

**Evidence:** worker and Change Feed tests, feed interruption tests and conflict-resolution audit.

### Gate E — Lease ownership and interruption recovery

- [ ] A live lease can be renewed only by the matching processing row/token before expiry.
- [ ] A stale or expired token cannot renew, acknowledge or release a newer owner's claim.
- [ ] The worker renews during long RPC work and stops/awaits renewal before acknowledgement.
- [ ] Browser suspension, process death and RPC-over-lease overlap are tested; server idempotency still prevents duplicate effects.
- [ ] Crash after remote commit and before local acknowledgement replays the same event/key/payload and converges to one server effect.
- [ ] Backup restore normalizes device-local processing leases without changing event ID/key/payload/attempts.
- [ ] Exactly-once delivery is not claimed; the acceptance target is at-least-once replay with one proven logical server effect per scoped key.

**Evidence:** F14-03 lease tests, F14-08 interruption matrix, F13 restore tests and F10-03 replay tests.

### Gate F — Product variant safety

- [ ] `productVariant.updated` and `productVariant.archived` remain blocked before RPC while F14-04 is unresolved.
- [ ] The original blocked event and base snapshot remain retained with its idempotency key.
- [ ] `productVariant.created` passes concurrent first-create, sequential replay, same-key/different-payload, different-key/same-local-ID, and same-key/different-local-ID tests.
- [ ] A future update/archive server design includes atomic expected-base/version comparison, durable request fingerprint/result replay, deterministic conflict response and concurrency tests.
- [ ] Removing F14-04 requires a separate explicit approval after the migration and test evidence are independently reviewed.

**Evidence:** F10-05 results and separate approved server design. No current acceptance can waive the guard.

### Gate G — Lock ordering and deadlock safety

- [ ] All explicit and implicit lock sources are inventoried, including triggers, foreign keys, unique-index conflicts and helper functions.
- [ ] A single documented lock hierarchy is checked against each write RPC path.
- [ ] Multi-row sets are locked in stable deterministic order before row-by-row mutation.
- [ ] Reversed input order and cross-operation interleavings are tested with two independent sessions.
- [ ] A deadlock is reported only when a real PostgreSQL deadlock SQLSTATE/wait cycle is captured; timeout alone is not proof.
- [ ] Retry after deadlock uses the same event key and identical payload.

**Evidence:** F14-07 design, lock inventory, F14-06 review and isolated lock/pg_locks/session traces.

### Gate H — Security, authorization and data isolation

- [ ] Each RPC enforces authenticated actor/store ownership on both first execution and replay.
- [ ] A caller cannot use a valid key to inspect or replay another store's result.
- [ ] Cross-store entity references are rejected before side effects.
- [ ] Function execution privileges and SECURITY DEFINER behavior are reviewed for every RPC touched by the concurrency path.
- [ ] Test fixtures are disposable and contain no production secrets or copied personal data.

**Evidence:** isolated authorization tests and separate security/RPC privilege review.

### Gate I — Final verification and release readiness

- [ ] All authored application tests pass.
- [ ] All database suites pass on a disposable database, including new independent-session tests.
- [ ] Lint, TypeScript, production build and migration consistency checks pass.
- [ ] Practical two-device tests pass on isolated test accounts/devices, including offline/online and interrupted network scenarios.
- [ ] All P0/P1 risks are closed or explicitly accepted by a separate documented decision.
- [ ] Phase 14 branch changes are reviewed as a whole against the fixed master baseline before any merge request.
- [ ] Any SQL migration is separately authorized, reviewed, tested locally, and never applied to production as part of this staged audit.
- [ ] Vercel deployment is a separate final action requiring explicit approval.

## 5. Dependency and execution order

1. **Finish documentation/source preparation:** F14-11 acceptance matrix and traceability are now documented.
2. **Close static review gaps:** verify exact worker RPC routing and migration version for every event; review catalog base-snapshot fingerprint; prepare variant-create server contract proposal. No SQL edit is implied.
3. **Prepare isolated harness:** two independent PostgreSQL sessions, deterministic barriers, response-drop proxy, lock/transaction capture, disposable fixtures.
4. **Run RPC idempotency matrix:** F10-01, F10-02, F10-03 and F10-06 per concrete RPC.
5. **Run effect reconciliation:** F10-04 for all financial/inventory families.
6. **Run variant cases:** F10-05; keep F14-04 blocked unless a separately approved server fix is implemented and proven.
7. **Run lock-order/deadlock and interruption suites:** F14-07/F14-08 with F14-03 worker/lease coverage.
8. **Run final local, database, build and two-device acceptance:** only after the planned implementation and isolated tests are ready.
9. **Review integration and deployment separately:** no automatic merge to master or Vercel deployment.

## 6. Explicit no-go conditions

Phase 14 must remain **NOT VERIFIED / HOLD** if any of the following occurs:
- a duplicate invoice, payment, allocation, return, cash or stock effect;
- same-key/different-payload accepted without deterministic rejection;
- committed request cannot return a stable replay result after response loss;
- an RPC path lacks durable server-side idempotency proof;
- variant update/archive reaches the unsafe maintenance RPC while F14-04 is active;
- a stale lease holder can acknowledge or release another worker's claim;
- Change Feed cursor advances despite a failed local apply;
- stock, cash, debt or party balances do not reconcile;
- lock/deadlock behavior is assumed from static review without session evidence;
- tests are run against production or real shop records.

## 7. Boundaries retained

- No edits to SQL/migrations or database schema in F14-11.
- No Supabase production calls or database sessions.
- No accounting formula changes and no `src/domain/` implementation changes.
- F14-04 variant update/archive fail-closed guard remains unchanged.
- No changes to the eight existing stores or ten accounts.
- No tests, lint, typecheck, build or practical device tests are run in this preparation step.
- No merge to `master`, no master update, and no Vercel deployment.

## 8. Verification statement

F14-11 is complete as a documentation and traceability deliverable only. It aligns the F14-09 21-event static RPC matrix and F14-10 seven-scenario test plan with the phase-wide acceptance gates. It does not mark those tests as passed and does not close the outstanding P0/P1 runtime risks.
