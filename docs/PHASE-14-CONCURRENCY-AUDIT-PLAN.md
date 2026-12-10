# Phase 14 — Financial, inventory, and multi-device concurrency audit

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Required base:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Disposition:** F14-02 and F14-03 implementations are recorded in sections 8 and 9; F14-01 and F14-04 through F14-08 remain open.  
**Execution policy:** Do not run the full test suite, lint, typecheck, build, practical device tests, or deploy until all planned development stages are complete. No SQL or production database changes are authorized by this audit.

## 1. Scope inspected

Application/domain:
- `src/domain/operations.ts`
- `src/domain/inventory.ts`
- `src/domain/closing.ts`
- `src/domain/types.ts`
- `src/domain/operations.test.ts`
- `src/domain/inventory.test.ts`

Synchronization:
- `src/data/syncOutbox.ts` and `syncOutbox.test.ts`
- `src/data/syncWorker.ts` and `syncWorker.test.ts`
- `src/data/storeChanges.ts` and `storeChanges.test.ts`
- `src/data/applyStoreChanges.ts` and `applyStoreChanges.test.ts`
- `src/data/storeSnapshot.ts`, `storeHydration.ts`

Database test coverage reviewed (read-only):
- sale, purchase/payment, cancellation, return, inventory/cash integrity: tests 10, 20, 30, 40, 50
- inventory, cash, expense, sale/purchase, payment, return/cancellation sync wrappers: tests 60, 70, 80, 90, 110
- multi-device identity mapping, incremental feed, catalog conflict guard: tests 150, 160, 170
- related access-control/security suites exist separately and are not being modified.

Relevant server RPC definitions reviewed:
- atomic sale, purchase, payment, sale-return, purchase-return, and cancellation routines
- inventory damage/stock-count wrappers and guards
- variant-aware sale/purchase/return/cancellation routines
- product-variant maintenance RPCs.

## 2. Current safety mechanisms found

### Local transaction boundary
Financial and stock operations in `operations.ts` use Dexie read-write transactions that include the affected ledger tables and `syncOutbox`. The local ledger mutation and enqueue of its sync event therefore commit or roll back together on one device. Operation idempotency is checked against `[storeId+idempotencyKey]` before writing.

This is a per-device IndexedDB guarantee only. It is not a cross-device lock and does not make two disconnected local databases mutually serializable.

### Durable Outbox
- `enqueueSyncEvent` deduplicates by `storeId + idempotencyKey` and rejects a reused key with a different event type/payload.
- `claimSyncEvents` leases due pending rows and expired processing rows in a Dexie transaction; default lease is 30 seconds.
- Acknowledgement and release require the exact active lease token and a lease that has not expired. F14-03 adds conditional lease renewal while a worker is awaiting remote work.
- Failures increment attempts and use bounded exponential backoff; only the recognized catalog optimistic-conflict message becomes `conflict`.
- `processSyncQueue` processes events sequentially within one invocation. F14-03 renews the active lease every 10 seconds while dependencies/RPC work is pending, using a 30-second lease.
- `processStoreSync` refuses to pull remote changes while any local Outbox row remains. This protects unsent local work, but also means one permanently failing event can block all pull progress.

### Server-side financial and stock serialization
The inspected RPCs generally use an `operation_requests` idempotency record keyed by store and event key, compare request hashes, and lock shared rows with `FOR UPDATE`. Specific patterns include:
- sales/purchases lock product rows in stable product-ID order and lock referenced variant rows before stock mutation;
- payment locks target debts in stable debt-ID order before allocating;
- sale/purchase returns lock the source invoice and its lines, then protect affected debt/cash/product rows;
- cancellation locks the source invoice and relevant ledger/stock rows;
- stock-count wrapper locks the product mapping and product row, then checks the expected system quantity before applying;
- catalog product edits have a dedicated optimistic base-state guard, and test 170 verifies stale edits are rejected while stock-only changes do not count as catalog edits.

These are strong building blocks, but the existing pgTAP suites primarily exercise sequential calls/replays. They do not prove all two-session interleavings.

## 3. Findings and risk register

### P0 — Must resolve before commercial multi-device claims

**F14-01 — No true concurrent-session acceptance suite.**  
Existing SQL tests verify idempotent replays, stock/debt/cash invariants, row-lock-aware routines, and conflict behavior, but the reviewed suites invoke calls sequentially in one test transaction. They do not establish the outcome of two genuinely overlapping database sessions. Add a dedicated concurrency harness using two independent database connections (or a controlled pgbench/script harness) against an isolated test database. Do not run it against production.

**F14-02 — Stale local financial/inventory events can block pull indefinitely.**  
A server-side sale can reject an event after another device has consumed the available stock. The generic worker failure path releases unrecognized errors back to `pending`; `processStoreSync` then blocks the pull while that row remains. This is safe against silent overwrite, but the user needs a durable, explicit recovery classification for business conflicts (for example, stale stock/insufficient cash/debt changed) versus transient network failures and malformed/permanent payloads. Do not automatically discard or recalculate a financial event: preserve it for explicit resolution and audit.

**F14-03 — Lease expiry during a slow RPC can cause concurrent replay.**  
The worker uses a 30-second lease with no heartbeat/renewal. A second worker can reclaim an expired event while the first RPC is still running. Lease-token checks prevent the stale worker from acknowledging/releasing the newer claim, but both requests may reach the server. Existing server idempotency is the duplicate-effect barrier and must be tested under overlapping requests for every event family, not assumed from sequential replay tests.

### P1 — High-priority correctness and conflict coverage

**F14-04 — Product variant edits lack optimistic base-state/idempotency protection.**  
The variant maintenance RPCs lock the row but do not accept a base variant snapshot or compare an expected version. The event key is validated, but the reviewed RPC body does not persist an operation-request hash/result for replay. Concurrent edits can therefore serialize as last-write-wins. This is a known limitation to address with a separate reviewed design; do not silently change variant business semantics.

**F14-05 — Financial and inventory race matrix is incomplete.**  
The domain tests cover many sequential invariants (replay, partial payments, returns, cancellation, stock counts, negative-stock policy, weighted stock value), but they do not model two independent devices issuing conflicting operations from stale local state. Add targeted scenarios for same-product sales, sale vs purchase, damage/count vs sale, payment vs payment on the same debt, payment vs return/cancellation, and concurrent cash outflows/refunds.

**F14-06 — Lock-order/deadlock behavior needs explicit verification.**  
The variant-aware sale/purchase RPCs visibly lock product rows in stable product-ID order and variant rows in stable variant-ID order; payment and return routines also order selected debt/line locks. Audit all remaining lock acquisition paths (especially mixed invoice, debt, cash, product and variant operations) for a consistent order. Add deadlock/retry tests with reversed multi-product input order. A database deadlock rollback must be treated as retryable without changing the original event key.

### P2 — Operational and reconciliation coverage

**F14-07 — Local optimistic results vs server-authoritative results.**  
Some sync wrappers compare authoritative server results with the locally recorded ledger (notably stock damage/count). Define expected behavior when server state has moved since the local operation: reject without partial remote writes, retain the local event, surface a clear resolution path, and verify that later change-feed pulls do not overwrite pending local work.

**F14-08 — Reconciliation after interrupted push/pull.**  
Test crash points after remote RPC commit but before local acknowledgement, after acknowledgement but before pull, and during a multi-change revision. Confirm same-key replay, atomic cursor/row application, no revision gaps, and no partial parent/line records.

## 4. Proposed phase 14 test matrix

| Area | Two-device/concurrent scenario | Required invariant |
|---|---|---|
| Stock sale | Two sessions sell the same last units with different keys | At most available stock is committed when negative stock is disabled; no duplicate stock/cash/debt rows |
| Same-key sale | Same request/key submitted simultaneously | One logical sale and one set of side effects; both callers receive the same result |
| Same-key mismatch | Same key, different sale/payment payload | One request wins; the other gets explicit key-reuse rejection; no extra side effects |
| Sale vs purchase | Concurrent operations on same product | Serialized stock quantity/value and ledger movements reconcile |
| Damage/count vs sale | Inventory adjustment races a sale | Expected-state guard rejects stale adjustment; no partial movement |
| Partial payments | Two payments target the same remaining debt | Total applied amount never exceeds debt; customer/supplier balance and cash reconcile |
| Payment vs return/cancel | Same invoice/debt is paid while another session returns/cancels | One valid serialized outcome; no negative debt/balance or double refund |
| Cash outflows | Purchase, expense, withdrawal, supplier payment, and refund race | Cash policy is enforced against the locked current balance |
| Variant stock | Concurrent sales/returns against same variant | Variant and parent aggregate stock/value remain consistent |
| Variant catalog edits | Two devices edit same variant from same base | Explicit conflict, not silent last-write-wins, once a reviewed guard is implemented |
| Long RPC/lease | First worker exceeds lease; second worker reclaims same event | Server effects occur once; stale lease holder cannot ack/release new claim |
| Change feed | Concurrent transactions create adjacent store revisions | Each revision is applied atomically and exactly once; no skipped cursor |

## 5. Implementation sequence (no accounting formula changes)

1. Add a typed server-error classifier and durable conflict/recovery state design for non-catalog financial/stock conflicts. Preserve event payload, event ID, idempotency key, and retry history. No automatic discard or automatic re-price/re-allocation.
2. F14-03 adds lease renewal and expiry-aware compare-and-set semantics. Verify behavior with two workers and delayed RPC responses.
3. Design variant optimistic concurrency/idempotency separately, with explicit expected-base data and request replay semantics. Any SQL migration requires a separate authorization and review; none is included in this branch audit.
4. Add isolated two-session database tests and local deterministic worker interleaving tests.
5. Add reconciliation assertions for stock quantity/value, parent/variant aggregates, debt remaining, party balances, cash balance, stock/cash movements, audit rows, operation request rows, identity mappings, and store revision cursor.
6. Only after implementation is complete, run the full test suite, database tests, lint, TypeScript, production build, and practical two-device acceptance. Vercel remains last and requires separate approval.

## 6. Guardrails

- No edits to `src/domain/` in this audit step; no accounting formula changes.
- No SQL/migration edits, Supabase production calls, or changes to production records.
- No merge to master, no Vercel deployment.
- Phase 13 remains on its own branch; phase 14 starts from the specified master baseline and does not include phase 13's unmerged commits.
- The eight existing stores and ten accounts are not to be deleted, reset, or modified.

## 7. Verification status

This document records the source audit, implementation plan, and F14-02 code changes. No tests, lint, typecheck, build, database execution, or practical device tests were run. No claim of runtime success is made.

## 8. F14-02 implementation status

**Implementation added on this branch; runtime verification remains deferred.**

### Error classification and durable Outbox handling
- Added `src/data/syncErrors.ts` with typed categories: `business_conflict`, `transient`, and `permanent`.
- The classifier recognizes the actual financial/inventory RPC rejection tokens present in the reviewed migrations, including insufficient product/variant stock, stock-count expected-state mismatch, debt/payment state changes, return quantity/amount limits, and cash-balance constraints.
- Known malformed payload, invalid argument, authorization, role, and idempotency-key-reuse errors are terminal permanent failures.
- Network/timeout/connection failures, retryable SQLSTATE families, HTTP 408/425/429/5xx, and unknown errors remain retryable. Unknown failures deliberately default to transient rather than being silently terminalized.
- `releaseSyncEvent` stores terminal business/permanent failures as `status: conflict` with `failureCategory`, `lastError`, incremented `attempts`, and cleared lease. The original event ID, event type, payload, and idempotency key remain unchanged.
- Transient failures remain `pending` with bounded exponential backoff and preserve the original event identity/payload.

### Change-feed progress around terminal conflicts
- `processStoreSync` still blocks pull while any event is pending or processing, but proceeds when the only remaining Outbox rows are terminal conflicts.
- `applyStoreChangeTransaction` similarly blocks active local writes, but pins local entity IDs explicitly present in conflict payloads (plus invoice-line children of a pinned parent) so the feed does not silently overwrite the rejected record while unrelated ledger rows continue flowing.
- Unrelated rows in the same server transaction continue to apply, and the complete transaction revision/cursor remains atomic. Conflict rows remain in Outbox for explicit review; no automatic retry, discard, repricing, reallocation, or accounting recalculation was added.

### Authored tests (not executed)
- `syncOutbox.test.ts`: business conflict becomes durable conflict; permanent validation failure becomes durable conflict; original event key/payload/attempt count are preserved; terminal rows are not claimable.
- `syncWorker.test.ts`: when a business-conflicted sale references a local product, the change feed advances, preserves that local product row, applies an unrelated product from the same server transaction, and retains the conflict event.
- Existing transient retry and catalog-conflict tests remain in place.

### Explicit limits
- A terminal conflict is not resolved by this change. A later owner-facing/manual resolution workflow is still required.
- Pinning uses local IDs found in the persisted conflict payload and the mapped local parent ID for invoice-line children. Other related ledger rows may still arrive; this is a conservative row-level protection mechanism, not a general-purpose three-way merge. Financial conflict resolution/reconciliation remains a separate follow-up.
- If a business error token is not recognized, it defaults to transient retry. The token list should be extended only from documented server responses and covered by tests.
- This change does not modify SQL/RPC behavior, accounting formulas, product/domain operations, production data, or server idempotency semantics.
- No test, lint, typecheck, build, live database, or two-device run was performed.

## 9. F14-03 lease renewal during long-running RPCs

**Implementation added on this branch; tests are authored but intentionally not executed.**

### Lease renewal and fencing
- Added `renewSyncEvent(id, leaseToken, leaseMs, now)` in `src/data/syncOutbox.ts`.
- Renewal succeeds only when the row is still `processing`, the supplied token exactly matches, and the existing lease has not expired at the renewal timestamp. It extends only `leaseExpiresAt` and `updatedAt`; event identity, payload, attempts, and `idempotencyKey` remain unchanged.
- `processSyncQueue` now renews each active claim every 10 seconds with a 30-second lease while dependency checks and remote RPC work are pending.
- Before acknowledgement, the worker stops the heartbeat, awaits any renewal already in flight, and refuses to acknowledge if renewal reported a lost lease.
- Acknowledgement and release now also require an unexpired lease in addition to the exact token. An expired or superseded worker cannot delete, retry, or overwrite the row owned by a newer claim.
- If the worker loses its lease, it leaves the row for the current/new owner rather than releasing it with a stale token.

### Tests authored (not executed)
- `syncOutbox.test.ts`: renews a live matching lease; rejects a mismatched token; rejects acknowledgement/release after expiry; reclaims with a new token; proves the old token cannot renew, acknowledge, or release the newer claim.
- `syncWorker.test.ts`: holds a remote RPC pending beyond the original lease interval, advances the heartbeat clock, verifies the lease extension and unchanged event key/payload, then resolves the RPC and verifies successful acknowledgement.
- No tests, lint, typecheck, build, database tests, or practical multi-device tests were run, per the staged verification policy.

### Limits and safety notes
- Browser suspension, device sleep, process termination, or an RPC that outlasts the renewed lease can still allow a second worker to reclaim and submit the same event.
- A heartbeat is a client-side lease extension, not a distributed lock around the remote RPC. Stable `idempotencyKey` is preserved, but exactly-once remote execution is not claimed; server-side idempotency and overlapping-request behavior still require isolated verification.
- No SQL, Supabase, `src/domain/`, accounting formula, production data, master, or deployment changes are part of F14-03.

## 10. F14-04 variant edit concurrency — diagnosis and fail-closed protection

**Diagnosis**
- Local `updateProductVariant` captures `baseVariant: current` in the Outbox payload, and local archive does the same. This is useful evidence but is not a cross-device guard.
- The worker validates immutable identity/stock fields from the payload, but the current `update_product_variant_sync_event` RPC call sends only the new editable values and event key. It does not send `baseVariant`, an expected revision, or an expected `updated_at`.
- The reviewed migration `202612090012_product_variant_maintenance.sql` locks the row with `FOR UPDATE`, then updates it without comparing its pre-update editable values against the caller's expected base. The row lock serializes requests but does not prevent last-write-wins.
- Change Feed carries current productVariant rows and can preserve locally conflicted rows, but it cannot make the preceding remote update conditional.

**Protection implemented without SQL changes**
- The worker now fails closed for `productVariant.updated` and `productVariant.archived` before calling the existing RPCs, using the explicit marker `product_variant_concurrency_guard_required`.
- F14-02 classifies this marker as a business conflict. The original event, payload, `baseVariant`, and `idempotencyKey` remain in Outbox with `status: conflict`; the conflict row can be pinned by the existing Change Feed conflict protection.
- Variant creation and stock/transaction flows are not blocked by this guard.
- This is an intentional safety hold, not a completed remote compare-and-swap implementation: edits/archives will not sync until a separately reviewed migration adds a server-side expected-base/version comparison and returns a stable conflict result. Do not remove this gate merely to restore syncing.

**Tests authored (not executed)**
- `syncWorker.test.ts` covers both variant update and archive events: neither reaches RPC; both become retained business conflicts with their original payload and keys.
- No domain, SQL, Supabase production, or data changes were made. Full tests, lint, typecheck, build, and practical two-device verification remain deferred.


## 11. F14-05 local financial and inventory interleaving tests

**Test scenarios authored; execution intentionally deferred.** Added `src/domain/financialConcurrency.test.ts` with independent idempotency keys and overlapping `Promise.allSettled` calls against the same local Dexie database:

1. **Two sales against the last unit:** exactly one sale may commit with negative stock disabled; the product cannot go below zero and only one sale/outbox event is recorded.
2. **Two payments against one debt:** competing payments each request more than the remaining debt can accept together; only one payment may commit, and customer balance plus debt remaining must agree.
3. **Sale racing a stock count:** both operations must commit with both audit/outbox records retained. The final quantity is allowed to reflect either valid serialized order because the count's observed physical quantity is a separate input; the test does not impose a new accounting rule.
4. **Return racing cancellation:** exactly one operation may commit for the same sale. If the return wins, the sale remains uncancelled and stock reflects the return; if cancellation wins, no return is created and stock is restored by cancellation.
5. **Two cash withdrawals:** only one withdrawal may commit when each request exceeds the combined available balance; cash balance and withdrawal movement count must reconcile.

The tests use the existing domain operation APIs and assertions only. No production/domain implementation or accounting formulas were changed. The F14-04 product-variant update/archive fail-closed guard is untouched.

### Verification boundary

These are deterministic **same-browser/local IndexedDB transaction-interleaving tests**, not proof of two independent devices or two PostgreSQL sessions. They exercise local Dexie transaction serialization and atomic ledger-plus-Outbox writes. They do not establish remote row-lock behavior, deadlock handling, or cross-device isolation. Those require a separate isolated database concurrency harness and must never run against the production project.

No tests, lint, typecheck, build, database execution, practical device test, SQL/migration edit, Supabase production call, master update, or deployment was performed for F14-05.


## 12. F14-06 lock-order review and reversed-input tests

### Reviewed lock paths (read-only)

- **Sales** (`202612070003_phase9_atomic_sales_rpc.sql`) and **purchases** (`202612070004_phase9_atomic_purchase_rpc.sql`) acquire product row locks using `ORDER BY p.id FOR UPDATE`. This is a stable product-key order for those multi-product operations.
- **Payments** (`202612070005_phase9_atomic_payments_rpc.sql`) locks the target debt set using `ORDER BY d.id FOR UPDATE`, and processes allocations using `ORDER BY x.debt_id`. This is a stable debt-key order. The local domain path currently sorts debts by `dateKey`, which is an allocation policy and not evidence of PostgreSQL row-lock order.
- **Sale cancellation** (`202612070010_phase9_controlled_cancellations.sql`) locks the sale, its debt, then the cash account (when cash was paid), then sale lines ordered by `product_id` before changing product rows.
- **Purchase cancellation** locks the purchase and supplier debt, then pre-locks all affected products ordered by `p.id`; it may upsert the cash account later when refunding cash.
- **Sale returns** lock the source sale and its lines ordered by sale-line ID; credit returns lock the related debt before iterating product updates. The per-line product locks follow source-line ID order, not an explicit product-ID order.
- **Purchase returns** lock the source purchase and its lines ordered by purchase-line ID; credit returns lock the related supplier debt before product updates. Per-line product locks follow purchase-line ID order, not an explicit product-ID order. Cash settlement upserts the cash account after product updates.
- **Inventory adjustment wrappers** lock entity mappings and then the mapped product for the relevant single-product operation. This review did not establish a multi-product lock cycle in those single-product paths.

### High-priority candidate lock inversion — not fixed in this phase

The reviewed cancellation/return paths do not all follow one cross-operation resource order:

- Sale cancellation can hold the store cash-account row before waiting for a product row.
- Purchase cancellation can hold one or more product rows before its later cash-account upsert.
- Cash purchase return similarly updates products before its cash-account upsert.

Therefore, overlapping operations in the same store that touch a common product and cash account can form a candidate cycle: one transaction holds cash and waits for product, while another holds product and later waits for cash. Multi-product return paths also acquire product rows by source-line ID rather than globally sorted product ID, which leaves a separate reversed-product-order risk across different source invoices. These are source-level lock-order findings, **not a reproduced PostgreSQL deadlock**; the real outcome depends on the exact rows, branches, and transaction overlap.

A safe remediation likely requires a separately reviewed SQL migration that establishes one global order for cash-account and product locks, and pre-locks the full distinct product set in ascending product ID before per-line updates in return paths. No SQL was changed here, and no production or remote database was accessed. Do not treat this as resolved or remove any existing safety gate.

### F14-06 tests authored (not executed)

Added two cases to `src/domain/financialConcurrency.test.ts`:

1. Two overlapping sales submit the same two products in opposite line order. The test expects both local transactions to complete and both product quantities and sale records to reconcile.
2. Two overlapping payments compete across two debts belonging to the same customer. The test expects one request to commit, one to reject when the remaining debt is insufficient, and the aggregate customer/debt balance to remain consistent.

These tests cover local Dexie transaction interleaving and reversed request ordering. They do **not** reproduce PostgreSQL row-lock inversion, nor do they prove absence of server-side deadlocks. A true regression test needs two independent PostgreSQL sessions in an isolated test database, with controlled barriers/timeouts and explicit observation of lock waits/deadlock SQLSTATE. Existing `supabase/tests/` files are sequential pgTAP tests; none were modified because this phase explicitly prohibits SQL edits.

### Verification boundary

No tests, lint, typecheck, build, SQL execution, database test, two-session concurrency harness, Supabase production call, migration, `src/domain/` implementation, master update, or deployment was performed for F14-06. The F14-04 variant update/archive fail-closed guard remains unchanged.

## 13. F14-07 unified lock-order proposal and isolated deadlock test design

**Status: source audit and design only. No SQL, domain implementation, database execution, or production access.**

### Source-level observations

- Sale and purchase posting lock the operation-request row, then referenced product rows in ascending product UUID; debt/party and cash effects occur later.
- Payment locks its operation-request row, then all target debt rows in ascending debt UUID, updates the party balance, and later upserts the store cash account.
- Sale cancellation currently locks the sale header, related debt, then cash when refunding, and only afterwards processes sale lines/products.
- Purchase cancellation locks the purchase header and debt, then affected products in ascending product UUID; a cash refund occurs later.
- Return paths lock source invoice and lines, then debt where applicable, then products through source-line iteration. This is not necessarily global product UUID order; cash settlement may occur after product updates.

The cash-before-product and product-before-cash sequences are a candidate lock inversion, not a reproduced PostgreSQL deadlock. Exact behavior depends on overlapping rows, branch conditions, implicit locks, and timing.

### Proposed canonical hierarchy for a separately authorized SQL review

1. Store-scoped idempotency / operation_requests row.
2. Source invoice and return headers, ordered by a fixed table rank and then UUID.
3. Complete source-line set, ordered by line UUID.
4. Complete distinct debt set, ordered by debt UUID.
5. Customer/supplier party rows, using one documented stable sub-order.
6. Store cash-account row.
7. Complete distinct product set, ordered by product UUID.
8. Complete distinct variant set, ordered by variant UUID, with parent product before child variant.
9. Dependent movements, allocations, audit rows, request completion, and change-feed effects.

Rules: an operation may omit a resource class, but must not acquire a higher-ranked class after a lower-ranked one. Lock complete distinct row sets before iterating lines. Source-line order is not a substitute for global product order. Inspect triggers, foreign-key checks, helper functions, and unique-index conflict paths for implicit locks. Any deadlock retry must reuse the same idempotency key and exact original payload. This hierarchy must not change accounting formulas, allocation policy, stock valuation, return eligibility, or cash policy. Record exceptions for review rather than silently changing behavior.

### Isolated two-session PostgreSQL test design

**Environment:** disposable local PostgreSQL/Supabase database or a separate throwaway project only, with reviewed migrations applied there. Never use production credentials, production store IDs, or the eight existing stores / ten accounts.

**Fixture:** create one test store, one cash account, two products (P-A/P-B), and source invoices supporting a cash sale cancellation and a cash purchase cancellation/return. Use separate authenticated connections and distinct idempotency keys.

**Controlled overlap:** session A invokes sale cancellation; session B invokes cash purchase cancellation or cash purchase return. Use test-only barriers at the cash/product lock boundary, or harness-level advisory locks that do not modify application rows, to arrange the candidate inversion. Apply statement and overall timeouts; capture pg_stat_activity, pg_locks, server logs, and SQLSTATE. Include a non-overlapping control pair to validate the harness.

**Expected evidence:** before remediation, report a deadlock only if a controlled run actually returns SQLSTATE 40P01 and capture the wait cycle; otherwise report not reproduced. After a future reviewed canonical-order migration, assert bounded completion or a documented business rejection, no 40P01, and no partial effects.

**Reconciliation:** invoice/return/cancellation status; product quantity and stock value; debt remaining and party balance; cash balance; stock/cash movements; audit rows; operation-request result; and store revision/change-feed state. An aborted transaction must leave no partial effects. Retry only with the same idempotency key and byte-equivalent payload, producing at most one logical effect.

### Safety and verification boundary

This is a design only. No two-session harness or SQL test file was added because SQL changes are not authorized in this step. A future migration must audit all affected RPCs and implicit lock sources as one reviewed change set. The F14-04 fail-closed guard for productVariant.updated and productVariant.archived remains mandatory and must not be bypassed.

No tests, SQL commands, database sessions, migrations, domain implementation, lint, typecheck, build, master update, merge, or deployment were performed.

## 14. F14-08 interruption recovery and remote-commit/local-ack failure plan

**Status: source inspection and test design only. No implementation, SQL, database execution, or production access.**

### Existing recovery properties observed

- Each Outbox row is durable before the worker claims it. Claiming changes status to processing and assigns a lease token/expiry; it does not replace the event ID, payload, or idempotencyKey.
- The worker calls the remote RPC using the stored event idempotencyKey. Only after the RPC resolves successfully does it call acknowledgeSyncEvent, which deletes the Outbox row only when status, lease token, and unexpired lease still match.
- If the RPC rejects, releaseSyncEvent classifies the failure. Transient failures return to pending with backoff; business/permanent failures remain as conflict. Both retain the original event identity, payload and key.
- If the server commits but the response is lost, the client cannot distinguish that from a failed request. The Outbox remains/reappears eligible for replay; safety therefore depends on the server RPC recognizing the same idempotencyKey and returning the original committed result without applying a second logical effect. Client retry alone does not prove exactly-once behavior.
- The lease heartbeat reduces accidental overlap, but suspension, process termination, or a request outliving the renewed lease can still permit another worker to reclaim and replay the same event. Lease tokens fence local acknowledgement/release, not the remote side effect.
- Change-feed pull is attempted only after push. Active pending/processing Outbox rows block pull; terminal conflicts are retained and allow unrelated feed progress while referenced local rows are pinned.
- Each downloaded change transaction is applied with its cursor advancement inside one Dexie read-write transaction. A local failure rolls back both rows and cursor. Replaying an already-applied revision is treated as already_applied; a revision gap fails closed.

### Interruption points and expected recovery

| Interruption point | Durable local state | Expected recovery |
|---|---|---|
| Before claim / before RPC | pending Outbox row with original key and payload | Next worker claims and sends it |
| After claim, before RPC | processing row with lease | After lease expiry, another worker reclaims it |
| During request, server did not commit | processing row until release/lease expiry | Retry same request after transient backoff or lease reclaim |
| Server commits, response is lost | client still has processing row | Replay exact same event and key; server returns prior result |
| RPC returns success, process stops before local acknowledge | processing row remains | Reclaim/replay same key; then acknowledge |
| Lease expires while RPC is still running | row may be reclaimed by a newer worker | Requests may overlap; only current lease owner may acknowledge locally |
| Acknowledge transaction succeeds, response to caller is lost | Outbox row is already deleted | Next run does not resend that event |
| Pull response downloaded, local apply not started | cursor unchanged | Download again from same cursor |
| Local feed apply fails midway | rows and cursor must roll back together | Retry same remote revision |
| Local feed apply commits, caller stops before next transaction | rows and cursor advanced atomically | Next pull starts at advanced cursor |

### Required test matrix for the final isolated verification stage

1. **RPC commit then dropped response:** remote endpoint commits once, then simulates a connection reset before returning. Worker must retain/retry the same event; server-side idempotency must return the first result and create one logical effect.
2. **RPC success then worker crash before acknowledge:** stop the worker after successful RPC resolution but before acknowledgeSyncEvent. Expire/reclaim the lease and process again. Assert stable event ID, idempotencyKey and byte-equivalent payload, one remote logical effect, and eventual local Outbox removal.
3. **Delayed RPC beyond lease:** allow heartbeat renewals, then suspend/stop the worker so lease expires while the request remains in flight. Start a second worker. Assert only one server-side effect for the same key; stale worker cannot acknowledge or release the newer lease.
4. **Acknowledge success with lost local response:** commit Outbox deletion, then simulate caller interruption. A subsequent queue pass must not resend the event.
5. **Transient failure before server commit:** return a retryable network/5xx error without committing. Assert pending status/backoff and later successful replay with unchanged key/payload.
6. **Permanent/business rejection:** assert conflict status and retention of the original event/key/payload; do not silently delete or auto-retry the event.
7. **Pull download interruption:** interrupt after download but before local transaction. Assert cursor unchanged and same revision is fetched again.
8. **Pull local-apply interruption:** inject failure between row writes inside the Dexie transaction. Assert no partial feed rows and unchanged cursor; retry and assert all rows plus cursor commit together.
9. **Pull commit then process stop:** allow applyStoreChangeTransaction to commit, then stop before the outer loop continues. Next pull must start at the new cursor and not duplicate the prior revision.
10. **Restore/replay interaction:** export while processing, restore through the portable backup path, and assert processing is normalized to pending, lease metadata cleared, while event ID/key/payload/attempts are preserved. Replay still requires server-side same-key idempotency.

### Assertions and evidence

- Compare the original Outbox event ID, eventType, storeId, idempotencyKey and canonical payload before/after every retry. Never generate a replacement key for a retry.
- Assert at most one logical server-side business effect per store-scoped idempotency key: invoice/payment/return/debt rows, cash and stock movements, balance changes, audit rows, entity mappings and store revision/change-feed entry.
- Verify server response replay semantics for concurrent duplicate requests and for a committed request whose response was lost. If any RPC only validates key shape without persisting/deduplicating the key, mark that event path unsafe for automatic replay until separately reviewed.
- Verify transient retry and terminal conflict remain distinct. Unknown/network errors must not discard an event. Conflicts remain visible for explicit resolution.
- Verify local feed row writes and cursor movement are atomic; no cursor may advance when any row in that remote transaction fails validation or persistence.
- Record event timelines, lease token changes, request keys, server operation-request records/results, and before/after ledger balances in the disposable test environment.

### Safety boundary and unresolved dependency

No source implementation change is justified by this audit alone. The key unresolved dependency is server-side idempotency coverage for every RPC used by applyEvent, including simultaneous same-key requests and replay after commit/response loss. This must be proven from the actual server handlers and tested on a disposable database before claiming no-loss/exactly-once semantics. Do not infer that a stable client key guarantees server deduplication.

Do not change SQL, Supabase production, accounting rules, src/domain implementation, or F14-04 variant update/archive fail-closed guard in F14-08. No tests, lint, typecheck, build, database sessions, merge, master update, or Vercel deployment were performed.


## 15. F14-09 RPC idempotency coverage audit

See `docs/PHASE-14-F14-09-RPC-IDEMPOTENCY-COVERAGE.md` for the event-by-event 21-type matrix, static evidence, caveats, and isolated verification plan.


## 16. F14-10 concurrent RPC idempotency test plan

See `docs/PHASE-14-F14-10-CONCURRENT-RPC-IDEMPOTENCY-TEST-PLAN.md` for isolated two-session scenarios covering identical and mismatched payloads, commit/response-loss replay, financial/inventory effect uniqueness, productVariant creation, rollback atomicity, store scope, and pass/fail evidence. This is a plan only; no test database was exercised.


## 17. F14-11 final alignment and acceptance gates

See `docs/PHASE-14-F14-11-PHASE-14-ACCEPTANCE-GATES.md` for the consolidated F14-01–F14-10 status, mapping of the 21 RPC events to the seven F14-10 scenarios, mandatory acceptance gates A–I, no-go conditions, and deferred isolated verification order. Phase 14 remains NOT VERIFIED until those gates have evidence.


## 18. F14-12 final sync, tenant-isolation and dependency audit

See `docs/PHASE-14-F14-12-FINAL-SYNC-AUTH-DEPENDENCY-AUDIT.md` for the read-only path review, confirmed variant dependency scheduling gap, unsupported customer/supplier update events, authorization evidence boundary, and impact on gates A–I. F14-12 closes documentation only; Phase 14 remains NOT VERIFIED / HOLD. No source or SQL changes are included.


## 19. F14-13 product-variant dependency scheduling

**Status: source change and focused tests authored; not executed.** F14-13 closes the client-side scheduling gap identified as F12-A without changing RPC contracts, financial/domain rules, SQL, or production data.

### Dependency changes

- `productVariant.created` now declares the parent product mapping (`variant.productId`) as a prerequisite. The worker will leave the event waiting while that product mapping is absent, rather than reaching the RPC preparation step and discovering the missing parent mapping there.
- The shared invoice-line dependency collector now adds a `productVariant` mapping prerequisite whenever a line contains a non-null `variantId`. This applies to `sale.created`, `purchase.created`, `sale_return.created`, and `purchase_return.created`.
- Lines without a selected variant retain their previous product-only dependency behavior. Duplicate dependencies continue to be deduplicated by entity type and local ID.
- This is dependency scheduling only. It does not alter payloads, stock/accounting calculations, RPC arguments, server idempotency, or conflict resolution.

### Focused tests authored

Updated `src/data/syncDependencies.test.ts` to cover:
1. A variant-create event is blocked while its parent product mapping is missing and becomes unblocked once that mapping is saved.
2. Sale, purchase, sale-return, and purchase-return events each include and wait for the referenced variant mapping.
3. Each invoice-line event becomes unblocked for that variant prerequisite after its mapping is saved.

### Safety and verification boundary

- No `src/domain/` changes.
- No SQL/migration changes and no Supabase or production database access.
- F14-04 fail-closed handling for `productVariant.updated` and `productVariant.archived` remains untouched.
- No changes to `master`, the eight existing stores, or the ten accounts.
- Focused tests are authored but not run. Full tests, lint, typecheck, build, practical multi-device verification, and Vercel deployment remain deferred until all planned development stages are complete.
- Phase 14 remains **NOT VERIFIED / HOLD** pending its acceptance evidence.


## 20. F14-14 dependency-wait queue fairness and worker handling

**Status: source changes and focused tests authored; not executed.** This work separates a missing prerequisite from an RPC failure so an event waiting for a product/variant mapping does not accumulate retry penalties or monopolize the front of the Outbox.

### Findings before the change

- The worker already iterated through every event claimed in a batch; a dependency miss did not break the loop, so independent events later in that same batch could still run.
- However, a missing mapping was raised as a generic error and sent through `releaseSyncEvent`. The Outbox therefore incremented `attempts` and applied exponential transient backoff (up to the existing cap), even though no RPC had been attempted and no business failure had occurred.
- Candidate selection was FIFO by `createdAt`. Repeatedly blocked older events could occupy a limited claim batch ahead of newer independent work, especially when the number of blocked rows exceeded the batch limit.

### F14-14 changes

- Added `deferSyncEvent` in `src/data/syncOutbox.ts`. It requires the current unexpired lease token, returns the row to `pending`, clears lease ownership, records the missing-dependency reason, and schedules another check after 30 seconds by default.
- Deferral preserves the event ID, event type, store, idempotency key, payload, and `attempts`. It does not classify the missing mapping as transient/permanent or increment retry count.
- Added optional `dependencyDeferredAt` metadata to the Outbox record. Claim ordering prioritizes ordinary due work before dependency-deferred rows; deferred rows are rotated by their most recent deferral time, so a repeatedly blocked prefix does not permanently occupy every limited batch while independent work is waiting.
- Updated `processSyncQueue` to stop the heartbeat and defer a missing-dependency event under its current lease, then continue to the next claimed event. Lease loss is still respected; a stale worker cannot defer another worker's claim.
- Actual RPC failures continue through the existing `releaseSyncEvent` classification and retry/conflict handling. A later non-dependency failure clears the deferral scheduling marker.

### Focused tests authored

- Outbox deferral preserves event identity, payload and zero retry attempts, and does not become claimable before its short deferral window expires.
- Queue-order test verifies that ordinary independent due work is selected ahead of rows already deferred for missing dependencies.
- Worker test creates a sale event whose product mapping exists but whose referenced variant mapping is missing, followed by an independent customer-create event; it asserts the customer RPC proceeds while the sale remains pending with zero attempts.
- These tests are authored only and have not been run.

### Safety and verification boundary

- No `src/domain/` changes, accounting formulas, stock calculations, or business RPC contracts.
- No SQL/migration edits, Supabase project access, or production database access.
- F14-04 remains intact: `productVariant.updated` and `productVariant.archived` stay fail-closed.
- No changes to `master`, the eight existing stores, or the ten accounts.
- Full tests, lint, typecheck, build, multi-device verification, and Vercel deployment remain deferred. Phase 14 remains **NOT VERIFIED / HOLD** pending acceptance evidence.


## 21. F14-15 deferred-event resume lifecycle

**Status: source change and focused lifecycle tests authored; not executed.** This step verifies the transition from dependency wait back to active processing without replacing the durable event identity.

### Lifecycle findings

- A mapping becoming available does not itself trigger a worker run or mutate the deferred Outbox row. The row remains pending until its `nextAttemptAt`; with the default F14-14 delay this is 30 seconds after deferral. A later worker pass claims it and rechecks all dependencies before preparing the RPC.
- This is bounded polling, not an immediate mapping-arrival wake-up. If the mapping arrives during the delay, the event waits only for the remainder of that delay and then can resume.
- The claim path already retains the stored event ID, event type, store ID, idempotency key, and payload. The worker passes the same stored `event.idempotencyKey` into the RPC event-key argument. On successful RPC completion, acknowledgement removes the Outbox row under the current lease token.
- The client can prove stable replay identity and that an acknowledged local row is not claimed again. It cannot prove that a server commit followed by a lost response has only one remote effect; that still depends on durable server-side idempotency and the isolated concurrent/replay tests specified by F14-09/F14-10.

### F14-15 changes

- When a dependency-deferred event is reclaimed, `claimSyncEvents` now clears `dependencyDeferredAt` on the claimed processing copy. This marks the transition back to active work; if the prerequisite is still absent, the worker defers it again and records a fresh deferral time.
- No new event or idempotency key is generated during resume. The same row is claimed, and its original event ID, event type, store ID, idempotency key, payload, and retry attempt count are preserved until acknowledgement or a genuine RPC failure.
- No eager wake-up or broad Outbox scan was added to `saveSyncEntityMapping`; the established short retry window remains the wake-up mechanism.

### Focused tests authored

- Outbox lifecycle assertion: after the deferral window, the reclaimed processing row has the original ID/type/store/key/payload and attempts, while `dependencyDeferredAt` is cleared.
- Worker lifecycle test: defer `productVariant.created` while its parent product mapping is missing; add the parent mapping; advance the clock through the 30-second delay; then assert the same event resumes, calls `apply_product_variant_sync_event` with the original `p_event_key` and correct remote parent ID, stores the variant mapping, and removes the acknowledged Outbox row.
- A subsequent worker pass is asserted not to call the RPC again after local acknowledgement.
- Tests are authored only and have not been executed.

### Safety and verification boundary

- No `src/domain/` changes, accounting/stock calculations, or financial business logic changes.
- No SQL/migrations, Supabase project access, or production database access.
- F14-04 remains fail-closed for `productVariant.updated` and `productVariant.archived`.
- `master`, the eight stores, and the ten accounts remain unchanged; no merge or Vercel deployment.
- Full tests, lint, typecheck, build, and practical multi-device/server replay verification remain deferred. Phase 14 remains **NOT VERIFIED / HOLD**.


## 22. F14-16 remote-commit / lost-response recovery

**Status: source-path audit and focused client test authored; not executed. No production RPC or database was called.**

### Observed client lifecycle

1. `processSyncQueue` claims an existing Outbox row. Claiming changes only processing/lease metadata; the event ID, event type, store ID, idempotency key and payload remain the stored values.
2. `applyEvent` builds the RPC arguments from that row and passes `event.idempotencyKey` as the RPC event-key argument (the exact argument name is RPC-specific, commonly `p_event_key`).
3. If the RPC returns a network/transport error after the server may already have committed, the worker treats the call as failed because it did not receive a usable success result. It enters the catch path and calls `releaseSyncEvent` while its lease is still valid.
4. For a transient error, `releaseSyncEvent` returns the same row to `pending`, increments attempts, applies the existing bounded exponential backoff, clears lease ownership, and preserves event identity/key/payload. The next claim reuses the same stored event and key; it does not enqueue a replacement.
5. If the RPC resolves successfully but the process stops before local acknowledgement, the row remains `processing` until lease expiry and is then reclaimable with the same event identity/key/payload. If local acknowledgement commits, the Outbox row is deleted and a later pass does not resend it.
6. A stale worker cannot release or acknowledge a row after another worker has acquired a different lease token. This fences local queue mutation, not remote side effects.

### F14-16 focused tests authored

- Extended the transient Outbox release test to assert preservation of event ID, type, store ID, idempotency key and payload, with only retry/lease metadata changing.
- Added a worker integration test for the ambiguous outcome: a fake RPC endpoint records a durable receipt and one logical effect on the first request, then returns a simulated network error (representing a lost response after commit). The worker must retain the original Outbox row. After backoff, the second request must have exactly equal RPC arguments; the fake endpoint returns the saved receipt for the same store/key, the worker acknowledges the row, and the simulated logical-effect count remains one.
- The fake receipt map is a test harness model of server idempotency. It is deliberately not evidence that the deployed SQL/RPC handlers implement that contract.

### Important limits / unresolved server evidence

- The client cannot distinguish “server rolled back / never committed” from “server committed but response was lost”. Retrying the same key is necessary, but is safe only if the specific server RPC atomically persists a store-scoped idempotency receipt and its business effect, checks a stable request fingerprint, and returns the original result for an identical replay.
- Reuse of the same key with a different payload must be rejected deterministically. Concurrent same-key requests must serialize/deduplicate, and a transaction rollback must not leave a receipt without its business effect (or vice versa).
- Static RPC coverage findings remain those documented in F14-09: the majority of reviewed event handlers have receipt-backed patterns, but `productVariant.created` was only partially covered by mapping replay and lacks the full durable request fingerprint/result proof. `productVariant.updated` and `productVariant.archived` remain blocked by F14-04. This F14-16 fake-endpoint test does not close those server-side gaps.
- A real proof requires isolated disposable-database tests for every RPC family, including commit-then-drop-response, exact replay, same-key/different-payload rejection, simultaneous duplicate requests, and atomic rollback/retry. Capture the single logical ledger effect and the stored receipt/result. Do not run these scenarios against production.

### Safety and verification boundary

- No production SQL, migration, Supabase RPC, or database session was changed or invoked.
- No `src/domain/` implementation or accounting/stock rules changed.
- F14-04 fail-closed guard for `productVariant.updated` and `productVariant.archived` remains mandatory.
- No change to `master`, the eight stores, or the ten accounts; no merge or Vercel deployment.
- Focused tests are authored only and have not been run. Full tests, lint, typecheck, build, and isolated server/database replay tests remain deferred.
- F14-16 closes the client retry-path review and documents the server proof still required; Phase 14 remains **NOT VERIFIED / HOLD**.


## 23. F14-17 Outbox idempotency-key coverage and server-proof register

**Status: read-only client/RPC routing audit and documentation update; no runtime implementation or SQL change.** This review covers the 21 entries in `SUPPORTED_EVENTS`, the Outbox record contract, worker RPC argument construction, and the existing F14-09 static migration review.

### Client key lifecycle

- `enqueueSyncEvent` requires a non-empty `idempotencyKey` (maximum 160 characters) supplied by its caller. It does not generate a key itself. The Outbox row ID is generated independently with `crypto.randomUUID()` when no ID is supplied; the row ID is not substituted for the idempotency key.
- Within a Dexie transaction, enqueue looks up `[storeId+idempotencyKey]`. Reuse for the same event type and JSON-equivalent payload returns the existing row; reuse with a different event type or payload is rejected. The compound index is store-scoped, not global.
- `SyncOutboxRecord.idempotencyKey` is required by the TypeScript record shape. Retry, lease release, dependency deferral, backup/restore and claim paths preserve the stored key and payload; they do not mint a replacement key.
- The worker passes the stored `event.idempotencyKey` to the RPC event-key parameter (the reviewed handlers use `p_event_key`). Several payload entities also carry a mirrored key and are checked against the Outbox key before RPC. That mirror is an additional consistency check, not the source of truth.
- Important boundary: this proves the key contract at the Outbox/worker boundary. A complete producer-by-producer audit of every caller that chooses the initial key remains a separate check; this step does not claim that the Outbox itself creates semantic operation keys.

### Event-to-RPC and server-proof classification

| Outbox event | Worker RPC route | Client key forwarding | Static server finding | Required next proof |
|---|---|---|---|---|
| `cash.opening_created` | `apply_cash_opening_sync_event` | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Isolated duplicate, key-reuse, lost-response and rollback tests |
| `product.created` | `apply_catalog_sync_event` | `p_event_key` | Catalog receipt + fingerprint + stored result | Same isolated receipt tests |
| `product.updated` | `apply_catalog_sync_event_with_conflict_guard` | `p_event_key` | Effect replay is receipt-backed; base snapshot is not included in delegated receipt fingerprint | Include base-state change and replay in isolated tests; retain fingerprint caveat |
| `product.archived` | `apply_catalog_sync_event_with_conflict_guard` | `p_event_key` | Same receipt-fingerprint caveat as product update | Same isolated tests |
| `productVariant.created` | `apply_product_variant_sync_event` | `p_event_key` | Partial: existing local mapping can replay, but no durable request fingerprint/result for the event key | Highest-priority isolated test: concurrent first create, identical replay, changed payload, mapping uniqueness and rollback |
| `productVariant.updated` | F14-04 gate; no RPC reached | Key remains stored in conflict row; no RPC argument sent | Unsafe server contract: no durable receipt/fingerprint or expected-base CAS | Keep blocked; requires separately approved server migration and isolated proof |
| `productVariant.archived` | F14-04 gate; no RPC reached | Key remains stored in conflict row; no RPC argument sent | Same unsafe contract as variant update | Keep blocked; requires separately approved server migration and isolated proof |
| `sale.created` | `apply_sale_sync_event` → `post_sale` | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Concurrent same-key, changed-payload, lost-response and wrapper rollback tests |
| `purchase.created` | `apply_purchase_sync_event` → `post_purchase` | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Same isolated wrapper tests |
| `payment.created` | `apply_payment_sync_event` → `post_payment` | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Same isolated wrapper tests; assert allocations once |
| `expense.created` | `apply_expense_sync_event` → `post_expense` | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Same isolated wrapper tests; assert cash movement once |
| `cash.withdrawal_created` | `apply_cash_withdrawal_sync_event` → `post_cash_adjustment` | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Same isolated wrapper tests; assert cash adjustment once |
| `sale_return.created` | `apply_sale_return_sync_event` → `post_sale_return` | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Same isolated wrapper tests; assert return/refund/stock effects once |
| `purchase_return.created` | `apply_purchase_return_sync_event` → `post_purchase_return` | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Same isolated wrapper tests; assert return/stock/cash effects once |
| `sale.cancelled` | `apply_sale_cancel_sync_event` → `cancel_sale` | `p_event_key` | Store-scoped cancellation receipt + fingerprint + stored result | Concurrent replay and commit/drop-response tests |
| `purchase.cancelled` | `apply_purchase_cancel_sync_event` → `cancel_purchase` | `p_event_key` | Store-scoped cancellation receipt + fingerprint + stored result | Same isolated cancellation tests |
| `inventory.damage_created` | `apply_inventory_damage_sync_event` (variant counterpart when selected) | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Test both product and variant RPC branches |
| `inventory.stock_count_created` | `apply_stock_count_sync_event` (variant counterpart when selected) | `p_event_key` | Receipt/operation-request + fingerprint + stored result | Test both product and variant RPC branches, including expected-stock replay order |
| `customer.created` | `apply_catalog_sync_event` | `p_event_key` | Catalog receipt + fingerprint + stored result | Isolated receipt and tenant-scope tests |
| `supplier.created` | `apply_catalog_sync_event` | `p_event_key` | Catalog receipt + fingerprint + stored result | Isolated receipt and tenant-scope tests |
| `debt.opening_created` | `apply_opening_debt_sync_event` | `p_event_key` | Store-scoped event receipt + fingerprint + stored result | Isolated receipt, party identity, changed-payload and rollback tests |

### Consolidated classification

- **18 event paths:** static source/migration evidence of receipt-backed replay, with product update/archive retaining the documented base-snapshot fingerprint caveat. This is not live concurrency verification.
- **1 partial path:** `productVariant.created`; mapping replay is not equivalent to a durable request receipt and full payload fingerprint.
- **2 blocked paths:** `productVariant.updated` and `productVariant.archived`; F14-04 prevents the worker from reaching their RPCs. Their current server contracts remain unsafe for automatic replay.
- **No event path is promoted to live-verified by this audit.** Passing `p_event_key` is necessary but not sufficient: server handlers must atomically persist a store-scoped key, fingerprint, business effect and replayable result.

### Isolated proof backlog (no production execution)

1. Run two concurrent sessions with the same store/key/payload for every RPC family and assert one logical effect plus the same stable result.
2. Reuse the same store/key with a changed payload and assert deterministic rejection without a second effect.
3. Commit, intentionally drop the response, then replay the exact request; assert one invoice/payment/debt/return/cash/stock/audit/mapping/revision effect.
4. Force mapping or wrapper failure and prove the business effect and receipt roll back atomically.
5. Prioritize `productVariant.created` concurrent first-create and changed-payload cases.
6. Keep variant update/archive unreachable until a separately approved server-side CAS + receipt contract exists.
7. Verify store isolation: identical keys in different stores must not collide or reveal another store's result.

### Safety and verification boundary

- Read-only inspection and documentation only. No SQL/migrations, Supabase project calls, database sessions, or production changes.
- No source implementation, `src/domain/`, accounting/stock rules, or tests were changed in F14-17.
- F14-04 remains intact; variant update/archive remain fail-closed.
- No master update, merge, Vercel deployment, or changes to the eight stores / ten accounts.
- No tests, lint, typecheck, build, or live concurrency verification were run. Phase 14 remains **NOT VERIFIED / HOLD**.


## 24. F14-18 producer-side idempotency-key source audit

**Status: source inventory and documentation; no runtime changes.** The branch-wide TypeScript scan found 24 textual `enqueueSyncEvent` call sites across `operations.ts` (12), `products.ts` (3), `productVariants.ts` (3), and `setup.ts` (6). There are 21 distinct event names in the Outbox worker, but call-site count is 23 because setup emits several child events.

- Financial/inventory operations take a required caller-provided `idempotencyKey`, copy it to the operation/business/audit record, and pass the same key to Outbox. Stability depends on the caller reusing the same key for the same user intent; a full UI-entry-point lifecycle proof remains open.
- Product create/update/archive use product ID + a fresh timestamp. Variant create uses variant ID; variant update/archive use variant ID + fresh timestamp. Timestamp-derived keys can differ if the same intent is re-entered, although they distinguish legitimate later edits.
- Setup child keys derive from the original setup request key and child entity IDs; setup fingerprint protects changed-payload reuse.
- Outbox and portable restore preserve the key already stored; they cannot prevent a producer from generating a new key for a re-entered intent.
- Do not replace timestamp-derived keys with entity-only keys: that could collide across separate legitimate edits. Safe remediation requires a durable operation-intent ID generated once at the UI boundary, passed through the domain API, and retained across retry/restart. This coordinated API/UI change is deferred rather than guessed.
- No `src/domain/` changes, SQL, database access, tests or implementation fixes in F14-18. F14-04 remains active. Phase 14 remains **NOT VERIFIED / HOLD**.


## 25. F14-19 UI-to-domain operation-intent trace

**Status: read-only source trace and documentation.** The reviewed UI submit handlers commonly create `crypto.randomUUID()` immediately before calling domain operations. Component busy flags guard only the in-flight mounted call; they do not retain the key after an ambiguous rejection, remount or application restart.

- Quick sale, purchase, payment, expense, withdrawal, sale/purchase return, cancellation and inventory damage generate a fresh key in their submit handler.
- Day close and stock count omit the key at the UI boundary; their domain wrappers generate a new UUID by default.
- Product save/archive and variant update/archive receive no intent key from the UI; domain functions derive timestamp-based keys. Variant create is keyed by its persisted variant ID.
- Domain operations and Outbox correctly replay when the exact same key is supplied, but separate UI-generated UUIDs are separate operations. Portable backup preserves an already-enqueued key; it does not preserve an unsubmitted UI intent.
- Setup is a partial exception: it has a request-level key and fingerprint, with child event keys derived from that request.
- Recommended follow-up: persist one `operationIntentId` alongside the exact command/draft before invoking the domain function, reuse it for retry/restart, and rotate only for a new or materially changed intent. Do not replace timestamp-derived edit keys with entity-only keys.
- No implementation or `src/domain/` changes, SQL, DB access, tests or production changes in F14-19. F14-04 remains active. Phase 14 remains **NOT VERIFIED / HOLD**.


## 26. F14-20 durable local operation-intent registry

**Status: durable registry and UI key handoff implemented; automatic screen rehydration remains open.**

- Dexie schema version 9 adds `operationIntents`; `src/data/operationIntents.ts` stores the canonical command snapshot and idempotency key before calling the existing domain function.
- Failed/rejected calls retain the same record. Successful calls retire it. An identical command can recover the same key after database close/reopen; a changed command receives a distinct fingerprint/key.
- Integrated into Quick Sale, Purchase, Payment, Expense, Withdrawal, Sale/Purchase Return, Sale/Purchase Cancellation, Stock Count and Inventory Damage screens.
- Added focused lifecycle tests in `src/data/operationIntents.test.ts`; not run.
- Pending payloads are queryable through `listPendingOperationIntents` / `findPendingOperationIntent`. The screens do not yet automatically restore the visible form/cart after reload; exact-command resubmission is required for reuse. Dedicated UI rehydration remains a follow-up.
- Pending intents are local to one Dexie installation and intentionally excluded from portable business backups to avoid replaying stale commands on another installation.
- No `src/domain/` changes, SQL, Supabase, production data, master, merge or deployment. F14-04 remains unchanged. Phase 14 remains **NOT VERIFIED / HOLD**.


## 27. F14-21 pending operation draft restoration

**Status: screen restoration and explicit local dismissal implemented; final verification deferred.**

- Added shared `PendingOperationIntents` recovery notice and `discardPendingOperationIntent(id)`. Dismissal requires confirmation and warns about the lost-response ambiguity.
- Quick sale restores customer, cart lines, variants, prices, discount and settlement split.
- Purchase restores supplier and purchase lines/costs; payment restores party and payment fields.
- Cash restores expense/withdrawal fields and guards against submitting the wrong operation type.
- Returns/cancellations restore invoice, line, quantity/refund mode or reason and guard action type.
- Inventory restores product/variant and count/damage fields and guards action type.
- The newest pending command is rehydrated. Remaining pending rows stay visible; after completion/dismissal the next one is loaded.
- Added an explicit-discard test while preserving other pending IDs/keys. Tests are authored but not run.
- Recovery covers previously submitted intents only, not unsent form drafts. It is local to the same Dexie database, not cross-device. Dismissal deletes only the local record and should be used only after considering whether a prior request may already have committed.
- No `src/domain/`, SQL, Supabase, production data, master, merge or deployment changes. F14-04 remains active. Phase 14 remains **NOT VERIFIED / HOLD**.


## 28. F14-22 lost confirmation and verified intent retirement

**Status: client recovery lifecycle hardened and documented; live server proof deferred.**

- Traced the local domain transaction → `db.operations` marker → Outbox enqueue → worker RPC → lease-fenced acknowledgement/release path.
- Confirmed source-level invariant for targeted operation families: the business rows, store-scoped operation marker and Outbox event are written in the same Dexie transaction. Same-key retries use the domain's existing-operation branch and Outbox duplicate identity.
- Found a UI acknowledgement gap in F14-20: the intent was deleted when the domain promise resolved, before the UI necessarily displayed its success state.
- F14-22 changes intent lifecycle to `executing` → `needs_review` on caught rejection, or `completed` after local success. Completed intents remain visible until explicit user acknowledgement; acknowledgement requires a matching local operation marker. Completed intents are not restored as editable drafts.
- App interruptions that leave `executing` records remain non-deletable and must be retried with the same command/key.
- Local deletion now requires `needs_review` plus absence of both the same-key Outbox event and operation marker, checked atomically. Outbox pending/processing/conflict and acknowledged-but-operation-marked cases block deletion.
- Six screens expose completed-result acknowledgement separately from cloud synchronization. The UI acknowledgement is not a server-sync acknowledgement.
- Added tests for the completion/ack lifecycle, crash-after-local-commit replay with same key, and deletion refusal when durable evidence exists. Tests are authored but not run.
- Existing worker lost-response test uses a mock in-memory receipt; it is not live Supabase/Postgres proof. F14-09/F14-17 remain the static server evidence register: 18 receipt-backed paths, one partial variant-create path, two blocked variant maintenance paths.
- F14-04 remains active. No `src/domain/`, SQL, Supabase, production data, master, merge or deployment changes. Phase 14 remains **NOT VERIFIED / HOLD**.

- A completed intent with the same store/type/fingerprint blocks another identical submit until the user acknowledges the completed result; this prevents accidental reuse of a prior successful command key. After acknowledgement, a new identical business operation can receive a new key.


## 29. F14-23 isolated PostgreSQL RPC concurrency and lost-response proof preparation

**Status: test harness design and evidence requirements documented; execution deliberately deferred.**  
**Starting HEAD:** `3439c42b0dcf346df6a0ea611a05229158f2b741` (F14-22).  
**Target:** disposable PostgreSQL/Supabase test environment only.  
**No SQL, application source, production database, or test database was changed or exercised in this increment.**

### 29.1 Purpose and proof boundary

F14-22 closes the local intent/Outbox ambiguity window, but it does not prove that two independent PostgreSQL sessions produce one server-side effect when the first RPC commits and its response is lost. F14-23 prepares the server proof without claiming it has passed.

The proof target is **at-least-once delivery with one durable logical effect per store-scoped event key**, not exactly-once network delivery. The test must establish all of the following independently:
- Same store + same event key + same canonical payload, submitted concurrently, produces one business operation and one stable result identity.
- Same store + same key + different payload is rejected deterministically without a second effect.
- A transaction that commits before the response is dropped can be replayed with the original key/payload and returns the original result.
- A pre-commit failure rolls back the receipt, business rows, mappings, ledger movements and revision together.
- Store scoping and authorization remain enforced.
- The client retains and retries the original Outbox event ID, key and payload; it does not mint a replacement key to resolve uncertainty.

### 29.2 Environment isolation and execution controls

When a separately approved test window is eventually opened:
1. Use a disposable local PostgreSQL/Supabase stack or throwaway project, with credentials distinct from production. Never point the harness at project `yazhaltlreodwbyeclus`.
2. Do not copy production stores, users, invoices, customer records, credentials, or secrets. Seed synthetic test-only stores, actors, products, variants, customers, suppliers, invoices/debts, cash accounts and balances.
3. Use two independent PostgreSQL connections/sessions (A and B), not two promises sharing one connection. Record transaction IDs, backend PIDs, session start order and lock waits.
4. Use a harness-controlled barrier/proxy to pause a request at a known point and a response-dropping proxy to discard a response **after commit**. Do not add production sleeps, debug branches, advisory locks, or test-only SQL changes to application migrations.
5. Use fresh store-scoped keys per scenario. Reuse a key only for explicit replay or mismatch cases.
6. Apply bounded statement/lock/test timeouts. On timeout, capture active sessions and lock graph before cleanup.
7. Destroy or roll back only disposable fixtures. Never reset/delete real store records as test cleanup.

No local stack startup, connection, SQL query, migration, or test execution is part of this documentation-only increment.

### 29.3 RPC/event scope register

Use the worker's current event-to-RPC routing and F14-09 static audit as the starting inventory. Before execution, record the exact function signature and migration version for every route; do not infer that one wrapper proves another.

| Event family / event | Current server evidence | Required isolated proof |
|---|---|---|
| `cash.opening_created` | Receipt/request-hash replay evidence | Concurrent same-key, mismatch, lost-response replay, store scope |
| `product.created`, `product.updated`, `product.archived` | Catalog receipt; update/archive have a separate base-snapshot fingerprint caveat | Concurrent replay, mismatch, lost response; explicitly vary base snapshot for update/archive |
| `customer.created`, `supplier.created` | Catalog receipt evidence | Concurrent replay, mismatch, lost response, authorization |
| `debt.opening_created` | Store-scoped receipt and result evidence | Concurrent replay, mismatch, lost response, mapping atomicity |
| `sale.created` | `apply_sale_sync_event` → `post_sale`; receipt-backed statically | Same-key concurrency, mismatch, commit/response-loss replay, stock/cash/debt and line uniqueness |
| `purchase.created` | `apply_purchase_sync_event` → `post_purchase`; receipt-backed statically | Same-key concurrency, mismatch, replay, stock/supplier-debt/cash and line uniqueness |
| `payment.created` | `apply_payment_sync_event` → `post_payment`; receipt-backed statically | Concurrent allocations to same debt, mismatch, replay, no over-allocation |
| `expense.created`, `cash.withdrawal_created` | Receipt-backed expense/cash adjustment wrappers | Concurrent same-key, mismatch, replay, one cash movement |
| `sale_return.created`, `purchase_return.created` | Receipt-backed return wrappers | Concurrent same-key, mismatch, replay, one return and settlement effect |
| `sale.cancelled`, `purchase.cancelled` | Receipt-backed cancellation wrappers | Concurrent same-key, mismatch, replay, one reversal/restore effect |
| `inventory.damage_created`, `inventory.stock_count_created` | Receipt-backed adjustment/count wrappers and guards | Concurrent same-key, mismatch, replay, expected-stock guard and one stock delta |
| `productVariant.created` | **PARTIAL**: existing local-entity mapping can be returned; full durable event fingerprint/result replay is not established | Dedicated concurrent first-create, sequential replay, changed-payload same-key, changed-key/local-ID collision and mapping consistency |
| `productVariant.updated`, `productVariant.archived` | **BLOCKED** by F14-04; current worker fails closed before calling maintenance RPC | Verify by source/worker contract that the guard remains active and no RPC is issued; do not enable or exercise the unsafe server path as a client route |

The F14-09 static count (18 receipt-backed, one partial create, two blocked maintenance paths) is a source classification, not a live pass count. Customer/supplier update events are not in the supported outbound event set and are not implicitly included.

### 29.4 Critical scenario sequence

**A. Concurrent duplicate — same key and payload**
- Session A begins a real RPC and pauses after request admission/receipt arbitration but before completion.
- Session B submits the same store, event key, operation and canonical payload from a second connection.
- Release A; await both sessions.
- Repeat with reversed arrival order.
- Assert one durable operation, one receipt, one set of side effects, one stable result identity and no residual in-progress receipt.

**B. Key reuse — same key, changed payload**
- Repeat A but change exactly one fingerprint-relevant field in B (amount, quantity, party/debt allocation, parent identity, or other RPC input).
- Repeat with B admitted first.
- Assert one payload binds to the key; the other receives the documented deterministic key-reuse error. No mixed result, extra movement, mapping or revision is allowed.

**C. Commit followed by lost response and replay**
- Submit through a controllable proxy.
- Allow PostgreSQL to commit the complete transaction.
- Drop the response after commit, without rolling back the transaction.
- Re-submit through the normal worker/RPC route using the exact original event ID, event key and payload.
- Assert the replay returns the original result and does not duplicate any invoice, line, allocation, debt, cash/stock movement, audit entry, entity mapping or store revision.
- Confirm the Outbox is acknowledged only after the successful replay response and valid lease fencing.

**D. Pre-commit rollback and retry**
- Cause a controlled failure before commit, including a wrapper mapping-stage failure where applicable.
- Assert no completed receipt, business row, mapping, movement or revision survives.
- Retry the exact same key/payload without the injected failure.
- Assert one successful logical operation.

**E. Store isolation and authorization**
- Use the same key independently in two synthetic stores and confirm store-scoped behavior.
- Attempt cross-store entity references and unauthorized replay/read; assert rejection before effects or disclosure.
- Store-scoped uniqueness is not a substitute for authorization.

**F. Financial/stock invariant snapshots**
For each critical operation capture before/after counts and values for business headers/lines, operation receipts, mappings, audit rows, store revisions, stock, cash, debt balances, allocations and ledger movements. Assert:
- Opening balance + committed movements = final balance.
- Stock additions − sales − damage ± returns/count corrections reconcile to final stock.
- Debt opening/credit − payments ± returns/cancellations reconcile to remaining debt.
- Each movement belongs to one originating operation and no allocation exceeds the remaining debt.
- The same logical operation contributes one change-feed revision/effect set.

No accounting formula may be changed to make a scenario pass; discrepancies are failures to investigate.

### 29.5 Dedicated partial-path proof: `productVariant.created`

This route must not be grouped into the 18 receipt-backed cases. Run separate test-only fixtures for:
1. Two concurrent first-time create requests for the same store/local variant identity, same key and same payload.
2. Sequential replay after a completed create using the same local identity/key/payload.
3. Same local identity and key with changed variant payload.
4. Same local identity with a different key.
5. Same key with a different local variant identity.
6. Parent product mapping absent, then present, to verify dependency deferral and retry preserve the same event key/payload.
7. Mapping uniqueness conflict/rollback and final remote-to-local mapping cardinality.

The target is one remote variant and one stable mapping, with deterministic mismatch rejection. If current code simply returns an existing mapping without checking a changed payload, record the result as a confirmed gap; do not mark it passed or silently upgrade the evidence rating. No SQL repair is authorized by this plan.

### 29.6 F14-04 protection — explicit non-regression condition

- Preserve the current worker guard marker `product_variant_concurrency_guard_required` for `productVariant.updated` and `productVariant.archived`.
- Do not call the current variant maintenance RPCs from the worker or test them as enabled client operations.
- Include a source-level assertion in the eventual harness/preflight that both event types are rejected before RPC dispatch and retained as business conflicts with original event ID/key/payload.
- Any future removal requires a separate approval, migration design and proof of atomic expected-base/CAS comparison plus durable request fingerprint/result replay. This F14-23 preparation does not authorize such work.
- Variant creation is independent of that guard, but remains PARTIAL until its own scenarios pass.

### 29.7 Evidence bundle and pass criteria

For every RPC/scenario record:
- Test environment identifier (non-secret), migration/function version, RPC name/signature.
- Synthetic store/actor IDs, session A/B backend PIDs and transaction IDs.
- Event ID, idempotency key, canonical payload fingerprints.
- Barrier sequence, commit point and response-drop confirmation.
- SQLSTATE/result IDs and receipt state before/after.
- Business row, line, allocation, mapping, audit and revision counts before/after.
- Stock, cash and debt snapshots before/after.
- Lock waits/deadlocks/timeouts and cleanup outcome.
- Pass/fail, evidence artifact reference and unresolved limitations.

A path remains **PARTIAL / NOT PROVEN** if it lacks genuine independent sessions, a tested response drop after commit, changed-payload replay, or durable side-effect inspection. Mark it **UNSAFE** if duplicate effects, mixed payloads, inconsistent mappings, unauthorized disclosure or ambiguous committed outcomes occur. Client mocks and static migration reading never count as live PostgreSQL proof.

### 29.8 Execution order and deferred work

1. Complete read-only mapping of each current worker route to exact RPC signature/migration and its receipt implementation.
2. Prepare the disposable environment and synthetic fixture manifest without production credentials/data.
3. Build the two-session barrier and post-commit response-drop harness.
4. Execute same-key concurrency and mismatch cases for all 18 statically receipt-backed paths.
5. Execute financial/stock critical path snapshots and wrapper rollback cases.
6. Execute the separate `productVariant.created` partial-path matrix.
7. Verify F14-04 guard non-regression and store/authorization boundaries.
8. Publish raw evidence and a per-path pass/partial/unsafe register before proposing any SQL or worker change.

All actual execution, full test suites, lint, typecheck, build, practical device tests and Vercel deployment remain deferred until the planned development stages are complete and separately approved.

### 29.9 Boundaries and status

- Only this audit-plan document is changed by F14-23.
- No `src/domain/`, application source, SQL/migrations, Supabase project, production database, production records, stores or accounts are modified or queried.
- The production project `yazhaltlreodwbyeclus`, eight existing stores and ten accounts remain outside the test scope.
- F14-04 remains active and unchanged.
- No tests, local database startup, database session, SQL execution, lint, typecheck, build, merge, master update or Vercel deployment was performed.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 30. F14-24 — Outbox event → RPC signature/migration crosswalk and isolated fixtures

**Status:** read-only source/migration crosswalk and synthetic fixture manifest prepared; no database execution.  
**Starting HEAD:** `9f3b8e13edd52b4581dfbe71bf83bc4ec5e230ce`.  
**Source of truth reviewed:** `src/data/syncWorker.ts`, migration files listed below, F14-09 static idempotency audit.  
**No SQL/migration file, application source, `src/domain/`, Supabase project, or production data was modified.**

### 30.1 Crosswalk conventions

- Argument lists below are the named JSON keys assembled by the current worker and the declared PostgreSQL function parameters. UUID/date/bigint/jsonb types are taken from the SQL function declarations.
- `p_event_key` is the wrapper-level replay key for sync wrappers. Base business RPCs may use `p_idempotency_key`; wrapper functions translate the event key to that parameter internally.
- Optional/default parameters are still shown where relevant. The worker may explicitly pass null or an empty JSON object.
- Migration listed is the latest relevant declaration/replacement found in the branch, not a claim that it has been applied to production.
- Every route still requires live signature resolution and runtime proof in the disposable environment; this is a static crosswalk only.

### 30.2 Supported event crosswalk

| Outbox event | Worker RPC route | Worker-supplied argument keys | Latest relevant migration |
|---|---|---|---|
| `sale.created` | `apply_sale_sync_event` | `p_store_id, p_local_sale_id, p_local_debt_id, p_date_key, p_subtotal, p_discount, p_total, p_cash_paid, p_credit_paid, p_event_key, p_lines, p_customer_id` | `202612080009_sale_purchase_sync_wrappers.sql`; base `post_sale` replaced by `202612090004_variant_aware_sale_purchase.sql` |
| `purchase.created` | `apply_purchase_sync_event` | `p_store_id, p_local_purchase_id, p_local_debt_id, p_date_key, p_total, p_cash_paid, p_credit_paid, p_event_key, p_lines, p_supplier_id` | `202612080009_sale_purchase_sync_wrappers.sql`; base `post_purchase` replaced by `202612090004_variant_aware_sale_purchase.sql` |
| `payment.created` | `apply_payment_sync_event` | `p_store_id, p_local_payment_id, p_event_key, p_date_key, p_party_type, p_party_id, p_amount, p_allocations, p_channel, p_note` | `202612080010_payment_sync_identity.sql` |
| `expense.created` | `apply_expense_sync_event` | `p_store_id, p_local_expense_id, p_local_cash_movement_id, p_event_key, p_date_key, p_amount, p_category, p_note` | `202612080011_expense_sync_wrapper.sql` |
| `cash.withdrawal_created` | `apply_cash_withdrawal_sync_event` | `p_store_id, p_local_cash_movement_id, p_event_key, p_date_key, p_amount, p_description, p_allow_negative` | `202612080012_cash_withdrawal_sync.sql` |
| `sale_return.created` | `apply_sale_return_sync_event` | `p_store_id, p_local_return_id, p_local_sale_id, p_local_debt_id, p_date_key, p_refund_mode, p_lines, p_event_key, p_reason` | `202612080013_return_sync_wrappers.sql`; base `post_sale_return` replaced by `202612090006_variant_aware_returns.sql` |
| `purchase_return.created` | `apply_purchase_return_sync_event` | `p_store_id, p_local_return_id, p_local_purchase_id, p_date_key, p_settlement_mode, p_lines, p_event_key, p_reason` | `202612080013_return_sync_wrappers.sql`; base `post_purchase_return` replaced by `202612090006_variant_aware_returns.sql` |
| `sale.cancelled` | `apply_sale_cancel_sync_event` | `p_store_id, p_local_sale_id, p_date_key, p_reason, p_event_key` | `202612080014_cancellation_sync_wrappers.sql`; replay behavior extended in `202612080017_cancellation_idempotency_replay.sql`; base cancellation later variant-aware in `202612090008_variant_aware_cancellations.sql` |
| `purchase.cancelled` | `apply_purchase_cancel_sync_event` | `p_store_id, p_local_purchase_id, p_date_key, p_reason, p_event_key` | Same cancellation migration sequence as sale cancellation |
| `inventory.damage_created` (product) | `apply_inventory_damage_sync_event` | `p_store_id, p_local_damage_id, p_local_stock_movement_id, p_local_product_id, p_date_key, p_quantity, p_expected_cost, p_note, p_event_key` | Final wrapper declaration: `202612080016_inventory_adjustment_sync_guards.sql` |
| `inventory.damage_created` (variant) | `apply_inventory_damage_variant_sync_event` | `p_store_id, p_local_damage_id, p_local_stock_movement_id, p_local_product_id, p_local_variant_id, p_date_key, p_quantity, p_expected_cost, p_note, p_event_key` | `202612090009_variant_aware_damage_and_counts.sql` |
| `inventory.stock_count_created` (product) | `apply_stock_count_sync_event` | `p_store_id, p_local_count_id, p_local_stock_movement_id, p_local_product_id, p_date_key, p_actual_quantity, p_expected_system_quantity, p_expected_difference, p_expected_cost_impact, p_event_key, p_note` | Final wrapper declaration: `202612080016_inventory_adjustment_sync_guards.sql` |
| `inventory.stock_count_created` (variant) | `apply_stock_count_variant_sync_event` | `p_store_id, p_local_count_id, p_local_stock_movement_id, p_local_product_id, p_local_variant_id, p_date_key, p_actual_quantity, p_expected_system_quantity, p_expected_difference, p_expected_cost_impact, p_event_key, p_note` | `202612090009_variant_aware_damage_and_counts.sql` |
| `product.created` | `apply_catalog_sync_event` | `p_store_id, p_event_type, p_local_id, p_event_key, p_entity, p_opening_movement` | `202612080006_catalog_sync_rpc.sql` |
| `product.updated`, `product.archived` | `apply_catalog_sync_event_with_conflict_guard` | `p_store_id, p_event_type, p_local_id, p_event_key, p_entity, p_opening_movement, p_base_entity` | `20261208193205_catalog_optimistic_conflict_guard.sql` |
| `customer.created`, `supplier.created` | `apply_catalog_sync_event` | `p_store_id, p_event_type, p_local_id, p_event_key, p_entity, p_opening_movement` (opening movement is null) | `202612080006_catalog_sync_rpc.sql` |
| `debt.opening_created` | `apply_opening_debt_sync_event` | `p_store_id, p_event_key, p_party_type, p_party_local_id, p_debt` | `202612080007_opening_debt_sync_rpc.sql` |
| `cash.opening_created` | `apply_cash_opening_sync_event` | `p_store_id, p_event_key, p_local_cash_account_id, p_opening_balance, p_date_key` | `202612080008_cash_opening_sync_mapping.sql` |
| `productVariant.created` | `apply_product_variant_sync_event` | `p_store_id, p_local_variant_id, p_remote_product_id, p_event_key, p_sku, p_barcode, p_size, p_color, p_model, p_attributes, p_retail_price, p_wholesale_price, p_reorder_level` | `202612090005_product_variant_sync_create.sql` |

### 30.3 Declared signatures to use as the preflight reference

The current relevant SQL declarations resolve to these signatures (defaults retained):

- `apply_sale_sync_event(uuid, uuid, uuid, date, bigint, bigint, bigint, bigint, bigint, text, jsonb, uuid default null)`.
- `apply_purchase_sync_event(uuid, uuid, uuid, date, bigint, bigint, bigint, bigint, text, jsonb, uuid default null)`.
- `apply_payment_sync_event(uuid, uuid, text, date, text, uuid, bigint, jsonb, text default null, text default null)`.
- `apply_expense_sync_event(uuid, uuid, uuid, text, date, bigint, text, text default null)`.
- `apply_cash_withdrawal_sync_event(uuid, uuid, text, date, bigint, text, boolean default false)`.
- `apply_sale_return_sync_event(uuid, uuid, uuid, uuid, date, text, jsonb, text, text default null)`.
- `apply_purchase_return_sync_event(uuid, uuid, uuid, date, text, jsonb, text, text default null)`.
- `apply_sale_cancel_sync_event(uuid, uuid, date, text, text)`; `apply_purchase_cancel_sync_event(uuid, uuid, date, text, text)`.
- Product inventory wrappers: `apply_inventory_damage_sync_event(uuid, uuid, uuid, uuid, date, bigint, bigint, text, text)`; `apply_stock_count_sync_event(uuid, uuid, uuid, uuid, date, bigint, bigint, bigint, bigint, text, text default null)`.
- Variant inventory wrappers: `apply_inventory_damage_variant_sync_event(uuid, uuid, uuid, uuid, uuid, date, bigint, bigint, text, text)`; `apply_stock_count_variant_sync_event(uuid, uuid, uuid, uuid, uuid, date, bigint, bigint, bigint, bigint, text, text default null)`.
- Catalog: `apply_catalog_sync_event(uuid, text, uuid, text, jsonb, jsonb default null)`; guarded catalog: `apply_catalog_sync_event_with_conflict_guard(uuid, text, uuid, text, jsonb, jsonb, jsonb)`.
- Opening debt: `apply_opening_debt_sync_event(uuid, text, text, uuid, jsonb)`; cash opening: `apply_cash_opening_sync_event(uuid, text, uuid, bigint, date)`.
- Variant create: `apply_product_variant_sync_event(uuid, uuid, uuid, text, text default null, text default null, text default null, text default null, text default null, jsonb default '{}'::jsonb, bigint default 0, bigint default 0, numeric default 0)`.

The base RPC signatures behind wrappers are also relevant for tracing:
- `post_sale(uuid, date, bigint, bigint, bigint, bigint, bigint, text, jsonb, uuid default null)` and `post_purchase(uuid, date, bigint, bigint, bigint, bigint, text, jsonb, uuid default null)` in `202612090004_variant_aware_sale_purchase.sql`.
- `post_payment(uuid, date, text, uuid, bigint, text, jsonb, text default null, text default null)` in `202612080010_payment_sync_identity.sql`.
- `post_sale_return(uuid, uuid, date, text, jsonb, text, text default null)` and `post_purchase_return(uuid, uuid, date, text, jsonb, text, text default null)` in `202612090006_variant_aware_returns.sql`.
- `cancel_sale(uuid, uuid, date, text, text)` and `cancel_purchase(uuid, uuid, date, text, text)` in `202612080017_cancellation_idempotency_replay.sql`.

### 30.4 Partial and blocked routes

**`productVariant.created` — PARTIAL**
- SQL declaration exists in `202612090005_product_variant_sync_create.sql`.
- Worker requires the parent product remote mapping before dispatch and sends the same `event.idempotencyKey` as `p_event_key`.
- Function arguments carry local variant identity, parent remote product, attributes and commercial prices, but the F14-09 review did not find a durable event receipt with a payload fingerprint/result record for this route.
- Keep this path PARTIAL; fixture coverage must include concurrent first create, same-key replay, changed payload with same key, local-ID/key cross-collision and missing-parent mapping deferral.

**`productVariant.updated` / `productVariant.archived` — BLOCKED**
- SQL declarations exist in `202612090012_product_variant_maintenance.sql`, but the worker throws `product_variant_concurrency_guard_required` before RPC dispatch.
- Update declaration accepts store, remote variant, event key and mutable fields; archive accepts store, remote variant and event key. Neither signature includes an expected base version/snapshot argument.
- Do not call these functions from the sync worker, do not remove F14-04, and do not count their existence as a supported Outbox route. Future enablement requires separate authorization plus atomic compare-and-set and durable request receipt/fingerprint design.

**Catalog update/archive caveat**
- The worker supplies `p_base_entity` to the guarded catalog RPC. The guard checks it, but the catalog receipt fingerprint is generated by the delegated catalog function and does not include that separate base snapshot parameter. Keep an explicit changed-base-snapshot/same-key test in the later isolated plan.

### 30.5 Synthetic fixture manifest (no production data)

All fixture identifiers must be generated afresh inside the disposable environment. Do not reuse any UUID, email, phone, store name, account name, barcode or business record from production.

| Fixture group | Synthetic setup | Purpose |
|---|---|---|
| Stores | `TEST_STORE_A`, `TEST_STORE_B`, each with independent cash account and revision state | Same key in two stores; prove store-scoped idempotency |
| Actors | One authorized owner per store; one unauthorized actor; one unauthenticated session | Owner success, cross-store denial and unauthenticated rejection |
| Catalog | Two products in Store A (one simple, one with variants), one product in Store B; synthetic categories | Product/customer/supplier/catalog event paths |
| Variants | Two zero-stock variants under Store A's variant product; one under Store B's product | Variant create concurrency, mapping identity and parent dependency |
| Parties | One customer and one supplier per store | Credit sale, purchase, opening debt and payments |
| Cash | One opening cash account per store, with known integer balances | Cash opening, sales, purchases, expense, withdrawal and return settlement |
| Inventory | Deterministic opening stock on at least two products and one variant; known integer unit costs | Sale/purchase/damage/count/return reconciliation |
| Sales | One cash sale candidate and one credit sale candidate, each with deterministic lines and stable local IDs | Sale RPC replay and debt/cash/stock effects |
| Purchases | One cash purchase candidate and one credit purchase candidate, deterministic supplier and lines | Purchase RPC replay and stock/debt/cash effects |
| Debts/payments | One customer debt and one supplier debt with known original/remaining amounts; payment allocations whose sum equals payment amount | Same-key payment replay, allocation uniqueness and over-allocation guard |
| Returns/cancellations | One partially returnable sale, one partially returnable purchase, and separate cancellable sale/purchase fixtures | Return settlement, cancellation and reversal idempotency |
| Adjustments | One damage candidate and one stock-count candidate per product/variant | Product and variant inventory RPC signatures and expected-stock guards |
| Event identity | Unique event IDs and idempotency keys per scenario, with explicit same-key replay/mismatch cases only | Preserve original event ID/key/payload across retries |
| Failure controls | Harness-only barrier, response-drop proxy, and pre-commit fault injection point | Concurrency, lost response and atomic rollback proof |

Fixture constraints:
- Use integer-only money and quantities; do not introduce fractional YER or decimal monetary values.
- Use deliberately small, easy-to-reconcile quantities and amounts, with an independent expected-balance worksheet.
- Keep Store A and Store B entity graphs disjoint; never reference a remote/local entity from the other store.
- Use no real customer details, no copied production data and no production secrets.
- The fixture manifest is a specification only; no fixture rows or accounts have been created.

### 30.6 Preflight checks before eventual execution

1. Confirm the exact branch migration files and signatures still match the crosswalk at the chosen test commit.
2. In the disposable database only, resolve PostgreSQL overloads by schema, function name and argument types; compare against the worker JSON keys and values.
3. Capture defaulted versus explicitly supplied null parameters; ensure wrapper defaults do not conceal missing required worker fields.
4. For every worker branch, assert `p_event_key` equals the original Outbox `idempotencyKey`; where the wrapper delegates to a base RPC, trace the exact forwarding into `p_idempotency_key`.
5. Verify the worker guard rejects both variant maintenance event types before any RPC call.
6. Treat any function/signature mismatch, missing parameter forwarding, or unsupported event as a blocker; do not patch SQL in this step.
7. Record the migration filename and function definition hash in the eventual evidence bundle.

### 30.7 Boundaries and status

- Only `docs/PHASE-14-CONCURRENCY-AUDIT-PLAN.md` is updated by F14-24.
- Read-only source inspection only; no SQL files edited, no migration created/applied, and no PostgreSQL/Supabase session opened.
- No `src/domain/` or application source changes.
- No production database query or mutation; the eight existing stores and ten accounts remain untouched.
- F14-04 remains active; variant update/archive RPCs remain unreachable from the worker.
- No tests, lint, typecheck, build, merge, master update, or Vercel deployment.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 31. F14-25 — Worker RPC argument and payload type conformance matrix

**Status:** static source-to-migration comparison documented; no runtime invocation or test execution.  
**Starting HEAD:** `9a8a4cef5f0e7ea453bd7a516bb7b82dfdf0a70b`.  
**Scope:** worker-built RPC argument objects, declared wrapper parameter types/defaults, payload value validators, and unresolved JSONB contracts.  
**Change boundary:** this section only; no worker, domain, SQL, migration, database, production, master, or deployment changes.

### 31.1 Comparison result

The supported worker routes reviewed in F14-24 have matching named argument keys and argument counts against the wrapper signatures recorded there. No definite missing/extra RPC argument key was established by this static comparison.

That is **not** equivalent to full type conformance. PostgreSQL function declarations only expose JSONB as a single type and do not prove the nested object/array contract. Several optional text/JSONB values are passed with null-coalescing rather than explicit runtime type validators. The specific gaps below remain preflight blockers or evidence requirements.

### 31.2 Primitive argument conformance matrix

| Worker route / argument | SQL declaration type | Worker value construction / validation | Static assessment |
|---|---|---|---|
| All routes: `p_store_id` | `uuid` | `event.storeId` | Key/type route alignment; validate UUID shape and authorization in isolated DB |
| All routes: local entity IDs, movement IDs, remote party/product IDs | `uuid` | Required identifiers are generally extracted with `requiredString`; mapping IDs are returned by mapping lookup | String-to-UUID cast is expected by PostgREST; malformed UUID rejection needs negative test |
| All routes: `p_event_key` | `text` | `event.idempotencyKey` | Name/type aligned; prove exact preservation from Outbox through wrapper to receipt/base RPC |
| Date fields: `p_date_key` | `date` | `requiredString(...)` | String-to-date cast expected; malformed and impossible dates need negative tests |
| Money totals, prices, amounts, expected costs | `bigint` | `requiredInteger(...)` in reviewed financial routes | Aligned at client validation boundary; test range/overflow and PostgreSQL cast behavior |
| Signed stock/difference/cost-impact values | `bigint` | `requiredSignedInteger(...)` where signed values are expected | Aligned; include negative adjustment and overflow cases |
| `p_opening_balance` on `apply_cash_opening_sync_event` | `bigint` | Worker uses `requiredNumber(account.openingBalance, ...)` | **VALIDATION GAP:** generic finite-number validation may admit a fractional value although SQL expects bigint. Verify helper semantics and integer-only fixture; do not change code in F14-25 |
| `p_reorder_level` on variant create | `numeric` | `requiredInteger(variant.reorderLevel, ...)` | Safe narrower integer subset of SQL numeric; not a name/type mismatch, but the worker intentionally does not send fractional numeric levels |
| Boolean `p_allow_negative` | `boolean` | Explicit boolean presence check for withdrawal policy | Aligned; test true/false and missing/non-boolean rejection |
| Nullable/default text: notes, channel, descriptions, SKU/barcode/size/color/model | `text` or `text default null` | Several values are forwarded as `value ?? null` rather than individually checked as string/null | **RUNTIME SHAPE GAP:** wrong non-null JSON types may reach PostgREST and fail at RPC boundary; test string, null, number/object rejection |
| `p_attributes`, `p_entity`, `p_base_entity`, `p_opening_movement`, `p_debt` | `jsonb` | Worker passes object payloads, defaults attributes to `{}`, and uses null for absent optional opening movement | SQL type aligned only at top level; nested schema/required keys and forbidden fields need dedicated contract assertions |
| `p_lines`, `p_allocations` | `jsonb` | Worker maps local lines/allocations to remote IDs before dispatch | Top-level JSONB aligned; nested item keys, numeric integer rules, duplicate IDs, ordering and allocation sum need per-route assertions |

### 31.3 Per-route arity and key-set check

The following key sets are the worker's RPC argument objects. They were cross-checked against the declared wrapper signatures and required/defaulted positions documented in §30.3.

| Route | Worker key count | SQL parameter count | Result |
|---|---:|---:|---|
| `apply_sale_sync_event` | 12 | 12 | Key/arity aligned |
| `apply_purchase_sync_event` | 10 | 10 | Key/arity aligned |
| `apply_payment_sync_event` | 10 | 10 | Key/arity aligned |
| `apply_expense_sync_event` | 8 | 8 | Key/arity aligned |
| `apply_cash_withdrawal_sync_event` | 7 | 7 | Key/arity aligned |
| `apply_sale_return_sync_event` | 9 | 9 | Key/arity aligned |
| `apply_purchase_return_sync_event` | 8 | 8 | Key/arity aligned |
| `apply_sale_cancel_sync_event` | 5 | 5 | Key/arity aligned |
| `apply_purchase_cancel_sync_event` | 5 | 5 | Key/arity aligned |
| `apply_inventory_damage_sync_event` | 9 | 9 | Key/arity aligned |
| `apply_inventory_damage_variant_sync_event` | 10 | 10 | Key/arity aligned |
| `apply_stock_count_sync_event` | 11 | 11 | Key/arity aligned |
| `apply_stock_count_variant_sync_event` | 12 | 12 | Key/arity aligned |
| `apply_catalog_sync_event` | 6 | 6 | Key/arity aligned |
| `apply_catalog_sync_event_with_conflict_guard` | 7 | 7 | Key/arity aligned |
| `apply_opening_debt_sync_event` | 5 | 5 | Key/arity aligned |
| `apply_cash_opening_sync_event` | 5 | 5 | Key/arity aligned |
| `apply_product_variant_sync_event` | 13 | 13 | Key/arity aligned; replay remains PARTIAL |

The counts above refer to named wrapper parameters, not the nested business RPC called from inside each wrapper. They do not prove that each wrapper forwards every value correctly to its base function or receipt fingerprint.

### 31.4 JSONB payload contract checks still required

For each route, the disposable harness must assert both the shape sent by the worker and the shape consumed by SQL:

- Sale/purchase lines: local product/variant mapping resolution, remote IDs, integer quantity and unit-price fields, discounts, line totals, duplicate line identity and empty-array rejection.
- Payment allocations: debt/party mapping, allocation order, positive integer amounts, no duplicate allocation identity, sum equal to payment amount, and no allocation beyond remaining debt.
- Return lines: source invoice line identity, already-returned quantity bounds, product/variant mapping, integer quantity and refund/settlement mode.
- Inventory counts/damage: product-versus-variant identity, integer quantity, signed expected difference, expected system quantity, expected cost impact and movement identity.
- Catalog entity/base entity: store and entity identity, allowed event type, required entity fields, and base snapshot identity. Include same key with changed `p_base_entity`; the known receipt fingerprint caveat from §30.4 remains open.
- Opening debt: party type, party identity, store identity, original amount and initial/remaining balance consistency.
- Variant create: parent remote product, zero initial stock/value, nullable text attributes, object-shaped `p_attributes`, integer prices and integer reorder level. Keep its replay rating PARTIAL until receipt/payload binding is proven.

### 31.5 Special cases and explicit boundaries

**`productVariant.created` — PARTIAL**
- Worker and SQL wrapper key count/name alignment is present.
- SQL accepts `p_reorder_level numeric`, while the worker restricts it to an integer. This is a narrower client contract, not a server mismatch.
- Nullable text and `p_attributes` need nested type validation.
- Most importantly, argument conformance does not close the missing durable receipt/payload-fingerprint evidence. No promotion to receipt-backed is justified.

**`productVariant.updated` / `productVariant.archived` — BLOCKED by F14-04**
- They are not included in the supported-route arity table because the worker throws `product_variant_concurrency_guard_required` before `client.rpc`.
- The SQL maintenance declarations do not accept an expected base/version argument. No RPC enablement or guard change is authorized.

**Wrapper-to-base forwarding**
- Wrapper parameter alignment alone does not prove correct forwarding of `p_event_key` to the underlying `p_idempotency_key`, nor atomic inclusion of receipts, business rows and ledger effects.
- The isolated evidence must compare the wrapper's effective values with the base RPC arguments and persisted receipt fingerprint/result. Do not infer this from a successful client response or a mock.

### 31.6 F14-25 findings and disposition

1. **No confirmed missing/extra named argument** in the 18 supported/partial worker RPC routes based on the static key-set/arity review.
2. **One concrete validation asymmetry to investigate:** cash opening sends `p_opening_balance bigint` after `requiredNumber`, rather than a visibly integer-specific validator. This is not proof that fractional data currently occurs; it is a gap between the worker validator's apparent contract and SQL's declared type.
3. **Nullable scalar shape checks are incomplete in several branches:** values passed as `value ?? null` should be proven string-or-null before dispatch, or the RPC rejection behavior should be explicitly captured.
4. **JSONB nested contracts remain unproven** by the SQL signature matrix; test nested shapes and invariants route by route.
5. **Catalog guarded update/archive receipt fingerprint does not include the separately supplied base snapshot** per the existing audit finding; retain changed-base same-key tests.
6. **Variant create remains PARTIAL**; F14-04 remains active for variant update/archive.
7. No accounting formula, RPC implementation, SQL declaration, or worker validator is changed in F14-25. Any later fix requires its own scoped authorization and tests.

### 31.7 Deferred verification and status

- Static comparison only; no RPC call, PostgreSQL session, SQL query, migration execution, or test database was used.
- No tests, lint, typecheck, build, device trial, merge, master update or Vercel deployment.
- No changes to `src/domain/`, application source, SQL/migrations, Supabase projects, production records, eight stores or ten accounts.
- F14-04 is unchanged.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 32. F14-26 — Outbox → RPC → server receipt fingerprint/idempotency trace

**Status:** static source and migration trace documented; no RPC execution or database session.  
**Starting HEAD:** `426ea0ca295fd0509cb08d91be929e1d8e5dec8e`.  
**Scope:** Outbox key/payload identity, worker forwarding, wrapper-to-base forwarding, server request fingerprints, receipt/result persistence, changed-payload replay and identity-boundary gaps.  
**Change boundary:** this documentation section only. No source, `src/domain/`, SQL/migrations, database, production data, master, or deployment changes.

### 32.1 Three distinct identities — do not conflate

| Layer | Identity / data | Actual behavior found |
|---|---|---|
| Outbox row | `id` | Separate local queue-row UUID; not the idempotency key |
| Outbox request | `storeId + idempotencyKey + eventType + payload` | Client-side duplicate enqueue check uses compound store/key lookup, then event type and JSON serialization equality |
| Server operation | `store_id + idempotency_key` | `operation_requests` serializes operation requests and stores request hash/status/result ID |
| Server sync receipt | `store_id + event_key` | `sync_event_receipts` stores event identity, request hash and replayable JSON result for catalog/opening-event families |
| Entity mapping | `store_id + entity_type + local_entity_id` | Maps local entity identity to remote identity; not, by itself, a request fingerprint or durable event receipt |

The Outbox `id` must never be substituted for `idempotencyKey`. A successful mapping lookup is not sufficient proof that the same key was replayed with the same payload.

### 32.2 Outbox-side key and payload semantics

Static review of `src/data/syncOutbox.ts` establishes:

- Caller supplies `idempotencyKey`; enqueue does not derive it from the Outbox row ID.
- Blank/oversized keys are rejected; client maximum is 160 characters.
- Payload must be an object, is serialized with `JSON.stringify`, limited to 512 KiB, then parsed back before persistence.
- Enqueue queries the compound `[storeId+idempotencyKey]` index.
- Same store/key + same event type + JSON-equivalent serialized payload returns the existing Outbox row.
- Same store/key with another event type or a different serialized payload is rejected.
- The key and original payload are retained by claim/retry/defer/release/restore paths reviewed in earlier F14 work.

Important distinction: this is **not a cryptographic client fingerprint**. It is a local serialization equality check. JavaScript object property order can affect `JSON.stringify`; undefined-valued object properties are omitted; array order is significant. No client-generated hash is transmitted for comparison with the server hash.

### 32.3 Server fingerprint model

The inspected server functions use two main persistence patterns:

1. **`operation_requests`** — store-scoped key, operation type, request hash, status and result ID. The business RPC inserts/locks the row, rejects a different hash for an existing key with `idempotency_key_reused_with_different_payload`, and returns the saved result ID when status is completed.
2. **`sync_event_receipts`** — store-scoped event key, event/entity/local identity, request hash and saved JSON result. Replays compare event identity and hash, then return the stored result.

The inspected request hashes are calculated server-side as `md5(jsonb_build_object(... )::text)`. They are not the Outbox's JSON.stringify value and are not compared byte-for-byte with a client fingerprint. They fingerprint selected, normalized business arguments chosen by each SQL function. MD5 here is a deduplication fingerprint, not an authentication or authorization mechanism.

### 32.4 Wrapper forwarding and receipt register

| Worker event family | Wrapper → base key forwarding / receipt | Server replay basis | Static disposition |
|---|---|---|---|
| Sale / purchase | `p_event_key` forwarded as base `p_idempotency_key` to `post_sale` / `post_purchase` | `operation_requests`; hash includes store, date, monetary totals, party and line JSON | Receipt-backed for business effect; local wrapper identity is not fully part of base hash (see §32.5) |
| Payment | `p_event_key` → `post_payment(p_idempotency_key)` | Hash includes store/date/party/amount/allocations/channel/note | Receipt-backed for business effect; local payment mapping ID is outside base hash |
| Expense | `p_event_key` → `post_expense(p_idempotency_key)` | Hash includes store/date/amount/category/note | Receipt-backed for business effect; local expense and local cash-movement IDs are wrapper mapping inputs, not base hash fields |
| Cash withdrawal | `p_event_key` → `post_cash_adjustment_with_policy(p_idempotency_key)` | Hash includes store/date/direction/amount/description/allow-negative | Receipt-backed for business effect; local cash-movement ID is outside base hash |
| Sale / purchase return | `p_event_key` forwarded as base `p_idempotency_key` | Hash includes store, source invoice, date, mode, lines and reason | Receipt-backed for business effect; local return ID is wrapper mapping input |
| Sale / purchase cancellation | `p_event_key` forwarded to `cancel_sale` / `cancel_purchase` as `p_idempotency_key` | Hash includes store, remote invoice ID, date and reason | Receipt-backed; invoice identity is part of hash |
| Product inventory damage / stock count | Wrapper `p_event_key` forwarded to base adjustment RPC key | Base operation request hashes include business/product/variant/date/quantity/cost or count fields | Receipt-backed for business effect; wrapper-local damage/count/movement IDs need separate mapping consistency assertions |
| Catalog product/customer/supplier | Event key is used directly in `sync_event_receipts` | Hash includes event type, `p_entity` and `p_opening_movement`; receipt also checks entity type and local ID | Receipt-backed; product guarded base snapshot is not in delegated hash |
| Opening debt | Event key used directly in `sync_event_receipts` | Hash includes store, party type, party local ID and debt JSON; receipt checks local debt identity | Receipt-backed |
| Cash opening | Wrapper forwards event key to `open_cash_account` as operation key; wrapper receipt hashes local cash-account ID/opening balance/date | `operation_requests` for cash-opening effect plus sync receipt/mapping identity | Receipt-backed; local identity is separately checked by wrapper receipt |
| `productVariant.created` | Event key is accepted and saved as mapping source key | Existing local variant mapping can return its remote ID; no durable request hash/result receipt found | **PARTIAL** |
| `productVariant.updated` / `productVariant.archived` | Worker stops before RPC | No worker request reaches maintenance RPC | **BLOCKED by F14-04** |

This register is a source/migration trace only. It does not prove that every database function is currently deployed or that concurrent sessions behave as intended.

### 32.5 Important identity-boundary finding: wrapper-local IDs vs base request hash

For several wrapper families, the base business RPC fingerprint intentionally describes the financial/stock operation, but does not include every local identity passed only to the wrapper. The wrapper then creates local-to-remote mappings around the returned base result.

Examples visible in the reviewed definitions:

- Sale/purchase base hashes include business fields and line payloads, but not `p_local_sale_id`, `p_local_purchase_id`, or the wrapper's local debt ID.
- Payment base hash includes party, amount and allocation JSON, but not `p_local_payment_id`.
- Expense base hash excludes `p_local_expense_id` and `p_local_cash_movement_id`.
- Cash withdrawal base hash excludes `p_local_cash_movement_id`.
- Return base hashes include the source invoice and return business details, but not `p_local_return_id`; the sale-return wrapper also accepts a local debt ID for credit settlement.
- Inventory base hashes describe the adjustment's business inputs; wrapper-local damage/count/movement IDs are handled by mapping rows.

Some wrappers read back and verify a mapping after `ON CONFLICT DO NOTHING`, which protects an already-used local identity from pointing to a different remote entity. That does not automatically prove that one event key cannot be replayed with an otherwise identical business payload but a *different new local wrapper ID*, resulting in an additional local alias mapping to the already-created remote result.

**Disposition:** do not call this a proven duplicate financial effect. It is an identity-consistency question requiring explicit isolated tests. Add cases for same store/key/same base business payload with (a) same local IDs, (b) changed local primary ID, (c) changed local movement/debt ID, and (d) pre-existing conflicting mapping. Assert one remote effect, exact mapping cardinality and no unexpected alias. If the intended contract is one event key ↔ one full local event identity, the current base fingerprint alone does not prove that stronger invariant.

### 32.6 Catalog and cash-opening receipt details

- Catalog receipt hash is based on `p_event_type`, `p_entity` and `p_opening_movement`; the receipt separately checks event type, entity type and `p_local_id`. The guarded product update/archive wrapper compares `p_base_entity` before delegation, but `p_base_entity` is not included in the delegated catalog receipt hash. Same key + same entity payload + changed base snapshot must remain a dedicated test; the guard's current-state comparison and receipt identity are distinct protections.
- Opening-debt receipt hash includes party type/local identity and debt JSON; the receipt also checks local debt ID.
- Cash-opening sync receipt hash includes local cash-account ID, opening balance and date, and the receipt checks local entity identity. The delegated `open_cash_account` operation request has its own hash over store/date/opening balance; the wrapper receipt adds the local account identity boundary.

### 32.7 Partial and blocked variant routes

**`productVariant.created` — PARTIAL**
- SQL checks the parent product mapping and can return an existing variant mapping.
- The route has no durable event receipt/request hash/result that compares the full variant creation payload on same-key replay.
- Same local variant mapping with changed SKU/barcode/attributes/prices must not be assumed to reject changed-payload key reuse.
- Keep separate tests for concurrent first create, exact replay, changed payload with same key, same key with changed local variant ID, parent mapping absence, and mapping uniqueness/rollback.
- Do not promote this path to receipt-backed on the basis of mapping existence alone.

**`productVariant.updated` / `productVariant.archived` — BLOCKED**
- The worker's F14-04 guard throws before RPC dispatch.
- No worker-to-server fingerprint path exists for these events in the current enabled route.
- Preserve the Outbox conflict and the guard. No SQL maintenance RPC is to be enabled by F14-26.

### 32.8 Correction to F14-25 validator note

The F14-25 text described `requiredNumber` as potentially accepting fractional values. The current `src/data/syncWorker.ts` implementation actually checks `Number.isSafeInteger(value)` and `value >= 0`. Therefore the cash-opening `p_opening_balance` path does **not** have the suspected fractional-number gap at this worker validation boundary. The argument remains `bigint` in SQL and is guarded by the integer validator. This corrects the earlier concern; no source change is needed for that point.

### 32.9 Hash-field and replay test matrix for later isolated execution

For each operation family, capture the exact server hash input fields and execute:

1. Same store + same key + byte-for-byte identical event payload → same Outbox row; after server commit and dropped response, exact replay returns the original result and produces one business effect.
2. Same store + same key + changed business field included in server hash → deterministic key-reuse rejection and no second effect.
3. Same store + same key + changed field omitted from server hash but present in wrapper identity → assert mapping behavior and flag any alias/conflict.
4. Same key in another store → independent store scope, no cross-store result disclosure.
5. Same event key but different event type/operation family → rejection or independently documented receipt namespace behavior; never silently alias.
6. Concurrent same-key calls → one committed effect, stable result, no orphan `processing` receipt after transaction rollback.
7. Commit + lost response + exact replay → receipt/result and all wrapper mappings remain consistent.
8. Changed catalog `p_base_entity` with unchanged `p_entity` and key → conflict guard must reject stale base; receipt replay must not bypass the intended guard.
9. Variant create same-key changed-payload replay → retain PARTIAL until proven safe.
10. Variant update/archive → assert zero RPC calls due to F14-04.

### 32.10 Findings and status

- Outbox key and payload duplicate handling is local serialization equality, not a shared cryptographic fingerprint.
- Server-side receipt-backed paths independently compute MD5 fingerprints over selected business fields and persist result identity/JSON under store-scoped keys.
- Wrapper-to-base forwarding of `p_event_key` was statically traced for the listed families; static forwarding does not prove live transaction/lock behavior.
- A meaningful open question remains around wrapper-local IDs that are not included in base operation hashes. Isolated tests must prove exact local mapping cardinality and event-identity consistency, not only one financial effect.
- Catalog guarded base snapshot remains outside delegated receipt fingerprint.
- `productVariant.created` remains PARTIAL; variant update/archive remain blocked by F14-04.
- F14-25 cash-opening integer-validator concern is corrected: `requiredNumber` uses `Number.isSafeInteger`.
- No test, RPC, database session, SQL execution, migration, lint, typecheck, build, device test, merge, master update or Vercel deployment was performed.
- No `src/domain/`, application source, SQL/migration, production database, eight stores or ten accounts were modified or queried.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 33. F14-27 — Local/server identity mapping consistency audit

**Disposition: static source + migration audit only; runtime mapping cardinality remains unverified.**

### Scope and evidence

Read-only inspection on this branch covered:
- `src/data/db.ts`, `src/data/syncEntityMap.ts`, `src/data/syncWorker.ts`, and `src/data/syncOutbox.ts`.
- Mapping foundation and evolution: `202612080002_sync_entity_mappings.sql`, `202612080024_allow_device_identity_mappings.sql`, and `20261208190324_allow_multiple_device_local_ids_per_remote_entity.sql`.
- Event wrappers and receipt paths: migrations `202612080006` through `202612080016`, `202612080019`, `20261208193205`, and `202612090005`.

No SQL was executed and no database or production records were queried.

### 33.1 Identity invariants actually enforced

**Local Dexie database**
- Schema v4/v5 defines unique compound indexes for `[storeId+entityType+localId]` and `[storeId+entityType+remoteId]`.
- `saveSyncEntityMapping` runs in a read-write transaction, returns an existing identical local mapping, rejects a local ID already pointing elsewhere, rejects a remote ID already assigned to another local ID, and then inserts.
- Thus one local Dexie database enforces a one-to-one mapping per store/entity type. The unique indexes are the final local duplicate barrier even if application-level checks race.
- This is a per-device guarantee. It does not make separate device databases share one local UUID namespace.

**Server PostgreSQL table**
- Migration `202612080002` initially declared unique constraints on both `(store_id, entity_type, local_entity_id)` and `(store_id, entity_type, remote_entity_id)`.
- Migration `20261208190324` deliberately drops the second unique constraint and creates a non-unique remote lookup index. Its stated purpose is to allow multiple devices' local UUIDs to refer to one shared remote entity.
- The server therefore enforces one remote target per local identity, but intentionally does **not** enforce one local identity per remote entity.
- `source_event_key` is a required bounded text column, but it has no unique constraint. There is no database-wide one-row-per-event-key guarantee in `sync_entity_mappings`.
- The intended cross-device invariant is many local aliases → one remote row, while each device-local identity remains stable. The database does not distinguish a legitimate second device alias from an unintended alias caused by changed local identity under a replayed event key.

### 33.2 Event-family mapping trace

| Outbox event family | Server mapping behavior | Static conclusion |
|---|---|---|
| `product.created`, `customer.created`, `supplier.created` | Catalog RPC stores local UUID as remote UUID, inserts mapping, and writes a `sync_event_receipts` row unique on `(store_id,event_key)`. Receipt replay checks event type, entity type, local ID, and request hash. | Strong same-key identity binding for these receipt-backed catalog events. |
| `product.updated`, `product.archived` | Guarded catalog wrapper checks base state then delegates to the same receipt-backed catalog RPC. | Mapping identity is receipt-backed; F14-26's separate base-snapshot fingerprint caveat remains. |
| `sale.created`, `purchase.created` | Base operation request uses store + event key and business request hash. Wrapper inserts invoice, line, and optional debt mappings; each local mapping is read back and checked against the resolved remote ID. Line IDs map to themselves. | Per-local mapping is checked, but a different local invoice/debt ID under a replayed key can create another alias to the same operation result because the wrapper-local ID is not bound by a unique event-key constraint. |
| `payment.created` | `operation_requests`-backed base payment request; wrapper maps payment and each allocation, then reads back each local mapping and checks remote ID. Allocation IDs are passed through as their own remote IDs. | Same alias risk for a changed local payment ID; allocation aliases also lack event-key uniqueness. |
| `expense.created` | Wrapper maps expense and its cash movement, with readback checks for both. | Same alias risk for changed local expense/movement IDs under an otherwise replayed base operation key. |
| `cash.withdrawal_created` | Wrapper maps the generated cash movement and verifies the local mapping's remote ID. | Same alias risk for changed local movement ID under the same underlying cash-operation key. |
| `sale_return.created`, `purchase_return.created` | Wrapper resolves original invoice/debt mappings, invokes the return operation, maps the return, and verifies its mapping. | Same alias risk for changed local return ID if the underlying return operation replays the same key/result. |
| `sale.cancelled`, `purchase.cancelled` | Wrapper resolves the existing invoice mapping and delegates cancellation; it does not create a new entity mapping. | Uses the original invoice identity; no new alias is created by the cancellation wrapper itself. |
| `inventory.damage_created`, `inventory.stock_count_created` | Wrapper maps the adjustment and stock movement separately, with readback checks; guarded variants first resolve and lock the parent product mapping. | Same alias risk for changed local adjustment or movement IDs if the base operation returns the same keyed result. |
| `debt.opening_created` | Receipt unique on store + event key; request hash includes debt payload and party local ID; receipt replay validates debt local ID and request hash. Debt mapping uses the same UUID locally/remotely and is read back. | Strong same-key identity binding, subject to the receipt and mapping constraints. |
| `cash.opening_created` | Receipt unique on store + event key; request hash includes local cash-account ID and opening details; replay validates local ID/hash. The generated remote cash account is mapped and read back. | Strong same-key identity binding for the cash-account mapping. |
| `productVariant.created` | RPC first looks up a mapping by local variant ID; if found, it returns that remote ID without validating the event key or a durable request fingerprint. If absent, it creates a new variant and inserts a mapping. | **PARTIAL**: same-key changed-payload or changed-local-ID replay is not rejected by a durable event receipt. Preserve F14-04 and existing fail-closed variant update/archive guard. |

### 33.3 Confirmed risks and limitations

**P1 — Wrapper-local alias creation on replay**
- The base idempotency key can return the original remote business result, while wrapper identity arguments such as `p_local_sale_id`, `p_local_payment_id`, `p_local_expense_id`, `p_local_return_id`, `p_local_damage_id`, or `p_local_count_id` are not consistently part of the delegated base request fingerprint.
- The wrapper then inserts a mapping for the supplied local ID. Since the remote-ID uniqueness constraint was intentionally removed and `source_event_key` is not unique, a changed local ID can become a second local alias for the same remote result.
- Existing readback checks prove that the *submitted local ID* resolves to the expected remote ID. They do not prove that the event key has only one local identity.
- This does not by itself prove a duplicate financial effect: the base operation's idempotency may still return the same remote row. It does prove that mapping cardinality can grow and that one event key is not a unique mapping identity.

**P1 — Product variant create has no durable same-key request receipt**
- The existing-mapping fast path keys only on store/entity/local variant ID and returns the mapped remote ID without comparing request payload or source event key.
- A replay using the same local variant ID but changed SKU/barcode/attributes/prices may be treated as already complete without a mismatch rejection.
- A changed local variant ID with the same event key can take the create path again because there is no unique event-key receipt in this RPC.
- Keep this route marked PARTIAL. Do not remove F14-04's `productVariant.updated` / `productVariant.archived` pre-RPC guard.

**P2 — Local mapping persistence follows the remote RPC in multiple independent Dexie transactions**
- `applyEvent` first receives the remote result, then persists the primary mapping and any secondary mappings one at a time.
- A browser/process interruption between those writes can leave a partial local mapping set even though the server transaction committed. A later exact replay can repopulate missing local mappings when the wrapper returns the same result, but this recovery path is not a single local atomic commit.
- The server-side wrapper mappings are transactionally written within the RPC; the local Dexie mappings are not grouped into one transaction for the whole event.
- This is a recoverability/consistency limitation, not evidence of duplicate server-side ledger effects.

**P2 — Server remote aliases are intentionally many-to-one**
- Do not restore global uniqueness on `(store_id,entity_type,remote_entity_id)`: that would break the documented multi-device identity model.
- A future hardening design must distinguish an authorized device-local alias from an unintended same-event alias, rather than reintroducing a global one-local-per-remote rule.

### 33.4 Recommended follow-up design (not implemented here)

1. Keep the current per-device Dexie uniqueness constraints and the server's local-identity unique constraint.
2. Introduce an explicit device identity or mapping-origin dimension if the product needs to audit which device owns each local alias.
3. For each wrapper family with delegated operation idempotency, bind the wrapper's local identity set to the durable event receipt/request record, or persist a separate unique event-identity record keyed by `(store_id,event_key,event_type)` with a canonical identity manifest. Exact replay must match the full manifest; changed local IDs must fail rather than silently add aliases, except through an explicit multi-device alias registration flow.
4. For `productVariant.created`, add a durable request receipt/fingerprint and concurrency-safe first-create behavior in a separately authorized SQL design. Do not improvise this in the current audit.
5. Consider grouping all local `saveSyncEntityMapping` calls for one acknowledged event into one Dexie read-write transaction, while preserving current unique-index checks.
6. Add isolated database tests for same-key/same-payload/same-local-ID replay; same-key/same-payload/changed-local-ID replay; same-key/changed-payload replay; two-device legitimate alias registration; collision on local ID; collision on remote ID; and interruption between server commit and local secondary-map persistence.

### 33.5 F14-27 disposition and guardrails

- Completed as a documentation-only static audit.
- No edits to `src/domain/`, application source, `src/data/`, SQL, migrations, production Supabase, stores, accounts, `master`, or Vercel.
- No tests, lint, typecheck, build, live RPC, database session, or device trial were run. These remain deferred until the planned development stages are complete.
- The audit does not establish live database constraints or runtime concurrency outcomes; it establishes what the checked-in migration/source definitions specify.
- F14-04 remains active. `productVariant.updated` and `productVariant.archived` remain fail-closed before RPC dispatch.
- Phase 14 remains **NOT VERIFIED / HOLD**. No commercial multi-device exactly-once or identity-cardinality claim is authorized by this static review.


## 34. F14-28 — Pull / Change Feed and Snapshot identity reconstruction audit

**Disposition: static source + migration audit only. A material snapshot coverage defect is documented below; Phase 14 remains HOLD.**

### Scope

Read-only inspection covered:
- `src/data/storeChanges.ts`, `src/data/applyStoreChanges.ts`, `src/data/syncEntityMap.ts`, `src/data/storeSnapshot.ts`, `src/data/storeHydration.ts`, `src/data/syncWorker.ts`, and `src/data/db.ts`.
- `20261208191440_store_incremental_change_feed.sql`, `202612090003_add_product_variant_sync_capture_and_snapshots.sql`, `202612080022_store_snapshot_rpc.sql`, and the later replacement `202612100002_phase10_snapshot_request_idempotency.sql`.

No SQL or RPC was executed; no production database or user/store data was queried.

### 34.1 Incremental Pull / Change Feed — strengths

1. `downloadStoreChanges` validates store identity, revision monotonicity, transaction ordering, sequence ordering, row ID consistency, supported entity type, and page cursor boundaries. It consumes complete transactions rather than splitting one server revision.
2. `applyStoreChangeTransaction` applies each revision inside one Dexie read-write transaction that includes business tables, `syncEntityMappings`, `syncCursors`, and Outbox. A failure rolls back the transaction and cursor together.
3. Before applying row bodies, it resolves IDs for every change in the transaction and stages missing identity mappings. This allows a debt, payment allocation, invoice line, return line, or movement to refer to another row delivered in the same server transaction, independent of feed trigger sequence.
4. Existing remote→local mapping is reused when its local entity row exists. A local ID already mapped to a different remote ID fails closed. The unique Dexie compound indexes remain a final collision barrier.
5. Normalization remaps important foreign keys: sale customer; purchase supplier; debt/payment party; debt invoice reference; payment allocation payment/debt; cash movement reference; stock movement product/variant/reference; variant parent product; sale/purchase lines and return-line references; return parent invoice; suspended-cart customer/product.
6. Sale/purchase line rows are folded into their parent document's embedded `lines` collection by stable line ID. Return lines are similarly folded into return records. This preserves the app's local document shape rather than requiring separate line tables.
7. Feed deletes are rejected for financial/reference entities; only suspended-cart deletion is accepted. Active local Outbox writes block pull, while unresolved conflict-referenced records are pinned.
8. Product-variant feed capture was added in `202612090003`, including the product-variant trigger and snapshot function revision at that point.

### 34.2 Incremental Pull — limitations

- Feed transactions carry remote row identities and full row data, not a separate per-row local identity manifest. A receiving device reconstructs its own mapping as remote ID → existing local ID (if present), otherwise remote ID. This is appropriate for a new device, but it does not reproduce another device's local UUIDs.
- `chooseLocalId` falls back to the first mapping candidate when no local row exists. The local unique remote index ordinarily limits a device to one candidate; the selection is not itself a deterministic conflict-resolution protocol if legacy/corrupt duplicate mappings already exist.
- Line rows have no standalone Dexie entity table. Their mappings are staged by remote line ID, while the line data is embedded into its parent document. The invoice/return parent and referenced line identity must therefore arrive in a coherent feed transaction or be available from prior revisions; otherwise application aborts and leaves the cursor unchanged.
- The code creates mappings for every mappable feed entity, but there is no separate completeness manifest stating how many child identities the server transaction was expected to contain. A missing child change would not necessarily be detectable solely from cursor continuity.
- Local mapping persistence is atomic with the feed revision, which is stronger than the Outbox push path's separate per-mapping writes.

### 34.3 Snapshot coverage — critical finding

**P1 — Latest snapshot function omits `productVariant` rows.**
- Migration `202612090003_add_product_variant_sync_capture_and_snapshots.sql` replaces `begin_store_snapshot` and explicitly adds `productVariant` rows from `public.product_variants` to the snapshot materialization query.
- The later migration `202612100002_phase10_snapshot_request_idempotency.sql` replaces `begin_store_snapshot` again to add durable request-key tombstones, but its materialization UNION omits the `productVariant` SELECT.
- Because migrations are applied chronologically, the later function definition is the effective one. The omission therefore regresses the earlier product-variant snapshot coverage.
- `storeHydration.ts` supports `productVariant`, validates that each variant's parent product exists, and validates variant references in sale/purchase/return lines. But if the snapshot has no variant rows, variants are silently absent when not referenced; when a sale/purchase/return line references one, hydration fails closed with a missing-variant reference.
- Consequently, a second device restored from the latest snapshot cannot be considered complete for shops using product variants. This is a source/migration-defined defect, not a live database observation.

**P1 — Snapshot row set includes purchase-return lines, but must retain the later function's full coverage.**
- The effective `202612100002` function includes both `saleReturnLine` and `purchaseReturnLine`, along with products, customers, suppliers, cash accounts/movements, expenses, sales/sale lines, purchases/purchase lines, debts, payments/allocations, inventory movements/counts/damages, returns, day closes, suspended carts, and sync-entity mappings.
- The earlier `202612080022` function also included purchase-return lines; `202612090003` added product variants; the final `202612100002` replacement retained purchase-return lines but dropped product variants. Do not misdiagnose purchase-return-line coverage as absent in the latest function.

### 34.4 Snapshot identity reconstruction and relationships

- The snapshot captures `syncEntityMapping` rows, but hydration deliberately does **not** import another device's `localEntityId` as the new device's local identity. It creates identity mappings with `localId = remoteId` for each syncable server row. This is coherent with the snapshot's server UUID primary keys and prevents copying another device's local UUID namespace.
- For suspended-cart product references, hydration separately uses captured mapping rows' `localEntityId → remoteEntityId` pairs to translate any legacy device-local product reference to the server product ID, then stores that ID on the new device.
- Hydration rebuilds identity mappings for products, variants, customers, suppliers, sales, purchases, debts, payments, payment allocations, cash accounts/movements, expenses, returns, invoice lines, return lines, damages, stock counts, and stock movements. Day closes and suspended carts are restored as data but are not mapping entity types.
- Invoice lines are reconstructed from separate `saleLine` / `purchaseLine` rows and attached to their parent documents. Return lines are attached using the return parent IDs. Debts and payments rebuild local `partyId` from customer/supplier IDs; payment allocations retain payment/debt references.
- Hydration validates product/variant, customer/supplier, invoice, debt, payment-allocation, return and line references before writing. It inserts business rows, mappings and the snapshot base cursor in one Dexie transaction. Existing non-empty local data or pending Outbox events cause fail-closed rejection.
- The snapshot captures a `baseRevision` under the store sync-state lock; subsequent feed pull must continue from that cursor. Snapshot download validates stable snapshot identity, row count, sequential ordinals and completion before hydration.

### 34.5 Recommended remediation and acceptance evidence (not implemented)

1. Restore the `productVariant` UNION row in the **next separately authorized migration** that replaces `begin_store_snapshot`. Preserve the durable snapshot request/tombstone behavior introduced by `202612100002`; do not edit historical migrations in this audit.
2. Add a snapshot manifest or explicit per-entity counts so hydration can distinguish a legitimately empty entity set from an omitted entity family. At minimum include all feed entity types and all relationship-bearing child tables.
3. Add isolated tests for a second-device snapshot containing: variant-only catalog rows; sale and purchase lines with variants; debts linked to sales/purchases; payments with multiple allocations; sale and purchase returns with return lines; expense/cash movements; damage/count/stock movements; and suspended carts with references originating from a different device-local ID.
4. Add feed tests where parent and child rows arrive in one transaction in reverse trigger order, where a child arrives in a later revision, and where a missing mapping/reference causes rollback with an unchanged cursor.
5. Validate after hydration that every mapping's local target exists where a target table exists, every remote ID is unique per entity type in that device, and every relationship resolves to the reconstructed local row.
6. Preserve the existing snapshot request idempotency/tombstone design and F14-04 fail-closed product-variant update/archive guard.

### 34.6 F14-28 disposition and guardrails

- Documentation-only audit completed. No source, `src/domain/`, SQL/migration, production Supabase, store/account data, `master`, or Vercel changes were made.
- No tests, lint, typecheck, build, database session, live RPC, or device trial were run; these remain deferred per the development-first plan.
- The snapshot product-variant omission is a confirmed static defect in the latest checked-in migration definition and must be fixed before claiming snapshot completeness for variant-enabled stores.
- F14-04 remains active. `productVariant.updated` and `productVariant.archived` remain blocked before RPC dispatch.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 35. F14-29 — Cross-path entity coverage and snapshot/feed parity matrix

**Disposition: documentation-only static audit. Two material product-variant coverage gaps remain; no code or SQL change is included.**

### 35.1 Canonical entity-family comparison

The checked-in implementation has four distinct coverage layers:
1. Server trigger capture → `store_sync_change_log`.
2. Pull parser and `applyStoreChangeTransaction` → accepted entity type, local table/embedded representation, and identity mapping.
3. Snapshot materialization → `store_sync_snapshot_rows`.
4. Snapshot hydration → reconstructed business rows, references, identity mappings, and base cursor.

| Entity family | Change-feed capture | Pull/apply | Latest snapshot materialization | Hydration |
|---|---|---|---|---|
| Store | Yes | Yes; preserves device-specific role | Yes | Yes |
| Product | Yes | Yes + mapping | Yes | Yes + mapping |
| Product variant | Trigger added by `202612090003` | Yes + parent-product mapping | **Missing in latest function** | Supported + parent validation |
| Customer / supplier | Yes | Yes + mapping | Yes | Yes + mapping |
| Cash account / cash movement | Yes | Yes + mapping and movement reference normalization | Yes | Yes + mapping |
| Expense | Yes | Yes + mapping | Yes | Yes + mapping |
| Sale / sale line | Yes | Parent row + embedded line patch; mappings for both | Both rows | Parent with reconstructed lines + both mappings |
| Purchase / purchase line | Yes | Parent row + embedded line patch; mappings for both | Both rows | Parent with reconstructed lines + both mappings |
| Debt | Yes | Yes + party and invoice reference mapping | Yes | Yes + party relationship validation |
| Payment / allocation | Yes | Both mapped; allocation references payment and debt | Both rows | Both reconstructed + reference validation |
| Stock movement / count / damage | Yes | Yes + product/reference normalization | All three | All three + product validation |
| Sale return / return line | Yes | Parent and embedded line patches; line links to sale line | Both rows | Parent with return lines + sale-line validation |
| Purchase return / return line | Yes | Parent and embedded line patches; line links to purchase line | Both rows | Parent with return lines + purchase-line validation |
| Day close | Yes | Yes; not an entity mapping type | Yes | Yes; no mapping by design |
| Suspended cart | Yes | Yes; product/customer references normalized; delete allowed | Yes | Yes; legacy product-local IDs translated through snapshot mapping rows |
| Sync entity mapping | No dedicated change-feed entity type/trigger | Not applied as a business change | Yes | Read for suspended-cart translation and as a fallback; new-device identity mappings are rebuilt from business rows |

### 35.2 Material gap A — Product variants absent from effective snapshot

This confirms the F14-28 finding at coverage-matrix level:
- The effective `begin_store_snapshot` definition in `202612100002_phase10_snapshot_request_idempotency.sql` has no `productVariant` row source.
- Hydration supports variants, but cannot recreate rows absent from the snapshot.
- If variant-bearing sale, purchase, or return lines are present, hydration's reference validation rejects the snapshot because the referenced variant is missing.
- If no current document references a variant, the snapshot may appear to restore successfully while silently omitting catalog variants.

**Disposition: P1 snapshot completeness defect.** Restore the variant row source in a forward-only migration that preserves the durable request/tombstone behavior. Historical migration files remain untouched in this audit.

### 35.3 Material gap B — No backfill for variants that existed before trigger installation

- The original feed trigger installation in `20261208191440_store_incremental_change_feed.sql` did not include `product_variants`.
- The later `202612090003_add_product_variant_sync_capture_and_snapshots.sql` adds a trigger for future INSERT/UPDATE/DELETE operations and updates the snapshot definition at that time.
- Trigger installation does not itself append pre-existing product-variant rows to `store_sync_change_log`.
- Therefore a device whose feed cursor is already beyond the time variants were created will not receive those pre-existing variants merely because the new trigger exists. Subsequent edits may emit a change, but untouched legacy variants have no guaranteed feed event.
- Since the latest snapshot replacement also omitted variants, neither incremental feed nor a fresh snapshot is statically proven to recover the complete pre-existing variant catalog.

**Disposition: P1 historical coverage gap.** A separately designed, revision-safe backfill or a controlled full-resync/version transition is required. A naive trigger replay/backfill without cursor and transaction coordination could duplicate or reorder revisions; no such operation was attempted.

### 35.4 Change-feed and snapshot parity observations

- All other business entity families in the current parser's `ENTITY_TYPES` have corresponding feed capture and apply paths, and their row families are present in the latest snapshot query and hydration grouping.
- `syncEntityMapping` is intentionally not a feed business entity. Device-local aliases are not portable device identities; hydration rebuilds a new device's mappings from server entity UUIDs. Snapshot mapping rows are additionally used to translate suspended-cart product references that may contain an older local product UUID.
- `saleLine`, `purchaseLine`, `saleReturnLine`, and `purchaseReturnLine` are separately captured and snapshotted, then folded into parent documents during local apply/hydration. They are not independent Dexie tables.
- `dayClose` and `suspendedCart` are synchronized data but are not in `SyncEntityType` mapping taxonomy. This is consistent with the current design, not automatically a missing mapping.
- Feed application applies each complete server revision, all associated mappings/line patches, and the cursor in one Dexie transaction. Snapshot hydration similarly writes business tables, mappings, and the base cursor atomically.
- Snapshot materialization captures the base revision while holding the store sync-state row lock. Pull resumes from that base revision, preventing a write from being committed between the snapshot view and its cursor under the documented locking design.
- Server feed change capture does not emit a separate `syncEntityMapping` change. This is acceptable only while remote identity is derivable from server entity UUIDs and local aliases remain device-local; any future server-side identity model change must revisit this assumption.

### 35.5 Required remediation / later acceptance checklist (not implemented)

1. Add `productVariant` to the effective snapshot UNION in a new forward-only migration; preserve all logic from `202612100002` for request identity, tombstones, expiration, and base revision.
2. Design a safe one-time historical variant backfill or force a versioned snapshot resync. Specify how it coordinates with `store_sync_state`, row locks, active cursors, and the trigger to avoid gaps or duplicate revisions.
3. Build one machine-checkable coverage manifest linking each entity type to: server source table, trigger, feed enum/parser, apply table/embedded parent, reference normalizer, mapping policy, snapshot source, hydration group, and cursor behavior.
4. For every row in the manifest, test create/update/delete policy. Financial/reference deletes should remain fail-closed unless a documented tombstone protocol is introduced; suspended-cart deletion remains the currently supported exception.
5. Test snapshot-to-feed handoff at base revision with writes immediately before, during, and after snapshot creation; include multiple changes in one transaction and paginated feed boundaries.
6. Test variant-only catalog, old variant with no later edit, variant referenced by sale/purchase/return lines, and variants created concurrently with the historical backfill.
7. Add count/identity reconciliation: per-entity snapshot source count versus downloaded count; verify all parent-child references and all mapping targets before cursor commit.
8. Preserve the existing multi-device mapping model from F14-27; do not reintroduce global one-local-per-remote uniqueness.

### 35.6 F14-29 disposition and guardrails

- Completed as a static source/migration coverage audit and documentation update only.
- No application source, `src/domain/`, SQL/migration, production Supabase, stores/accounts, `master`, or Vercel changes.
- No tests, lint, typecheck, build, SQL execution, database session, live RPC, or device trial were run; all remain deferred under the development-first plan.
- Product-variant snapshot omission and missing historical feed backfill are both documented as P1 gaps. They are not fixed by this audit.
- F14-04 remains active; `productVariant.updated` and `productVariant.archived` remain fail-closed before RPC dispatch.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 36. F14-30 — Delete, archive, cancellation, and reversal safety across Change Feed

**Disposition: documentation-only static audit. Financial/reference hard deletes fail closed; cancellation is represented by append-only reversal movements plus status updates. One availability risk and one audit-history coverage limitation are recorded.**

### 36.1 Server capture semantics

- `capture_store_sync_change()` runs AFTER INSERT/UPDATE/DELETE on the registered entity tables. INSERT and UPDATE emit `operation='upsert'` with `to_jsonb(NEW)`; DELETE emits `operation='delete'` with `to_jsonb(OLD)`.
- The captured row retains its original `id` and `store_id`, allowing the client parser to validate the identity even for a delete tombstone.
- Each store transaction receives one serialized revision, with increasing `sequence_no` values for its changes. Trigger capture and business mutation participate in the same PostgreSQL transaction: if capture fails, the originating write fails too.
- The original trigger list covers stores, products, customers, suppliers, cash accounts/movements, expenses, sales/lines, purchases/lines, debts, payments/allocations, stock movements/counts, damages, returns/return lines, day closes, and suspended carts. The later product-variant migration adds the product-variant trigger and entity discriminator.
- There is no trigger registration for `audit_logs` in this Change Feed capture list. Cancellation's business state and financial movements are captured, but the separate audit-log row/reason is not itself a Change Feed entity in the current protocol.

### 36.2 Client delete policy — fail closed for financial/reference rows

- `downloadStoreChanges` accepts only the explicit `upsert` or `delete` operation and validates row identity/store scope before returning a transaction.
- Before any row is applied, `applyStoreChangeTransaction` rejects every delete except `suspendedCart`. This includes product/catalog deletes, invoice and invoice-line deletes, debt/payment/allocation deletes, cash/stock movement deletes, return/return-line deletes, and product-variant deletes.
- The rejection occurs inside the single Dexie transaction. No row, mapping, or cursor from that revision commits. The same revision is required on the next attempt, so the client cannot silently skip the unsupported delete.
- Suspended-cart deletion is the only supported physical delete; it removes only the disposable cart row. It does not delete a customer, product, invoice, or financial movement.
- This protects historical financial data from being silently erased on receiving devices and prevents orphaning embedded invoice/return lines through an unsupported child delete.

### 36.3 Availability risk — unsupported hard delete blocks the whole revision

**P1 operational risk (fail-closed by design, but requires an explicit remediation path):**
- A single unsupported delete causes the entire server revision to fail application, including unrelated upserts in that same transaction.
- Because the cursor remains at the preceding revision, subsequent revisions cannot be applied; the device remains blocked at the same offending revision until an operator-supported recovery or protocol upgrade exists.
- This is safer than dropping a financial row or advancing the cursor past a missing relationship, but it is not a complete operational recovery strategy.
- Cascading foreign-key deletes may produce multiple child DELETE trigger events in the same transaction. The client will reject the revision at the first unsupported delete; it does not attempt partial cascade reconstruction.
- No automatic tombstone/archive conversion, skip mechanism, or dead-letter cursor advancement is implemented for these deletes. Do not work around this by manually advancing the cursor or deleting the Outbox/mapping/history rows.

**Required future design:** prohibit hard deletion of synchronized financial/reference entities at the server boundary, or introduce a versioned, typed tombstone protocol with explicit entity-specific semantics, dependency ordering, and retention rules. Any such protocol must preserve financial movements and prove parent/child referential closure before cursor advancement.

### 36.4 Archive and soft-delete semantics

- The feed protocol has no separate `archive` operation. An archive represented as an UPDATE is transported as `upsert` with the updated row body.
- The apply path normalizes the complete row and writes it with Dexie's `put`; it does not physically delete the existing row when an archive/status field changes.
- Therefore an archive is safe from physical erasure only if the originating application/database operation truly retains the row and its relationships. This static audit does not establish a universal archive flag contract for every entity family.
- The current parser does not interpret a generic `archived`, `deleted`, or `is_active` property as a delete instruction. That is intentionally safer than inferring physical deletion from a status field, but it means UI filtering/visibility semantics must be consistent across devices.
- Product-variant update/archive remains blocked by F14-04 before RPC dispatch; this audit does not relax that guard.

### 36.5 Cancellation and reversal are upserts plus compensating movements

Static review of the sale/purchase cancellation worker routes and `202612090008_variant_aware_cancellations.sql` shows:
- The worker sends `sale.cancelled` / `purchase.cancelled` through dedicated cancellation RPC wrappers; it validates the cancelled invoice status and the associated audit payload before dispatch.
- Cancellation functions do not delete the original sale or purchase. They update the original document's status to `cancelled`, which the Change Feed captures as an invoice upsert.
- Sale cancellation inserts compensating `stock_movements` with type `sale_cancel`; purchase cancellation inserts `purchase_cancel` movements. These are new rows, not edits/deletions of the original stock ledger.
- Where applicable, cancellation updates the linked debt to settled/zero remaining and adjusts customer/supplier balances. Those updates are captured as debt and party upserts.
- Cash reversal is recorded as a new `cash_movements` row with `sale_cancel` / `purchase_cancel` movement type, rather than deleting the original cash movement.
- The cancellation writes an `audit_logs` entry and completes the durable `operation_requests` record. The audit log itself is not included in the current Change Feed entity trigger list; the invoice status and compensating cash/stock/debt changes are the replicated evidence visible to other devices.
- Purchase cancellation includes safeguards against existing purchase returns, allocated/changed supplier debt, insufficient remaining stock, and later stock movements. Sale cancellation similarly validates its debt/return state and reverses through compensating entries.
- These are static code/migration observations, not proof of concurrent runtime correctness or successful live RPC execution.

### 36.6 Parent/child and movement-ledger integrity

- Invoice-line and return-line DELETE events are rejected like all other non-cart deletes. Thus the feed does not silently remove a line from the local embedded document.
- Upserted line rows are grouped by parent identity and patched into the parent document. Missing parent or missing referenced original invoice line throws before the revision cursor commits.
- Return parent upserts and return-line upserts must resolve their original sale/purchase and source invoice-line mappings. A missing mapping/reference aborts the complete revision.
- Payment-allocation upserts must resolve both payment and debt identities. Debt/payment party references must resolve to a customer or supplier. Stock/cash movements normalize their source references. These failures are fail-closed rather than silently detaching relationships.
- A complete revision, its business rows, mappings, embedded line patches, and cursor are committed in one Dexie transaction. Any thrown validation error rolls all of them back together.
- Conflict-protected rows are deliberately skipped while the revision cursor may advance. Their referenced invoice lines are pinned when the parent identity is present in the conflict payload. This preserves the local conflicted record, but the resulting local view can remain intentionally stale until conflict resolution; it must not be described as fully reconciled while conflicts remain.

### 36.7 Findings and required follow-up

1. **P1 — Unsupported hard-delete revision can permanently stall a device's feed.** Keep fail-closed protection, but design an explicit recovery/versioned tombstone path; never skip by editing the cursor.
2. **P2 — Cancellation audit reason/details are not replicated as an audit-log entity.** Decide whether each device needs the reason/details. If yes, add a separately authorized audit-event feed design with immutable event identity and access controls; do not overload invoice status or financial movement rows.
3. **P2 — Archive contract needs explicit per-entity definition.** Document which fields represent archive/inactive state, which records remain queryable, and how related records behave. Do not infer deletion from arbitrary status fields.
4. Add isolated tests for: a single financial DELETE; parent and child cascade DELETE in one revision; suspended-cart DELETE; archive UPDATE; cancelled invoice plus stock/cash/debt reversal rows in one revision; missing parent/line mapping; conflict-pinned invoice with unrelated upserts; and cursor unchanged after every rejected revision.
5. Add a server-side acceptance rule preventing hard deletion of ledger rows and reference entities unless the future tombstone protocol is in force.
6. Preserve append-only cash/stock movement history, cancellation idempotency, transaction-level revision ordering, and the atomic Dexie apply-plus-cursor transaction.

### 36.8 F14-30 disposition and guardrails

- Completed as a static source/migration audit and documentation update only.
- No application source, `src/domain/`, SQL/migration, production Supabase, store/account data, `master`, or Vercel changes.
- No tests, lint, typecheck, build, SQL execution, database session, live RPC, or device trial were run; these remain deferred under the development-first plan.
- Financial/reference hard deletes remain rejected; only suspended-cart deletion is currently accepted.
- F14-04 remains active; product-variant update/archive remains fail-closed before RPC dispatch.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 37. F14-31 — Sync conflict detection, retention, resolution, and financial replay safety

**Disposition: documentation-only static audit. Local rejected operations are retained in the Outbox; remote conflicting feed rows can be skipped while the cursor advances. Product conflicts have an explicit two-choice resolver, but general financial conflicts do not. No evidence of a duplicate financial effect was found in the client retry path, subject to the server receipt/idempotency caveats already recorded in F14-26.**

### 37.1 Detection and classification

- `classifySyncFailure` maps recognized stock, cash, debt, return, cancellation, stale catalog, and variant-guard responses to `business_conflict`.
- Recognized permanent validation/authorization failures are terminal `permanent`; network, timeout, server and unknown errors remain `transient` and retryable.
- `releaseSyncEvent` retains the original Outbox row, event ID, store, event type, idempotency key, and payload. A terminal failure changes its status to `conflict`, stores `failureCategory` and `lastError`, clears the lease, and increments attempts. It does not delete the local business record or its operation marker.
- Transient failures return to `pending` with bounded exponential backoff and the same identity/payload. This avoids creating a new logical operation merely because transport failed.
- The classifier is marker-based. Any server error whose text does not match a known marker is treated as transient; that is conservative against false conflict decisions but can cause repeated retries for an unrecognized deterministic failure.

### 37.2 Preservation of the local conflicting version

- Conflict state is durable in `syncOutbox`; the original event payload is retained rather than overwritten by the server response. For financial events this payload includes the locally prepared invoice/payment/return/cancellation or inventory operation and its associated IDs/values.
- During pull, `applyStoreChangeTransaction` gathers IDs recursively from every terminal conflict payload. If a downloaded server row resolves to one of those local IDs, the row is skipped so it cannot overwrite the local version while the Outbox conflict remains.
- Invoice-line and return-line children are additionally pinned when their parent invoice/return is pinned. Other unrelated rows in the same server revision continue to apply.
- The complete revision and cursor still commit atomically. Thus the client can advance past the server version it skipped. The local version remains in Dexie and the Outbox, but the skipped remote row body is **not copied into a separate local conflict snapshot**.
- The remote version remains on the server and in its server history; however, after the cursor advances, the ordinary incremental feed will not replay that same revision automatically. A conflict resolver must explicitly fetch/reconcile the current remote state or use another authoritative recovery path.

### 37.3 Resolution coverage — product only

The current explicit resolver is `resolveProductSyncConflict`:
- `keep_remote` fetches the current product by its mapped remote ID and store, writes that server version into the local product row, and deletes the matching conflict event in one Dexie transaction. It intentionally abandons the rejected local product edit.
- `keep_local` fetches the latest server product, stores it as the new `baseProduct` in the same retained event, and returns that event to `pending` with the same event ID, idempotency key, and chosen local product payload. The guarded catalog RPC compares the refreshed base again; another concurrent server edit can conflict again rather than silently overwrite.
- Both choices revalidate that the event is still a conflict and that the mapped product belongs to the selected store.
- The UI exposes these two choices for product update/archive conflicts.

**Coverage gap P1:** `getProductSyncConflict` and the UI resolver only cover `product.updated` and `product.archived`. A terminal business conflict for sale, purchase, payment, expense, withdrawal, return, cancellation, damage, stock count, or opening debt remains in the Outbox without a general owner-facing resolver in this path. Its referenced local rows remain pinned, and the server feed cursor may continue advancing. The current code therefore preserves local evidence but does not provide a complete reconciliation workflow for financial conflicts.

### 37.4 Can conflict handling lose one device's changes?

- The rejected local operation is retained in the Outbox, and its local row(s) are pinned during pull. This prevents the ordinary Change Feed from overwriting the local conflicting row.
- The corresponding server row is not locally snapshotted when skipped. For product conflicts, the resolver explicitly fetches the latest server row; for other conflict types, there is no equivalent generic fetch-and-merge resolver in the inspected code.
- Consequently, **no automatic merge of both versions exists**. The system preserves the local payload and the server-side version, but the current local UI does not expose both versions or a general field-level comparison for financial conflicts.
- For `keep_remote`, the local product edit is deliberately discarded after the user chooses the server version. For `keep_local`, the local edit is retried against a refreshed server base; it is not a field-level merge and may overwrite server fields changed since the refreshed base only if the guarded RPC contract allows it. The server-side base comparison is therefore a critical safety boundary.
- The recursive pin collector is type-agnostic: it collects any nested `id` or `*Id` string and compares those strings to resolved local IDs. This can conservatively pin more than the one intended entity if identifiers overlap across entity types or if payloads contain unrelated referenced IDs. It does not itself delete those rows, but can leave them stale until conflict resolution.

### 37.5 Duplicate financial movement assessment

- A business conflict is terminal and is not automatically retried. This avoids repeatedly applying a rejected financial operation.
- A transient failure retains the same Outbox event ID, idempotency key, event type and payload on retry. A lease token prevents a stale worker from acknowledging/releasing a reclaimed event.
- The worker acknowledges/removes the Outbox row only after the RPC reports success and the response's entity/result fields are validated and required local identity mappings are saved.
- If the server commits but the response is lost, the retry uses the same key. The earlier F14-26 audit traces durable server request/receipt idempotency for the principal financial event families; that is the mechanism intended to return the prior result instead of creating a second logical movement.
- Mapping writes happen after the server RPC and are not one atomic transaction with the remote commit. If a mapping write fails partway through, the Outbox event remains retryable and the same key is reused; server idempotency should replay the result while the worker completes remaining mappings.
- F14-26 also documented wrapper-local identity aliases and the partial `productVariant.created` receipt path. Those caveats remain: same-key changed local identity must be covered by server-side tests, and variant create is not equivalent to the fully receipt-backed financial routes.
- Static review found no client path that intentionally generates a fresh idempotency key when retrying the same retained Outbox event. This is not live proof that every server RPC is exactly-once; no exactly-once claim is made.

### 37.6 Findings and required follow-up

1. **P1 — No general financial conflict resolver.** Add an owner-facing conflict inbox that shows event type, affected local records, error, local payload summary, and authoritative remote state. Resolution must be event-specific; do not offer a generic “keep local/remote” button for financial events.
2. **P1 — Skipped remote conflict version is not retained locally.** Before advancing a revision past a pinned row, persist an immutable remote conflict snapshot (or a durable reference plus verifiable revision/entity identity) in the same Dexie transaction as the cursor. Keep both local and remote versions available until explicit resolution.
3. **P1 — Financial conflict recovery needs explicit domain workflows.** For sale/payment/return/cancellation/stock conflicts, provide safe options such as retry after correcting a precondition, create a separately authorized compensating operation, or mark as reviewed without altering ledger history. Never edit/delete the original financial operation to force convergence.
4. **P2 — Type-agnostic recursive pinning can over-pin.** Replace it in a separately scoped change with an entity-aware dependency manifest, including parent-child invoice-line closure and movement/debt references.
5. **P2 — Unknown deterministic server errors may retry indefinitely.** Maintain a reviewed allowlist of transient SQLSTATEs and stable business/permanent codes; unknown codes should remain safely retained but surface for review after a bounded threshold rather than silently retry forever.
6. Add isolated tests for every conflict class; same-revision conflict row plus unrelated upserts; conflict parent with line children; remote snapshot persistence and cursor atomicity; resolver racing a new conflict; product keep-local with another intervening remote edit; server commit/lost response; partial mapping save; and same event key replay with changed local alias.
7. Preserve the Outbox identity/payload on conflict, local operation-intent evidence, server durable idempotency, append-only cash/stock movements, and the F14-04 pre-RPC variant update/archive guard.

### 37.7 F14-31 disposition and guardrails

- Completed as a static source/test review and documentation update only.
- No application source, `src/domain/`, SQL/migration, production Supabase, store/account data, `master`, or Vercel changes.
- Existing tests were inspected but not executed. No tests, lint, typecheck, build, SQL execution, database session, live RPC, or device trial were run; these remain deferred under the development-first plan.
- Local Outbox conflict payloads are retained; product update/archive conflicts have an explicit resolver; general financial conflicts do not have an equivalent resolver in the inspected UI path.
- No duplicate financial effect was observed in the client retry design; server receipt/idempotency and wrapper identity caveats from F14-26 remain unverified at runtime.
- F14-04 remains active; product-variant update/archive remains fail-closed before RPC dispatch.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 38. F14-32 — Outbox and local operation-intent recovery across interruption and restart

**Disposition: static source and existing-test review; documentation only. The durable retry design preserves event identity and has lease recovery for current-format processing rows. A compatibility gap remains for legacy processing rows without lease metadata, and recovery of interrupted UI intents depends on the user reopening the matching workflow and reproducing the exact command. No runtime restart, multi-tab, network-fault, or database test was executed.**

### 38.1 Durable local write and Outbox lifecycle

- The Outbox is stored in IndexedDB/Dexie, keyed by event ID and indexed by store + idempotency key. Enqueue is transactional and an identical store/key/type/payload returns the existing event; reuse of a key with a different event type or payload is rejected.
- The operation path introduced in F14-22 writes the business record, operation marker, and Outbox event in the same local Dexie transaction for the audited financial/inventory operations. This is the local durability boundary: either the transaction commits together or it rolls back together.
- Queue claim runs in a read-write Dexie transaction. It changes a due `pending` event to `processing`, assigns a fresh lease token and expiry, and preserves event ID, store, event type, idempotency key, payload, and attempt count.
- A network failure returns the same event to `pending` with bounded exponential backoff. A recognized business/permanent error moves it to retained `conflict`; it is not automatically retried. Dependency deferral also preserves identity and does not consume retry attempts.
- Successful RPC processing saves required local↔remote mappings before acknowledging/removing the Outbox event. A failed or lost acknowledgement leaves the event available for lease-based retry.

### 38.2 Current-format lease recovery

- The worker uses a 30-second lease and attempts renewal every 10 seconds while processing an event.
- A `processing` row whose `leaseExpiresAt` has passed is eligible for a new claim. The new claim receives a different lease token.
- Renew, acknowledge, and release all require the current token and an unexpired lease. A stale worker therefore cannot acknowledge or release an event reclaimed by another worker.
- If an RPC takes longer than expected, the heartbeat normally keeps the lease alive. If the browser suspends timers or the device sleeps, the lease can expire and another worker/run can reclaim the event. The original worker may still have an RPC in flight; its stale token prevents local acknowledgement, while the same event idempotency key is the server-side duplicate-effect barrier.
- `processStoreSync` pushes local events before pulling remote changes. Active pending/processing events block pull; terminal conflicts remain retained and allow unrelated feed revisions to proceed. Applying a feed revision is serialized by a Dexie transaction and checks the cursor: a second worker applying a revision already committed returns `already_applied`, while a gap fails closed.
- App recovery is triggered on workspace mount, every 30 seconds, when the browser comes online, and when the document becomes visible. No special shutdown handler is required for a current-format processing row because its lease expires and can be reclaimed on a later run.

### 38.3 P1 — Legacy processing rows without lease metadata can remain stranded

- `claimSyncEvents` selects `pending` rows by `nextAttemptAt`. For every non-pending row it requires a present `leaseExpiresAt` that is no later than the current time.
- A legacy `processing` row with no `leaseExpiresAt` (or a malformed expiry) is therefore neither claimable as pending nor reclaimable as expired processing. It remains in the queue indefinitely and contributes to `remaining`.
- The current Dexie schema is version 9. The inspected schema declarations add the Outbox table at v3 and operation intents at v9, but do not include a versioned upgrade that repairs pre-lease `processing` rows. The lease token/expiry fields are record properties rather than indexed schema fields; the inspected current schema contains no repair hook for legacy rows.
- This is a compatibility risk for devices that may have persisted `processing` events before lease metadata became mandatory. It is not evidence that any current production device actually contains such a row.
- **Required remediation:** in a separately authorized Dexie upgrade/repair, transactionally convert only `processing` rows with missing/invalid lease metadata to `pending`, clear lease fields, preserve event ID/store/type/key/payload/attempts/creation time, and make them immediately due. Do not reset valid unexpired leases or terminal conflicts. Add a migration test with legacy rows and a non-regression test for valid active leases.

### 38.4 Crash windows and duplicate-effect assessment

| Interruption point | Current recovery behavior | Assessment |
|---|---|---|
| Before local business transaction commits | Dexie rolls back business rows, operation marker and Outbox together; the persisted operation intent remains available | No partial local financial write expected from that transaction |
| After local commit, before intent marked completed | Intent may remain `executing`; retrying the exact command reuses its original key and the local operation marker can return the prior result | Safe recovery depends on preserving the exact command and local idempotency |
| Before remote RPC commits | Lease eventually expires; the same Outbox event is reclaimed and retried | No new event/key is created by the retry path |
| Remote commit succeeds but response is lost | The same key is retried; F14-26 statically traced server request/receipt idempotency for principal financial routes | Intended to replay the prior result, not create a second logical movement; still requires isolated PostgreSQL proof |
| Remote success returns, but local mapping save or acknowledgement fails | The Outbox remains/reappears eligible after lease expiry; retry uses the same key and can complete mapping/ack work | Server idempotency is essential; mapping writes are not atomic with the remote commit |
| After Outbox acknowledgement | The local operation and operation marker already exist; the completed operation intent remains until the user acknowledges the local result | Cloud delivery is complete independently of UI intent retirement |

- No client-side retry path inspected here generates a fresh idempotency key for the same retained Outbox row. The event's ID/key/payload survive lease reclaim and transient retry.
- The server exactly-once claim is deliberately not made: the client design is at-least-once delivery with durable idempotency. F14-26's wrapper identity and partial `productVariant.created` caveats remain in force.
- The worker may still have an RPC in flight after its lease expires. Lease tokens protect local queue ownership, not cancellation of an already-sent network request. Two workers can therefore reach the server with the same key; durable server receipts must serialize/replay that key correctly.

### 38.5 Local operation-intent recovery and limitations

- `executeWithOperationIntent` persists the command snapshot and idempotency key before calling the domain operation. A caught rejection marks the intent `needs_review`; an abrupt tab/browser/device interruption can leave it `executing`; a successful local return marks it `completed`.
- An `executing` intent cannot be discarded. A matching command submitted again finds the same store/type/fingerprint intent and reuses its key. A `completed` intent cannot be run again until the UI acknowledges the prior result.
- Discard is limited to `needs_review` and atomically checks both the operation marker and Outbox for the same store/key. Either marker blocks deletion. Completed-intent acknowledgement likewise requires a matching local operation marker of the expected type.
- The shared pending-intents panel labels an `executing` intent as uncertain and disables discard; it does not itself provide a generic “resume from saved payload” action. Recovery therefore depends on the workflow-specific recovery/re-entry paths already added in F14-21. If a user cannot reconstruct the same command fingerprint in the relevant screen, the intent can remain unresolved even though its payload is durably stored.
- The intent table's compound store/type/fingerprint index is not unique. Its lookup-and-create occurs inside a read-write Dexie transaction, which serializes ordinary IndexedDB writers, but `executeWithOperationIntent` is not itself an exclusive execution lease: two simultaneous submissions of the same fingerprint can both proceed to invoke the domain callback with the same idempotency key. Local domain idempotency must prevent duplicate local effects; this concurrency case still needs an explicit test.
- The fingerprint is based on stable serialization of the command payload. Any future payload containing values outside the expected JSON-like command shape (for example, non-plain objects or unsupported values) needs a defined canonicalization contract before relying on fingerprint equality.

### 38.6 P2 — Lease and retry scheduling depend on the device wall clock

- Lease expiry, `nextAttemptAt`, and heartbeat renewal use client-generated wall-clock timestamps. A large clock jump forward can make a live lease appear expired and cause concurrent replay; a clock jump backward can delay recovery of an abandoned lease or retry.
- The lease token plus server idempotency is designed to contain the duplicate-effect risk, but local scheduling may be delayed or cause unnecessary concurrent requests.
- Future hardening should use a consistent server-issued lease time where practical, or at minimum validate clock anomalies and retain the same idempotency protections. Do not shorten/clear a valid lease merely because the app restarts.

### 38.7 Required follow-up and tests (deferred)

1. Add a Dexie upgrade/repair for legacy `processing` rows missing lease metadata, preserving every business identity and payload field.
2. Add tests for legacy row recovery; valid unexpired lease preservation; browser/database close and reopen during processing; expired lease reclaim with a new token; stale worker completing after reclaim; remote commit + lost response; mapping failure after remote commit; and final acknowledgement failure.
3. Add tests for abrupt interruption leaving an `executing` intent, exact-command re-entry after restart, mismatched command payload remaining a separate intent, simultaneous same-fingerprint submissions, and safe discard after proving no operation marker/Outbox event exists.
4. Add multi-tab tests proving only one current local lease owner can acknowledge/release, while duplicate in-flight RPCs use the same server idempotency key.
5. Add clock-jump tests for forward/backward device time and verify that no event is silently lost or acknowledged by a stale worker.
6. Add a visible recovery route for unresolved `executing` intents that can resume from the saved command snapshot only through the existing domain API and original key; never execute arbitrary stored payloads without schema validation.
7. Keep financial and inventory movements append-only, preserve operation marker + Outbox atomicity, and keep F14-04 variant update/archive blocked before RPC dispatch.

### 38.8 F14-32 disposition and guardrails

- Completed as a static review of `syncOutbox.ts`, `syncWorker.ts`, `operationIntents.ts`, `db.ts`, `ShopWorkspace.tsx`, the relevant apply/feed paths, and existing Outbox/operation-intent tests.
- Existing tests were inspected but not run. No restart simulation, multi-tab experiment, network fault injection, tests, lint, typecheck, build, SQL execution, database session, live RPC, or device trial was performed.
- No application source, `src/domain/`, SQL/migration, production Supabase, store/account data, `master`, or Vercel changes.
- F14-04 remains active; product-variant update/archive remains fail-closed before RPC dispatch.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 39. F14-33 — Cross-device dependency ordering, parent/child delivery, and reference integrity

**Disposition: documentation-only static audit. The Change Feed applies complete server revisions atomically and pre-resolves identities before normalizing rows, so parent/child row order within one revision is not inherently significant. Outbox push uses explicit dependency deferral for major event families. A residual reference-integrity weakness remains: several feed normalizers fall back to a raw remote ID when a local mapping is absent instead of validating that the referenced local row exists. No source, SQL, or database changes were made.**

### 39.1 Outbox push dependency gate

- `processSyncQueue` claims events, then calls `getMissingSyncDependencies` before dispatching an RPC. An event with missing mappings is deferred rather than sent with unresolved local references.
- Deferral retains event ID, event type, idempotency key, payload, and attempt identity; the dependency marker is cleared/rechecked during later claim so a parent mapping created afterward can unblock the child.
- Dependency coverage statically includes:
  - sale and purchase: products, product variants, optional customer/supplier, and cash account when a cash movement is present;
  - product variant creation: parent product;
  - payment: party and every allocated debt;
  - sale/purchase return: original invoice, product/variant, original invoice line, relevant debts, and cash account when applicable;
  - cancellation: original invoice and cash account when a reversal movement is present;
  - damage/stock count: product;
  - opening debt: customer or supplier party;
  - expense/withdrawal: cash account when a movement is present.
- Payment worker validation independently resolves the party and every debt mapping before calling its RPC. Sale/purchase mapping independently resolves product and optional variant mappings while constructing line arguments. Return workers independently resolve original invoice-line mappings.
- This is a mapping-existence gate, not a full graph validator: it does not prove that every mapped remote row still exists or that every referenced business relationship is semantically valid. Server RPC validation remains necessary.

### 39.2 Change Feed revision atomicity and ordering

- `downloadStoreChanges` validates store identity, strictly increasing revision and sequence numbers, transaction completeness, row IDs, supported entity types, page cursor continuity, and that the page cursor does not advance without returned transactions.
- `applyStoreChangeTransaction` applies a complete revision inside one Dexie read-write transaction covering business tables, identity mappings, cursor, and Outbox. A thrown normalization/reference error rolls back the rows, mappings, and cursor together.
- Before applying any row, the first pass resolves local IDs for all changes in the revision and stages the corresponding remote→local mappings in memory. The second pass normalizes and applies entities. Invoice/return line patches are accumulated and applied after the parent records, so a line event appearing before its parent in the same revision can still be attached once the parent row has been applied.
- Parent/child rows split across revisions are expected to work when the parent mapping and parent row were committed by an earlier revision. If a required parent row is missing when a line patch is finalized, the transaction throws and the cursor does not advance.
- A revision containing an unsupported financial/reference DELETE is rejected as a whole; the cursor remains at the preceding revision. This preserves history but retains the F14-30 operational stall risk.
- Active local Outbox writes block pull. Terminal conflicts are pinned while unrelated feed changes may proceed, subject to the F14-31 conflict snapshot/resolution gaps.

### 39.3 Reference normalization and remaining integrity gap

- Product variants explicitly require a resolved parent product reference; missing parent resolution throws.
- Debt/payment party references, invoice customer/supplier references, payment-allocation payment/debt references, stock movement product/variant references, and invoice/return references are normalized through the in-memory mapping set.
- However, the shared `localReference` helper returns the raw remote ID when no mapping exists. This fallback is used by multiple normalizers, including cash-movement references, stock-movement references, payment-allocation references, debt invoice references, and several optional parent/party references.
- In the normal complete-feed case, first-pass mapping resolution or a mapping from a prior revision supplies the local ID. If an expected mapping is absent because of incomplete historical feed coverage, an inconsistent legacy mapping, or an unexpected missing parent event, some rows can be written with a remote UUID as their local foreign reference rather than failing closed.
- For line records, raw remote-ID fallback may eventually coincide with the local ID chosen for a newly received parent, but it is not proof that the referenced local entity already exists. For payment allocations and movements, a dangling reference can make local navigation, reconciliation, or reports inconsistent until the referenced row arrives or is repaired.
- This audit found no direct evidence that such fallback creates a second server-side financial movement: it is a pull-side local reference normalization concern, not an RPC replay path. The risk is incomplete or temporarily dangling local relationships, not a proven duplicate posting.

### 39.4 Event-specific dependency coverage observations

- Product/variant references in sale and purchase lines are checked before RPC dispatch. Variant parent dependency is separately checked for variant creation.
- Return events require the original invoice and original invoice-line mapping; this is important because return RPCs operate against original line identities, not merely product IDs.
- Payment events require every debt mapping and preserve allocation ordering; missing debt mappings block the event before RPC.
- Inventory damage and stock-count dependency extraction explicitly requires the product. When a variant is present, the worker passes the local variant identity to the variant-specific RPC route; the inspected dependency extractor does not add a separate `productVariant` mapping dependency for these two event types. This is a contract point to verify against the deployed RPC's local-ID mapping behavior before changing it; this static audit does not label it a confirmed failure.
- The dependency extractor validates required arrays/IDs for supported event types and rejects malformed payloads rather than silently skipping a declared dependency. The default branch returns no dependencies for event types whose ordering is not explicitly modeled; each newly introduced event type must therefore add an explicit dependency case when it references another entity.

### 39.5 Findings and required follow-up

1. **P1 — Reference fallback is not fail-closed.** For relationship-critical references, replace raw-remote-ID fallback with a required mapping/row check where the relationship contract requires an already materialized parent. Preserve intentional optional references explicitly rather than relying on a generic fallback.
2. **P1 — No general post-apply referential-integrity pass.** Add a transaction-level validation manifest for critical local relationships after normalization and before cursor commit: invoice lines→products/variants, return lines→original invoice lines, allocations→payment/debt, debt/payment→party, cash/stock movements→reference entities, and variant→parent product. Any missing required parent must roll back the whole revision and cursor.
3. **P2 — Dependency graph is hand-maintained.** Add an event-type coverage manifest/test that enumerates each Outbox event, every referenced entity type, whether the dependency is mandatory/optional, and the server route consuming it. Unknown new event types with references must not silently default to an empty dependency list.
4. **P2 — Inventory variant dependency contract needs confirmation.** Verify whether the variant-specific damage/count RPCs intentionally resolve the supplied local variant ID through server mappings. If they require an existing client remote mapping instead, add productVariant to those dependency cases.
5. Add tests for parent and child rows in both orders within one revision; child in a later revision; missing parent mapping; missing parent row; payment allocation before/after payment and debt; movement before/after its referenced invoice/expense/return; variant before/after product; and rollback proving both rows and cursor remain unchanged.
6. Add a cross-device handoff test covering sale/purchase, lines, debts, payments/allocations, returns/return lines, stock movements, cash movements, variants, and suspended carts. Assert relationship identity and cardinality, not merely that the cursor advanced.
7. Preserve transaction atomicity, dependency deferral, stable Outbox idempotency keys, append-only financial/stock history, and the F14-04 product-variant update/archive pre-RPC guard.

### 39.6 F14-33 disposition and guardrails

- Completed as a static source and existing-test review of `syncDependencies.ts`, `syncWorker.ts`, `storeChanges.ts`, `applyStoreChanges.ts`, `syncEntityMap.ts`, and dependency tests.
- Existing tests were inspected but not executed. No tests, lint, typecheck, build, database session, SQL execution, live RPC, or multi-device trial was performed.
- No application source, `src/domain/`, SQL/migration, production Supabase, store/account data, `master`, or Vercel changes.
- F14-04 remains active; product-variant update/archive remains fail-closed before RPC dispatch.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 40. F14-34 — Backup/restore completeness and safe sync handoff across devices

**Disposition: documentation-only static audit of the current branch's local JSON backup and server snapshot restore paths. They are distinct mechanisms and neither is a complete substitute for the other. Two P1 gaps were identified in the local JSON backup path: it omits sync-critical and newer business tables, and import leaves those omitted tables untouched. The server snapshot path is designed for a clean new device and restores a base revision plus identity mappings, but the effective server snapshot migration's productVariant omission already documented in F14-28/F14-29 remains a P1 blocker. No source, SQL, or database changes were made.**

### 40.1 Distinguish the two restore mechanisms

- The local JSON backup is implemented in `src/domain/backup.ts`, schema version 2. It exports/imports a fixed allowlist of 21 Dexie tables.
- The cloud snapshot path is implemented by `downloadStoreSnapshot` and `hydrateEmptyStoreFromSnapshot`. It downloads a server-materialized snapshot at a base revision, validates the complete page sequence, then hydrates an empty local store and writes the sync cursor and new-device identity mappings.
- These mechanisms have different purposes. The JSON backup is a local data copy; it does not encode a cloud snapshot revision or the Outbox/mapping state needed to continue a device's pending sync history. The cloud snapshot is the supported new-device synchronization baseline, not a byte-for-byte copy of another device's local Dexie state.

### 40.2 P1 — Local JSON backup omits sync-critical and current business tables

The schema-v2 `tableNames` allowlist includes stores, products, customers, suppliers, sales, purchases, debts, payments, allocations, cash accounts/movements, expenses, operations, returns, damages, audits, suspended carts, stock movements/counts, and day closes.

The current Dexie database also contains tables that are not in that allowlist:
- `productVariants`;
- `employees`, `employeePayTerms`, `employeeWorkEntries`, and `employeeLedgerEntries`;
- `syncOutbox`, `syncEntityMappings`, and `syncCursors`;
- `operationIntents`.

Consequences:
- Product variants and employee data are not present in a schema-v2 JSON export. A restore cannot faithfully reconstruct those records from that file.
- Pending Outbox events and their idempotency keys/payloads are not exported. A sale, payment, return, or stock operation that exists locally but has not reached the server can be present in the exported business tables while its pending delivery event is absent. Restoring that file elsewhere does not recreate the missing upload event; the local financial record can therefore fail to reach the server through normal sync.
- Entity mappings and sync cursors are omitted, so the JSON backup cannot safely resume the original device's remote-ID mapping and feed position. Treat it as offline data recovery only, not as a supported device handoff while sync is active.
- Operation-intent recovery state is omitted. An `executing` or `needs_review` intent and its durable command/key cannot be recovered from this export.

This is a concrete completeness gap in the current schema-v2 implementation, not a claim that every backup currently contains pending events or newer table rows.

### 40.3 P1 — JSON import leaves omitted tables from the previous device state

- `importBackup` clears and bulk-writes only the same 21 allowlisted tables, inside one Dexie transaction.
- It does not clear, replace, or reconcile `productVariants`, employee tables, Outbox, mappings, cursors, or operation intents.
- Therefore, importing a backup over a device that already has rows in those omitted tables can leave stale records from the previous local dataset alongside the restored data. In particular, stale variants can remain attached to product IDs that are absent or different in the imported backup; stale Outbox/mappings/cursors can refer to the pre-restore state.
- The current validator checks ownership and references among the included tables, but cannot validate omitted tables because they are not part of the payload. The UI's warning about replacing local shops does not itself make the database replacement complete.
- The import transaction does protect the listed tables against partial clear/write failure. That atomicity does not cover the omitted tables because they are outside both the transaction scope and the import allowlist.

### 40.4 Cloud snapshot hydration strengths and constraints

- Snapshot download validates requested store identity, snapshot ID, stable row count/base revision across pages, contiguous ordinals, page size, completion flag, total row count, and calls `finish_store_snapshot` only after all rows are received.
- Hydration validates supported entity types, row ID/body agreement, store ownership, duplicate store definition, required product/variant/party/invoice/debt/payment/return references, and YER currency.
- Hydration refuses an existing populated store and refuses a store with pending Outbox events. It writes business tables, generated identity mappings, and the snapshot base cursor in one Dexie transaction.
- A new device intentionally creates local identity mappings with local ID equal to server ID; it does not copy the old device's local UUID namespace. This is the correct separation between devices and is not itself a lost-identity defect.
- Pending local Outbox is not silently overwritten by hydration. A non-empty destination must be reconciled explicitly rather than treated as a blank restore target.
- **Known P1 blocker carried forward from F14-28/F14-29:** the later effective `begin_store_snapshot` migration omits `productVariant` rows even though an earlier migration added them. A store using variants therefore cannot yet be certified as snapshot-complete. Referenced variants can make hydration fail closed; unreferenced variants can be silently absent from the restored catalog.

### 40.5 Financial replay and duplicate-effect assessment

- The JSON backup includes business rows but omits the Outbox and operation-intent records. It therefore does not replay pending financial events, but it can strand local-only operations that had not yet synchronized. It must not be advertised as a seamless multi-device handoff.
- Cloud snapshot hydration starts from server-committed state and a base revision; it does not import another device's Outbox. The new device then receives subsequent server changes from that cursor. This avoids blindly replaying the old device's pending event queue.
- The server snapshot itself contains current business rows, not instructions to post each sale/payment/return again. Hydration writes those rows as local state and creates identity mappings; it does not call the financial RPCs for each imported row. No duplicate financial movement is implied by the snapshot hydration path.
- A device with unsynchronized local events must first resolve/push those events or preserve them through a separately designed handoff protocol. Starting a new device from the server snapshot before those events commit means the new device will not see them in its baseline.
- No evidence was found in the inspected restore code of a second financial posting being generated merely by importing a JSON backup or hydrating a server snapshot. The material risks are missing pending delivery state, stale omitted local tables, and incomplete variant catalog restoration. Server idempotency caveats from F14-26 remain applicable if any event is retried.

### 40.6 Required follow-up and acceptance gates

1. Design a new versioned backup schema that explicitly includes every user/business table, including variants and employee records, and has a documented policy for Outbox, mappings, cursors, and operation intents. Do not simply serialize live leases and resume them on another device.
2. Define two clearly separated backup modes: (a) full offline disaster-recovery archive with explicit treatment of pending operations and identity metadata; (b) cloud-based new-device restore from a server snapshot plus Change Feed. Never claim a JSON file is a safe sync handoff unless its pending operations and idempotency lifecycle are handled.
3. Make import replacement complete and explicit: every persistent table must be either included and validated, intentionally reset under a documented rule, or preserved by a deliberate migration rule. No omitted table should silently retain data from the prior local dataset.
4. Add an export manifest with schema version, per-table row counts, store IDs, and integrity checksum; reject missing/extra tables and count/checksum mismatches before any write. Keep validation before destructive operations and retain one atomic import transaction.
5. Repair the effective server snapshot definition in a forward migration to include productVariant while preserving snapshot request-key tombstones and ordering; add a machine-checkable per-entity coverage manifest so future function replacements cannot silently drop an entity family.
6. Add tests for pending Outbox during export, executing/needs_review operation intents, restore onto a device containing stale variants/employees/Outbox/mappings/cursors, multiple stores, checksum corruption, unknown schema version, and rollback on malformed rows.
7. Add cross-device tests with pending and committed sale/payment/return/stock operations: prove the new device sees every server-committed operation once, the old device's pending event is not silently discarded, and no financial RPC is called by snapshot hydration.
8. Preserve the existing safe behaviors: no import over non-empty cloud-hydration destination, no replacement while pending Outbox exists, store scoping, strict reference validation, atomic local hydration, stable server idempotency, append-only ledger history, and F14-04.

### 40.7 F14-34 disposition and guardrails

- Completed as a static source/test/documentation review of `src/domain/backup.ts`, backup tests, `storeSnapshot.ts`, `storeHydration.ts`, hydration tests, and the current Dexie schema.
- Existing tests were inspected but not executed. No backup/restore simulation, device handoff, database session, SQL execution, live RPC, tests, lint, typecheck, or build was performed.
- No application source, `src/domain/`, SQL/migration, production Supabase, store/account data, `master`, or Vercel changes.
- F14-04 remains active; product-variant update/archive remains fail-closed before RPC dispatch.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 41. F14-35 — Dexie schema-version compatibility, stale clients, and durable sync-state migration

**Disposition: documentation-only static audit of the current branch's IndexedDB schema history, backup version contract, Outbox lease recovery, operation-intent persistence, and cloud snapshot hydration. The current Dexie schema is version 9. Its version declarations add stores/indexes but contain no explicit upgrade callbacks or data-repair transformations. A P1 legacy-Outbox recovery gap remains: a `processing` event without a valid `leaseExpiresAt` cannot be reclaimed by the current claim predicate, and no version-10 upgrade repairs it. Backup schema version 2 is a separate version namespace from Dexie version 9 and has no conversion path. No source, domain, SQL, or database changes were made.**

### 41.1 Dexie schema history observed in `src/data/db.ts`

The current database name is `daftar-al-mahall-v2`; the Dexie schema version is **9**. The version declarations inspected on this branch are:

| Dexie version | Schema change declared |
|---|---|
| 2 | Core shop and ledger tables: stores, products, customers, suppliers, sales, purchases, debts, payments/allocations, cash accounts/movements, expenses, operations, returns, damages, audits, suspended carts, stock movements/counts, and day closes. |
| 3 | Adds `syncOutbox` and its store/status/retry/idempotency indexes. |
| 4 | Adds `syncEntityMappings` with compound uniqueness for store + entity type + local/remote identity. |
| 5 | Revises mapping indexes: simple local/remote indexes are non-unique while compound store/entity/local and store/entity/remote uniqueness remains. |
| 6 | Adds `syncCursors`. |
| 7 | Adds `productVariants`. |
| 8 | Adds `employees`, `employeePayTerms`, `employeeWorkEntries`, and `employeeLedgerEntries`. |
| 9 | Adds `operationIntents` and its store/type/fingerprint lookup index. |

The schema declarations are incremental: versions 3–9 declare the tables/indexes introduced or changed at that version, while unchanged tables remain part of the resulting database schema. The inspected constructor has no `.upgrade(...)` callbacks, no explicit row transformations, no migration marker table, and no post-upgrade integrity/reconciliation pass. The schema history therefore proves structural store/index additions, not that historical records were normalized or repaired when a client upgraded.

The database name suffix `-v2` is not the active Dexie schema version. Do not rename the database merely to make the suffix match version 9: a new database name would create a separate IndexedDB database rather than upgrade the existing user's database.

### 41.2 P1 — Structural upgrades do not repair legacy Outbox lease state

- `syncOutbox` first appears in Dexie version 3. The current TypeScript record shape includes optional `leaseExpiresAt` and `leaseToken`, but the inspected schema history has no versioned data migration that populates or repairs those fields on older rows.
- Current `claimSyncEvents` treats a `pending` row as claimable when `nextAttemptAt` is due. For every non-pending row, it requires a truthy `leaseExpiresAt` whose value is at or before the current time.
- Consequently, a legacy row with `status: processing` and a missing/invalid lease expiry is neither a pending row nor an expired lease candidate. It remains unclaimable and can strand the original operation indefinitely.
- This matches the recovery gap recorded in F14-32. F14-35 confirms that Dexie version 9 has no upgrade callback that repairs it.

**Required forward-only remediation proposal (not implemented):**
1. Add a separately reviewed Dexie version 10 upgrade callback that examines only malformed legacy `processing` rows whose lease metadata is absent or invalid.
2. Convert only those malformed rows to `pending`; clear lease token/expiry and stale dependency deferral metadata as explicitly justified by the queue contract.
3. Preserve the row ID, store ID, event type, idempotency key, payload, attempts, creation timestamp, and last known error. Do not mint a new key or reconstruct the business payload.
4. Leave valid unexpired leases, valid expired leases, terminal `conflict` rows, and ordinary `pending` rows unchanged.
5. Make the upgrade atomic and idempotent under IndexedDB upgrade semantics. Add fixtures for malformed, valid-live, valid-expired, conflict, and pending rows before shipping it.

A malformed processing row must not be “fixed” by deleting it, resetting attempts, or creating a replacement event. Server-side idempotency remains required because a previous worker may have committed remotely before the local lease became malformed or lost.

### 41.3 P1 — Old application bundles are not a supported downgrade path

- IndexedDB databases are versioned independently of the JavaScript bundle. Once a newer bundle upgrades this database to Dexie version 9, an older bundle declaring a lower Dexie version cannot simply open the database as though it were still at its former schema version; IndexedDB rejects a lower-version open with a version error.
- An old tab/worker that still holds the database open can also delay a newer version upgrade until that connection closes. The inspected `ShopDatabase` constructor does not register explicit application-level `versionchange` or `blocked` handlers.
- No downgrade migration, dual-version database adapter, or stale-client compatibility handshake was found in the inspected Dexie code.

This is a compatibility constraint, not a recommendation to let old clients write into newer schemas. A stale client must be prompted to reload/upgrade and must not continue mutating a database it cannot safely interpret. Before release, define a user-facing blocked-upgrade/reload path and verify service-worker/tab behavior. Do not attempt to downgrade the IndexedDB version or create a second database as an automatic fallback, because either can strand or split local records.

### 41.4 P1 — Backup schema version is independent and incomplete

- `src/domain/backup.ts` declares `SCHEMA_VERSION = 2`; this is not Dexie version 2 or 9.
- The schema-v2 export/import allowlist contains 21 tables. It does not include product variants, employee tables, Outbox, identity mappings, sync cursors, or operation intents, as detailed in F14-34.
- `validateBackup` accepts only an exact schema version of 2. There is no schema-v1-to-v2 converter, no migration registry, and no explicit forward compatibility path for a future backup version.
- Validation requires each currently allowlisted table to be an array, but does not reject additional unknown table keys. The importer reads and replaces only the fixed allowlist. Therefore, extra table data in a file that still claims schema version 2 is not imported; a future file correctly marked with a new schema version is rejected rather than migrated.
- Import clears and bulk-writes only the 21 allowlisted tables in one Dexie transaction. Tables outside that list remain untouched on the destination device. F14-34 already records the resulting stale-table and pending-operation hazards.

**Required backup compatibility contract (not implemented):**
1. Keep backup schema versioning independent from Dexie schema versioning and document both explicitly in the export manifest.
2. Introduce explicit, deterministic converters for every supported older backup version; reject unsupported newer versions before any destructive operation.
3. Require an exact table manifest (required tables, allowed optional tables, row counts, store IDs, and checksum). Unknown/missing tables must not be silently ignored.
4. Define every persistent Dexie table as included, deliberately reset, or deliberately preserved by a documented restore mode. No table may be accidentally left from the previous device state.
5. Keep offline disaster-recovery backup separate from cloud snapshot-based new-device restore. Do not export a live lease and resume it on a second device; preserve pending commands only under an explicit ownership/replay protocol.

### 41.5 Cloud snapshot compatibility is entity-contract based, not version-negotiated

- `StoreSnapshot` carries snapshot identity, store identity, base revision, row count, and rows; the inspected TypeScript contract has no explicit client schema/protocol version field.
- Hydration maintains a fixed `supportedEntityTypes` set and rejects an unknown entity type. This is appropriately fail-closed, but means an older client may reject a snapshot containing an entity family it does not understand.
- The current hydration path understands product variants and employee-independent ledger entities; however, the effective server snapshot omission of `productVariant` in migration `202612100002_phase10_snapshot_request_idempotency.sql` remains the P1 server-side completeness blocker documented in F14-28, F14-29, and F14-34. This audit does not change or reclassify that finding.
- No explicit minimum-client-version negotiation, snapshot entity-manifest handshake, or compatibility matrix was found in the inspected snapshot/hydration interfaces. The row/page integrity checks prove snapshot consistency, not semantic compatibility with every deployed client version.

**Required compatibility contract (not implemented):**
1. Add a versioned snapshot protocol or an explicit capability/required-entity manifest, without weakening row-count, ordinal, store, snapshot, and base-revision validation.
2. An older client must detect that it cannot safely hydrate a required entity set and stop before writing any rows or cursor; it must request an app upgrade rather than silently dropping the entity.
3. A newer client must define behavior for older snapshots missing optional versus required entity families. Required business entities must fail closed.
4. Keep the forward migration restoring `productVariant` coverage separate and preserve the durable snapshot request-key tombstone behavior from migration `202612100002`.

### 41.6 Operation intents and pending sync state across app versions

- `operationIntents` is introduced structurally in Dexie version 9. The inspected version declaration adds the table and indexes but does not migrate existing operations into intents or reconstruct missing intent records.
- Intent lifecycle fields (`executing`, `needs_review`, `completed`) are application data, not Dexie schema versions. A schema upgrade must preserve them and their original command/idempotency identity.
- The schema-v2 JSON backup omits the entire intent table and the Outbox. A backup restore therefore cannot resume an interrupted command or prove whether a local financial operation still needs remote delivery.
- The current Outbox lease protocol is based on device-local wall-clock timestamps and lease tokens. This audit does not establish safe transfer of an active lease between devices; the existing design should continue to treat a new device as a new sync identity and use the server snapshot/base cursor rather than copying another device's active worker lease.
- No generic client-version gate was found in the inspected Outbox event contract. New event types and entity payload shapes therefore require explicit compatibility review before an older client is allowed to consume or produce them.

### 41.7 Required compatibility and migration test matrix

Tests below are **proposed only and were not authored or executed in F14-35**:

1. Build IndexedDB fixtures at each historical schema version 2 through 8, populate representative rows, open with version 9, and assert all prior rows, indexes, and store ownership survive the structural upgrade.
2. Add a version-10 migration fixture for malformed processing rows and prove only those rows are repaired while keys, payloads, attempts, IDs, and timestamps remain unchanged.
3. Prove valid live leases, valid expired leases, pending rows, and terminal conflicts retain their intended states through upgrade.
4. Open a version-9 database from an older bundle/schema declaration and assert a controlled upgrade-required/reload experience rather than an unhandled blank screen or accidental second database.
5. Simulate an old tab holding the database open while a newer version requests an upgrade; verify blocked-upgrade messaging and recovery after the old connection closes.
6. Test backup schema versions 1, 2, unknown older, and unknown newer; missing/extra table names; wrong row counts/checksum; and rollback before any destructive import.
7. Restore a schema-v2 backup onto a device containing stale variants, employees, Outbox, mappings, cursors, and operation intents; assert the selected restore mode either replaces or deliberately preserves each table, never silently mixes old and new state.
8. Test cloud snapshot hydration against missing required entity families, unknown entity types, old/new protocol manifests, and the effective productVariant omission after its separately approved forward migration.
9. Test pending `executing`, `needs_review`, and `completed` operation intents across browser restart and app upgrade; ensure no new idempotency key is generated during recovery.
10. Run old-client/new-server and new-client/old-server compatibility tests for every Outbox event type and snapshot entity family before a phased rollout.

### 41.8 F14-35 disposition and guardrails

- Completed as a static inspection of `src/data/db.ts`, `src/data/syncOutbox.ts`, Outbox tests, `src/data/operationIntents.ts` and tests, `src/domain/backup.ts` and tests, `src/data/storeSnapshot.ts`, `src/data/storeHydration.ts`, package dependency declarations, and the existing F14-32/F14-34 findings.
- The current Dexie schema is version 9; the installed dependency declaration is `dexie ^4.4.7`. No Dexie upgrade callback or data migration was present in the inspected schema constructor.
- Existing tests and fixtures were inspected but not executed. No test, lint, typecheck, build, backup/restore simulation, IndexedDB multi-version simulation, database session, SQL execution, live RPC, or multi-device trial was performed.
- No application source, `src/domain/`, SQL/migration, production Supabase, store/account data, `master`, or Vercel changes.
- The F14-04 product-variant update/archive fail-closed guard remains active and unchanged.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 42. F14-36 — Consolidated defect severity, remediation order, and dependency gates

**Disposition: documentation-only consolidation of findings F14-02 through F14-35. This section ranks the known risks by data-integrity and recovery impact, separates safe existing guards from defects, and defines a dependency-ordered remediation sequence. It does not authorize implementation, SQL changes, production operations, merge, or deployment. No source, domain, migration, or database changes were made. Phase 14 remains NOT VERIFIED / HOLD.**

### 42.1 Decision rules for prioritization

Priorities below describe risk to correctness and recoverability, not estimated coding effort:

- **P1 — release blocker:** can lose or strand committed/local business state, break cross-device completeness, create ambiguous financial replay, or permanently prevent a device from advancing its feed.
- **P2 — important correctness/operational gap:** does not currently demonstrate duplicate financial posting or direct ledger corruption, but weakens auditability, recoverability, or predictable operation.
- **Guard / intentionally unavailable:** a safe fail-closed behavior that must remain until its prerequisite proof exists. Do not treat removal of the guard as a shortcut or as a P1 remediation.

Static source evidence is not live PostgreSQL concurrency proof. Findings that depend on actual trigger ordering, transaction races, server receipt behavior, or IndexedDB upgrade behavior remain unverified until isolated tests are run.

### 42.2 Consolidated risk register

| Priority | Finding | Concrete risk | Required outcome |
|---|---|---|---|
| P1 | F14-28/F14-29/F14-34/F14-35 — effective cloud snapshot omits `productVariant` | A new device may receive an incomplete catalog; referenced variants can reject hydration and unreferenced variants can be absent. | Forward migration restores variant rows while preserving snapshot request tombstones; entity coverage manifest and hydration proof. |
| P1 | F14-33 — Change Feed `localReference` raw-remote-ID fallback and no general post-apply integrity pass | A missing mapping can be accepted as a local relationship; a revision may commit without a complete relationship audit. | Required references fail closed; optional references have explicit per-entity semantics; validate foreign keys before cursor commit. |
| P1 | F14-30 — unsupported hard-delete feed row stalls a revision | A single unexpected delete can reject the revision and block all later feed progress; manually skipping the cursor would risk silent loss. | Versioned tombstone/delete contract or explicit repair/replay path; never advance cursor around an unapplied revision. |
| P1 | F14-31 — conflict row skipped without durable remote-version capture | Cursor can advance while the conflicting remote version is no longer available from the ordinary feed path, preventing a complete user resolution. | Persist the remote conflict snapshot and its revision/identity before advancing the cursor; make resolution auditable. |
| P1 | F14-32/F14-35 — malformed legacy `processing` Outbox row has no reclaimable lease | An original local operation may remain stuck indefinitely after upgrade/restart. | Versioned, narrowly scoped repair of malformed lease metadata while preserving event identity and payload. |
| P1 | F14-34/F14-35 — backup schema v2 omits variants, employee data, Outbox, mappings, cursors, and intents; import leaves omitted tables untouched | Restore can strand pending financial delivery and mix restored rows with stale local state. | Explicit complete restore modes and manifest; no silent omitted-table preservation or cross-device live-lease transfer. |
| P1 | F14-26/F14-27 — server event identity and local-ID alias cardinality are not fully bound to one durable event manifest | Same key with changed local identity may create another local alias; wrapper receipt hashes omit some local identity fields. Duplicate financial effect is not established, but event-to-identity ambiguity needs proof. | Isolated tests and a defined event identity contract; preserve intentional many-device-local-IDs-to-one-remote-ID behavior. |
| P1 | F14-26 — catalog base snapshot is checked by guarded wrapper but not included in delegated receipt fingerprint | Same key and business payload with a changed base snapshot may not be rejected by the receipt hash alone. | Bind the expected base snapshot into the durable idempotency contract or prove an equivalent immutable guard in the same transaction. |
| P1 | F14-17/F14-18/F14-22/F14-26 — `productVariant.created` has only partial durable receipt/fingerprint coverage | Same-key changed-payload or changed-local-ID replay is not yet proven to reject safely. | Add server-side durable event-key/payload/result receipt and prove concurrent create, replay, mismatch, and rollback. |
| P1 (compatibility) | F14-35 — stale clients and blocked IndexedDB upgrades lack an explicit controlled user path | An older open tab can block a newer schema upgrade; an older bundle cannot safely downgrade the database. | Explicit `versionchange`/blocked handling, reload/upgrade messaging, and old-tab/new-tab compatibility proof. |
| P2 | F14-30 — cancellation audit reason/details are not replicated as an audit-log feed entity | Another device receives financial status/reversal rows but may not receive the complete audit narrative through Change Feed. | Decide whether immutable audit events must be replicated; if yes, define their feed contract. |
| P2 | F14-30 — archive semantics are not explicit per entity | An archived update may be applied as an upsert without a consistent visibility/retention rule. | Document per-entity archive semantics; do not infer hard delete from a generic flag. |
| P2 | F14-32 — workflow-specific pending intent recovery and device-clock lease timing | Recovery depends on screen-specific re-entry; clock jumps can affect retry/lease timing. | Define consistent recovery UX and test clock skew without changing idempotency identity. |
| P2 | F14-33 — dependency graph is manually maintained; some variant relationships may be missing | New event types can default to no dependencies and inventory variant operations may lack an explicit dependency. | Make event dependency coverage exhaustive and test every event/relationship pair. |
| P2 | F14-28/F14-29 — no machine-checkable entity coverage manifest or snapshot child-count contract | A future RPC replacement or omitted child row may regress coverage without a compile-time signal. | Maintain manifest and compare trigger/feed/snapshot/hydration coverage; validate child cardinality where required. |
| P2 | F14-35 — backup converters and snapshot protocol/client capability negotiation are absent | Older backup or client versions cannot be upgraded through a defined compatibility path. | Versioned deterministic converters and explicit snapshot/event capability contract. |

### 42.3 Safe guards that must not be “fixed” by weakening validation

1. **F14-04 stays active:** `productVariant.updated` and `productVariant.archived` must continue to fail closed before RPC dispatch. Do not enable either route until a separately authorized server migration provides atomic compare-and-swap against the expected base/version and durable server idempotency, with isolated PostgreSQL proof.
2. Keep the local unique mapping constraints and server's intentional many-to-one remote mapping model. Do not reintroduce a server unique constraint on `(store_id, entity_type, remote_entity_id)`; multiple devices can legitimately map distinct local UUIDs to one remote entity.
3. Keep Change Feed revision application, mappings, and cursor advancement atomic. Do not manually advance a cursor past an unsupported delete, missing reference, or failed revision.
4. Keep conflict-pinned local rows protected from overwrite. The repair is to retain the remote candidate version, not to overwrite the local row or discard the Outbox event.
5. Keep server idempotency keys stable across retries and lost responses. Never “repair” a stuck event by generating a new key or reconstructing its payload.
6. Keep financial history append-only and use cancellation/return/reversal records rather than deleting ledger history.
7. Keep cloud hydration fail-closed for non-empty destinations and pending Outbox. Do not import another device's live lease or silently merge its local identity namespace.
8. Preserve the snapshot request-key tombstone behavior from migration `202612100002_phase10_snapshot_request_idempotency.sql` when the productVariant snapshot defect is repaired.

### 42.4 Dependency-ordered remediation program

The order below is intentional. A later item depends on the earlier contract being stable; parallel implementation without those prerequisites can create incompatible migrations or strand data.

**Wave 0 — Freeze invariants and define evidence (prerequisite for every change)**

- Record the current event types, payload shapes, store scoping, receipt keys, mapping semantics, feed entity types, and snapshot entity types as a versioned contract.
- Preserve F14-04 and all current fail-closed behavior.
- Use a disposable isolated PostgreSQL project and disposable IndexedDB fixtures for later proof; no production Supabase session or production data mutation is part of this plan.
- Every implementation must be on the approved feature branch, with a narrowly scoped change and a forward-only migration where server schema/function changes are required.

**Wave 1 — Prevent local state from becoming unrecoverable**

1. Add the narrowly scoped Dexie v10 malformed-lease repair proposed in F14-35. Preserve event ID, store, event type, key, payload, attempts, timestamps, and error; change only malformed `processing` rows to a safely reclaimable state.
2. Add explicit old-tab/new-tab upgrade lifecycle handling: close/reload stale connections, surface blocked-upgrade state, and never create a second database as a fallback.
3. Define backup modes and a complete table disposition contract before changing import/export. Resolve whether pending operations are included in an offline archive or must be synchronized first; do not copy live processing leases to another device.

**Wave 2 — Restore authoritative server baseline completeness**

1. Prepare a separately reviewed forward migration that restores `productVariant` to the effective `begin_store_snapshot` materialization while preserving the durable request tombstone and row ordering.
2. Define a safe revision-aware backfill/resync for variants created before Change Feed capture began; do not fabricate old feed rows with ambiguous revisions.
3. Add a snapshot entity manifest and required/optional entity policy. Hydration must reject a missing required family before any Dexie write or cursor insertion.
4. Only after the server snapshot baseline is complete should cross-device backup/hydration acceptance be treated as meaningful.

**Wave 3 — Make incremental feed application referentially safe and recoverable**

1. Replace raw remote-ID fallback for required relationships with explicit mapping resolution and fail-closed behavior. Document every optional relationship separately.
2. Add a post-normalization referential-integrity pass inside the same Dexie transaction and before cursor commit.
3. Define versioned tombstone/delete semantics and a safe blocked-revision repair/replay procedure. Preserve the current no-skip cursor rule.
4. Persist remote conflict candidate snapshots (remote row, entity/store identity, feed revision, and source event metadata) before advancing a cursor for a pinned local conflict.
5. Complete the per-entity archive and audit-event replication contracts.

**Wave 4 — Close event identity and server idempotency ambiguity**

1. Define one durable event identity contract covering store, event key, event type, canonical business payload, and the intended device-local identity set.
2. Test wrapper-local IDs and server mapping cardinality without breaking the intentional many-to-one remote mapping model.
3. Include catalog base snapshot/version in the durable guarded idempotency decision, or prove an equivalent atomic immutable check.
4. Complete `productVariant.created` receipt/fingerprint coverage and prove same-key exact replay, changed-payload rejection, changed-local-ID behavior, concurrent first create, and rollback.
5. Keep `productVariant.updated` and `productVariant.archived` blocked until a distinct CAS + receipt migration and its proof are approved.

**Wave 5 — Complete backup and client/protocol compatibility**

1. Implement the versioned full offline backup format with exact manifest, counts, store IDs, checksum, deterministic converters, and explicit handling of every Dexie table.
2. Make import semantics atomic and explicit for all persistent tables: replace, reset, or preserve only by a named restore mode. Reject unknown/missing tables before any destructive write.
3. Keep cloud snapshot restore as a separate new-device path using server state + base revision + Change Feed; do not conflate it with offline backup replay.
4. Add snapshot protocol/client capability negotiation and Outbox event compatibility rules. Unknown required entity/event contracts must fail closed with a clear upgrade requirement.
5. Add a phased client rollout policy only after old/new client and server combinations are tested.

**Wave 6 — Final isolated proof and release gates (last, not now)**

- Run historical Dexie upgrade fixtures and malformed-lease migration tests.
- Run backup export/import matrix including stale omitted tables, pending Outbox, and operation-intent states.
- Run Change Feed tests for missing references, delete/tombstone recovery, conflict snapshot retention, revision rollback, and cursor invariance.
- Run isolated PostgreSQL two-session idempotency/concurrency tests for every receipt-backed route, catalog base snapshot, variant create, and the explicit F14-04 zero-RPC guard.
- Run cross-device tests with two independent local databases, including offline operation, restart, lost response, feed catch-up, and snapshot handoff.
- Run full application tests, database tests, lint, TypeScript, production build, and only then controlled real-device trials. Production rollout and Vercel deployment remain a separate explicitly approved step.

### 42.5 Acceptance gates and stop conditions

Do not close Phase 14 or claim multi-device financial safety until all of the following are evidenced:

- No supported local operation can be permanently stranded by malformed lease metadata or an unsupported feed row without a documented recovery path.
- Snapshot baseline and Change Feed cover the same required entity families, including product variants and their references.
- Every required relationship is mapped and validated before the feed cursor advances.
- Conflicting remote candidates are retained for user review; local pending commands and idempotency identity remain intact.
- Backup/import cannot silently strand pending commands or mix stale excluded tables with restored business rows.
- Server receipts reject same-key changed payloads and concurrent duplicate requests across all supported event routes; mapping identity cardinality is explicitly tested.
- Catalog base-version mismatch is rejected under the same durable idempotency contract.
- Variant creation is fully receipt-backed; variant update/archive remain fail-closed until CAS + idempotency are proven.
- Old/new client upgrade and protocol compatibility has an explicit tested policy.
- All isolated DB, app, and two-device evidence is recorded; no static audit is substituted for runtime proof.

**Stop conditions:** any unexpected ledger/reference DELETE, missing required mapping, unknown required entity/event type, changed-payload same-key replay, ambiguous operation receipt, snapshot row-count/entity-manifest mismatch, or failed migration must halt the affected revision/operation without cursor skipping, event deletion, key regeneration, or destructive fallback.

### 42.6 F14-36 disposition and guardrails

- Completed as a documentation-only consolidation of the recorded findings from F14-02 through F14-35; it ranks remediation dependencies and preserves the distinction between observed static defects, unproven runtime risks, and intentional fail-closed guards.
- No tests, lint, typecheck, build, SQL execution, database session, live RPC, IndexedDB simulation, backup/restore simulation, or real-device trial was run.
- No application source, `src/domain/`, SQL/migration, production Supabase, store/account data, `master`, or Vercel changes.
- F14-04 remains active and unchanged.
- Phase 14 remains **NOT VERIFIED / HOLD**.


## 43. F14-37 — Dexie v10 recovery for malformed legacy Outbox leases

**Disposition: implemented on the Phase 14 feature branch. This is a local IndexedDB schema upgrade only; it does not change server RPCs, SQL, production data, domain accounting rules, or the F14-04 guard. The focused upgrade test was authored but not executed. Phase 14 remains NOT VERIFIED / HOLD.**

### 43.1 Confirmed stuck-row condition

- `claimSyncEvents()` reclaims a `processing` row only when `leaseExpiresAt` is present and compares as expired (`leaseExpiresAt <= nowIso`).
- A legacy or interrupted `processing` row with a missing, empty, non-date, or non-canonical expiry string never satisfies that predicate and can remain stuck indefinitely.
- A valid future expiry is a live lease and must not be reset. A valid expired expiry remains eligible for the existing normal reclaim path; the migration does not need to rewrite it.
- A missing/invalid token with a still-valid expiry is not reset early: the existing expiry remains the conservative boundary before another worker can claim the event.

### 43.2 Dexie v10 migration behavior

- Added `version(10).stores({}).upgrade(...)`; the schema adds no table or index.
- The upgrade scans `syncOutbox` and changes only records where `status === 'processing'` and `leaseExpiresAt` is not a canonical ISO timestamp accepted by `Date#toISOString()`.
- For those malformed rows only:
  - change `status` to `pending`;
  - remove `leaseExpiresAt` and `leaseToken`;
  - preserve `id`, `storeId`, `eventType`, `idempotencyKey`, `payload`, `attempts`, `nextAttemptAt`, `createdAt`, `updatedAt`, `lastError`, `dependencyDeferredAt`, and any other record fields.
- No new event ID or idempotency key is generated; no payload is reconstructed, event deleted, or retry attempt consumed.
- Valid live leases, valid expired leases, pending rows, and conflict rows are left untouched.
- The migration is transactional as part of Dexie's version upgrade; if the upgrade fails, the database version transaction does not partially commit the row repairs.

### 43.3 Focused upgrade test authored

Added a disposable legacy-version database fixture and a test that upgrades it through `ShopDatabase` v10. It covers:
1. `processing` row with missing expiry → `pending`, lease fields cleared, identity and business payload preserved.
2. `processing` row with invalid expiry → same narrow repair.
3. `processing` row with a valid future expiry → unchanged live lease.
4. `processing` row with a valid expired expiry → unchanged for normal claim/reclaim.
5. Existing `pending` row → unchanged.

**Execution status:** test authored only; no Vitest, lint, TypeScript, build, IndexedDB runtime simulation, or device test was run, in accordance with the deferred verification plan.

### 43.4 F14-37 scope and guardrails

- Changed application files: `src/data/db.ts` and `src/data/syncOutbox.test.ts`.
- Changed documentation: this section only.
- No `src/domain/`, SQL/migrations, Supabase project, production database, store/account data, `master`, or Vercel changes.
- F14-04 product-variant update/archive fail-closed guard remains active and unchanged.
- No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 44. F14-38 — Dexie connection lifecycle during cross-tab upgrades

**Disposition: implemented on the Phase 14 feature branch. The work is limited to client-side Dexie connection lifecycle handling and owner-facing messaging. The focused lifecycle-state test was authored but not executed. Phase 14 remains NOT VERIFIED / HOLD.**

### 44.1 Connection lifecycle findings

- The shared `db` singleton is imported by workspace/data modules; normal table access may auto-open its IndexedDB connection. Multiple tabs can therefore hold connections to the same database.
- When a newer app version requests an IndexedDB upgrade, an older open connection receives `versionchange`. If it remains open, the upgrade request can remain blocked.
- The upgrade requester receives `blocked` while another connection still prevents the version change. A visible notice must explain that the user should close or refresh the other app tabs; creating a second database or clearing browser storage is not a safe fallback.

### 44.2 Implemented behavior

- Added `src/data/databaseLifecycle.ts` as a small in-memory notice channel. It retains the current notice so a component mounting after the event still receives it, and supports subscription, dismissal, and cleanup.
- Registered handlers on the shared Dexie singleton in `src/data/db.ts`:
  - `versionchange`: close this tab's old connection immediately, then publish the old/new database version to the UI.
  - `blocked`: publish a blocked-upgrade notice without deleting, replacing, or recreating the database.
  - `ready`: clear the blocked notice after the database successfully opens following the upgrade.
- Added an Arabic accessible alert banner to workspace loading, workspace error, and normal workspace states. It instructs the owner to close/refresh other tabs, explicitly warns against clearing browser storage, and offers a page reload action.
- The blocked requester waits for the existing IndexedDB upgrade to proceed when old connections close. No forced database deletion or fallback database name is introduced.

### 44.3 Focused test authored

Added `src/data/databaseLifecycle.test.ts` with three cases: blocked notice delivery to active subscribers, replay of a versionchange notice to a late subscriber, and notice clearing after database readiness. Tests are source coverage only and have not been executed.

**Execution status:** no Vitest, lint, TypeScript, build, multi-tab browser simulation, IndexedDB runtime test, or device trial was run, per the deferred verification plan.

### 44.4 Scope and guardrails

- Changed application files: `src/data/databaseLifecycle.ts`, `src/data/db.ts`, and `src/ShopWorkspace.tsx`.
- Added test: `src/data/databaseLifecycle.test.ts`.
- Changed documentation: this section only.
- No `src/domain/`, SQL/migrations, Supabase project, production database, store/account data, `master`, or Vercel changes.
- F14-04 product-variant update/archive fail-closed guard remains active and unchanged.
- No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 45. F14-39 — Explicit stale-client database-version recovery

**Disposition: implemented on the Phase 14 feature branch. This adds a narrow client-side compatibility error classifier and owner-facing recovery message; it does not downgrade or rewrite the database. The focused classifier test was authored but not executed. Phase 14 remains NOT VERIFIED / HOLD.**

### 45.1 Compatibility condition

- Once a newer bundle upgrades the shared IndexedDB database to schema v10, an older bundle that still requests its lower declared version can receive the browser `VersionError` (requested version is less than the existing version).
- This is distinct from `blocked`: `blocked` means another open connection is preventing the upgrade; `VersionError` means the requested client schema is already older than the database schema.
- An older bundle cannot be made forward-compatible by deleting or recreating the user's database. Recovery must preserve the stored database and direct the user to the current app bundle.

### 45.2 Implemented behavior

- Added `src/data/databaseCompatibility.ts` with a narrow predicate recognizing the `VersionError` name and the browser's explicit lower-requested-version message.
- Updated `ShopWorkspace.loadStore()` to show a clear Arabic recovery message for that condition: update/reopen the latest app version and do not clear browser data or storage. Unrelated network/database errors continue through the existing generic error path.
- No database version is lowered, no schema is recreated, and no local row, Outbox event, idempotency key, or operation intent is modified by this compatibility path.

### 45.3 Focused test authored

Added `src/data/databaseCompatibility.test.ts` covering the `VersionError` name, the browser lower-version message, and non-matching network/abort/null errors. The test was authored but not executed.

**Execution status:** no Vitest, lint, TypeScript, build, old-bundle browser test, IndexedDB multi-version simulation, or device trial was run. A stale bundle may only display its own older UI; the current bundle now gives the explicit recovery guidance when it receives the version error. The F14-38 blocked notice remains the recovery path when an older open tab prevents a newer upgrade.

### 45.4 Scope and guardrails

- Changed application files: `src/data/databaseCompatibility.ts` and `src/ShopWorkspace.tsx`.
- Added test: `src/data/databaseCompatibility.test.ts`.
- Changed documentation: this section only.
- No `src/domain/`, SQL/migrations, Supabase project, production database, store/account data, `master`, or Vercel changes.
- F14-04 product-variant update/archive fail-closed guard remains active and unchanged.
- No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 46. F14-40 — Full Dexie backup table-disposition and restore-mode contract

**Disposition: contract and remediation specification completed on the Phase 14 feature branch. This is documentation-only: the existing backup exporter/importer is intentionally unchanged. No restore mode is approved for production use until its implementation and isolated proof are completed. Phase 14 remains NOT VERIFIED / HOLD.**

### 46.1 Confirmed current mismatch

- The live Dexie schema (v10) declares 30 persistent tables.
- `src/domain/backup.ts` schema v2 currently exports and imports only 21 business tables.
- The current allowlist omits `productVariants`, four employee tables, and the three synchronization tables plus `operationIntents` (six durable operational tables in total: `syncOutbox`, `syncEntityMappings`, `syncCursors`, `operationIntents`).
- The importer clears and rewrites only its 21-table allowlist. It does not clear or replace omitted tables. Restoring a backup over an existing database can therefore combine old omitted rows with restored business rows; restoring business rows without their Outbox can strand operations that have not reached the server.
- The current implementation does not provide an explicit restore mode or prove that the target database is empty before replacing the allowlisted rows. This is a source-level finding, not a runtime restore observation.

### 46.2 Complete live-table inventory and disposition

The inventory below is the required manifest for the current Dexie v10 database. It is deliberately explicit: adding a new Dexie table must fail the manifest coverage gate until its disposition is reviewed.

| Table | Classification | Same-device recovery archive | Portable offline transfer |
|---|---|---|---|
| `stores` | Business root | Include | Include |
| `products` | Business | Include | Include |
| `productVariants` | Business | Include | Include |
| `customers` | Business | Include | Include |
| `suppliers` | Business | Include | Include |
| `sales` | Financial | Include | Include |
| `purchases` | Financial | Include | Include |
| `debts` | Financial | Include | Include |
| `payments` | Financial | Include | Include |
| `paymentAllocations` | Financial | Include | Include |
| `cashAccounts` | Financial | Include | Include |
| `cashMovements` | Financial | Include | Include |
| `expenses` | Financial | Include | Include |
| `operations` | Immutable operation log | Include | Include |
| `saleReturns` | Financial | Include | Include |
| `purchaseReturns` | Financial | Include | Include |
| `damages` | Inventory/audit | Include | Include |
| `audits` | Audit | Include | Include |
| `suspendedCarts` | Work-in-progress | Include | Include |
| `stockMovements` | Inventory ledger | Include | Include |
| `stockCounts` | Inventory | Include | Include |
| `dayCloses` | Financial close | Include | Include |
| `employees` | Business/HR | Include | Include |
| `employeePayTerms` | Business/HR | Include | Include |
| `employeeWorkEntries` | Payroll source records | Include | Include |
| `employeeLedgerEntries` | Payroll ledger | Include | Include |
| `syncOutbox` | Device-local delivery state | Include with lease normalization | Exclude; portable export is blocked unless queue is empty and has no unresolved conflicts |
| `syncEntityMappings` | Device-local identity namespace | Include only for same-device recovery | Exclude; never transplant another device's local mapping namespace |
| `syncCursors` | Device-local feed position | Include only for same-device recovery | Exclude; new-device baseline must be established by cloud snapshot/hydration |
| `operationIntents` | Durable local command/recovery state | Include | Export is blocked while any unacknowledged intent exists; completed/acknowledged records are not needed for portable transfer |

**Count:** 26 business/audit/workflow tables + 4 local operational/sync tables = 30 Dexie tables. The two modes have different operational semantics and must not be conflated.

### 46.3 Approved format direction — two explicitly named modes

A future schema version must carry a required `backupMode` and exact `manifest`; it must never infer a mode from which tables happen to be present.

**Mode A — `same_device_recovery`**

Purpose: recover the same browser/device database after a controlled backup/restore, preserving its local identity and sync continuity.

- Include all 30 tables, including Outbox, entity mappings, cursors, and operation intents.
- Bind the archive to a stable locally generated database/device identity and the exported store-ID set. Reject restore if the target identity does not match.
- Preserve Outbox event ID, store ID, event type, idempotency key, payload, attempts, nextAttemptAt, creation/update timestamps, dependency metadata, failure category, and diagnostics.
- Normalize every archived `processing` Outbox row to `pending` and remove `leaseExpiresAt` and `leaseToken`; do not transfer an active lease to a restored runtime. Preserve already-pending and conflict states; preserve conflict metadata.
- Preserve `operationIntents` states and identity exactly. A still-executing or needs-review intent must remain visible for recovery; do not silently retire or replay it as a new command.
- Preserve mapping and cursor state only because the same-device identity namespace is retained.
- Import is an atomic full-database replacement of the declared 30-table manifest. It must validate the entire archive and target identity before any write, then replace all 30 tables in one transaction. No partial allowlist clear/write is permitted.
- A different device must reject this mode even if the store IDs match.

**Mode B — `portable_offline_transfer`**

Purpose: move a quiescent business archive to a different device without transplanting device-local synchronization identity.

- Include the 26 business/audit/workflow tables in the manifest.
- Export is blocked if any Outbox row exists in `pending`, `processing`, or `conflict` state. The owner must first complete synchronization or resolve conflicts; never omit an unsent financial event silently.
- Export is blocked if any operation intent remains unacknowledged (including `executing`, `needs_review`, or `completed` awaiting local acknowledgement).
- `syncEntityMappings`, `syncCursors`, `syncOutbox`, and `operationIntents` are explicitly listed as excluded with reason codes, not silently absent.
- Portable import is allowed only into a verified empty destination database. It must check every persistent table, not only `stores` or the 21 former allowlisted tables. If any table contains data, reject without mutation.
- Portable import initializes the destination's device-local sync state as empty. It must not claim that this alone reconnects the restored business rows to their remote identities. The supported cross-device continuation path remains server snapshot hydration plus Change Feed, under its own validation and acceptance gates.
- If the product cannot safely establish the new device's cloud baseline after portable import, the UI must state that the archive is offline-only and keep cloud sync disabled rather than invent mappings or advance a cursor.

### 46.4 Manifest, integrity, and atomicity requirements for both modes

A future backup format must include:

1. `app`, `schemaVersion`, `backupMode`, `exportedAt`, archive/device identity as applicable, and a deterministic manifest.
2. Every live Dexie table name with disposition (`included` or `excluded`), row count, and exclusion reason where applicable.
3. Per-table row counts plus a total record count. Counts are checked against actual arrays before import.
4. A canonical payload checksum covering the mode, manifest, metadata, and all included rows. A checksum mismatch rejects the archive before any database transaction.
5. Exact table-set validation: reject missing required tables, unexpected tables, duplicate table names, malformed row arrays, duplicate primary keys, and unknown future schema versions. Do not ignore extra keys.
6. Store ownership and foreign-key validation across all included tables, including variant-to-product and employee/pay-term/work-entry/ledger relationships, before any destructive write.
7. Integer-safe money validation and ledger/allocation invariants; no rounding, coercion, or silent correction during import.
8. Explicit maximum archive size and row-count limits, with a clear failure before import begins.
9. A complete preflight report that does not expose secrets and does not mutate the database.
10. One Dexie read/write transaction covering the full declared import set. On any failure, every old table remains intact; no table may be cleared outside the transaction.
11. A final post-write count/identity consistency check inside the same transaction before commit.
12. Export must read a consistent snapshot across every included table in one read transaction.

### 46.5 Restore state machine and stop conditions

Required flow:

1. Parse archive without database writes.
2. Validate format version, mode, manifest exactness, checksum, counts, row shape, store scope, foreign keys, and financial invariants.
3. Inspect destination state and verify mode-specific identity/emptiness requirements.
4. Produce a human-readable preflight summary: mode, stores, included/excluded tables, row counts, and any blocked condition.
5. Require explicit owner confirmation for destructive same-device replacement.
6. Perform the full atomic transaction.
7. Verify committed table counts and identity invariants.
8. Only then report success and permit normal workspace startup/sync.

Stop immediately, with no partial writes, on any missing/extra table, checksum mismatch, unsupported schema, identity mismatch, non-empty portable target, active/unresolved Outbox for portable export, unacknowledged intent for portable export, invalid relationship, unsafe money value, row-count mismatch, or transaction failure.

Never:
- clear browser storage or delete/recreate the database as a recovery shortcut;
- discard Outbox or intent rows to make export/import pass;
- regenerate idempotency keys or reconstruct event payloads;
- import another device's lease, cursor, or mapping namespace;
- silently preserve stale omitted tables during a replacement restore;
- manually advance a Change Feed cursor to make a restored device appear synchronized.

### 46.6 Dependencies and implementation order

- F14-40 defines the contract only. It does not change `src/domain/backup.ts`, Dexie schema, database data, or the restore UI.
- F14-41 should implement the versioned manifest and exact table inventory, including variants and employee tables, while keeping imports disabled for unsupported modes.
- F14-42 should implement and test `same_device_recovery` including Outbox lease normalization and operation-intent preservation.
- F14-43 should implement portable export preconditions and empty-destination import semantics, with cloud reconnection explicitly separate.
- Only after those changes should the UI expose named restore modes and preflight/confirmation screens.
- Isolated IndexedDB fixtures must cover every historical schema upgrade and all 30 table dispositions. Runtime proof remains in Wave 6.

### 46.7 F14-40 scope and evidence status

- Changed file: `docs/PHASE-14-CONCURRENCY-AUDIT-PLAN.md` only.
- No changes to `src/domain/backup.ts`, `src/data/db.ts`, tests, `src/domain/`, SQL/migrations, Supabase, production data, store/account records, `master`, or Vercel.
- No test, lint, TypeScript, build, backup export/import, IndexedDB simulation, or database session was run.
- This contract does not close the existing backup defect; the current 21-table importer remains unchanged and unsafe for general replacement restore. Do not use it as evidence of a complete 30-table recovery.
- F14-04 remains active and unchanged. No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 47. F14-41 — Explicit backup table manifest and exact inventory validator

**Disposition: implemented as an isolated data-layer contract and focused tests. The existing backup exporter/importer is not wired to this manifest and remains unchanged. Tests were authored but not executed. Phase 14 remains NOT VERIFIED / HOLD.**

### 47.1 Implementation

- Added `src/data/backupManifest.ts` with manifest version 1 and an explicit inventory of all 30 persistent Dexie v10 tables.
- Each table declares a classification and explicit disposition for `same_device_recovery` and `portable_offline_transfer`.
- Same-device recovery includes all 30 tables.
- Portable transfer includes the 26 business/audit/workflow tables and explicitly excludes the four device-local operational tables:
  - `syncOutbox` — `sync_state`.
  - `syncEntityMappings` — `device_identity`.
  - `syncCursors` — `device_identity`.
  - `operationIntents` — `requires_quiescent_operations`.
- Exclusions are returned with reason codes. An excluded entry without a reason throws rather than silently disappearing.
- Added `validateBackupTableInventory()` to compare the live table-name list against the manifest and report:
  - live tables missing from the manifest;
  - manifest entries absent from the live database;
  - duplicate names in either list.
- The validator fails closed whenever any mismatch exists. This makes schema/table additions visible instead of silently omitting newly created stores.

### 47.2 Focused tests authored

Added `src/data/backupManifest.test.ts` with six cases:
1. Exact 30-table inventory and no duplicate names.
2. A newly added live table missing from the manifest.
3. A manifest entry no longer present in the live Dexie inventory.
4. Duplicate live and manifest entries.
5. Same-device mode includes all 30 tables and excludes none.
6. Portable mode includes 26 tables and returns all four excluded tables with their exact reason codes.

**Execution status:** tests authored only. No Vitest, lint, TypeScript, build, backup export/import, or IndexedDB runtime simulation was run.

### 47.3 Safety boundary and integration status

- The new manifest is currently an isolated contract; `src/domain/backup.ts` does not import or consume it.
- The current schema-v2 backup still exports/imports its prior 21-table allowlist. This defect is not closed by F14-41.
- No new backup format is emitted, no import behavior is changed, and no user-facing restore option is enabled.
- The live inventory is supplied to the validator by its caller; F14-41 does not yet connect it to the Dexie singleton or automatically block a production export. That integration is a subsequent controlled task.
- The portable-mode Outbox/intent preconditions and same-device identity checks are contract requirements only; they are not implemented by this manifest module.

### 47.4 Scope and guardrails

- Added application module: `src/data/backupManifest.ts`.
- Added tests: `src/data/backupManifest.test.ts`.
- Changed documentation: this section only.
- No changes to `src/domain/backup.ts`, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production data, stores/accounts, `master`, or Vercel.
- F14-04 product-variant update/archive fail-closed guard remains active and unchanged.
- No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 48. F14-42 — Same-device full recovery backup and atomic restore

**Disposition: recovery service implemented in the data layer with focused tests. It is not yet connected to a user-facing restore workflow. Tests were authored but not executed. Phase 14 remains NOT VERIFIED / HOLD.**

### 48.1 New recovery format

Added `src/data/sameDeviceRecoveryBackup.ts` with a separate versioned envelope:
- app identifier: `daftar-al-mahall`;
- recovery format version 1;
- backup table manifest version 1;
- explicit mode `same_device_recovery`;
- caller-supplied device identity;
- export timestamp;
- all 30 Dexie v10 tables;
- SHA-256 checksum over canonicalized content (stable object-key ordering).

The format is intentionally separate from the legacy `src/domain/backup.ts` schema-v2 format. No existing backup file is silently reinterpreted as a same-device recovery archive.

### 48.2 Export preflight and validation

- Export checks the live Dexie table inventory against the 30-table manifest and reads all tables in one read transaction.
- Validation requires the exact table set and exact envelope keys; unknown/missing tables or envelope fields fail closed.
- Validates non-empty stores, store identity consistency, primary keys, duplicate keys, and store ownership for every row.
- Adds cross-reference checks for product variants, employee pay terms/work entries/ledger entries, and variant references embedded in business line records.
- Validates sync cursor revisions, Outbox status/attempts/payload/idempotency key, and operation-intent state/idempotency key.
- Verifies SHA-256 before accepting the archive.

### 48.3 Same-device restore behavior

- `restoreSameDeviceRecoveryBackup(value, expectedDeviceId)` rejects an archive unless its device identity exactly matches the trusted identity supplied by the caller.
- Replaces all 30 Dexie tables in one read-write IndexedDB transaction. A transaction failure aborts the complete replacement rather than leaving a partial restore.
- Preserves table rows and identities, including product variants, employee records, sync mappings, cursors, operation intents, Outbox event IDs, idempotency keys, payloads, retry counts, and conflict records.
- Normalizes only Outbox rows with status `processing` to `pending`, removing their stale lease expiry/token. Pending and conflict rows are otherwise preserved.
- Returns the restored row count after the transaction commits.

### 48.4 Device identity and integration boundary

- The recovery API requires the caller to provide a stable device ID on export and the trusted expected device ID on validation/restore (maximum 256 characters).
- F14-42 does not invent or persist a device identity. A later UI integration must source it from an explicitly designed, durable device-identity provider and must require explicit user confirmation before invoking this destructive full replacement.
- No UI currently exposes this recovery service; this commit does not claim that users can perform recovery through the app yet.
- The service performs structural, ownership, and selected cross-reference validation. It is not a substitute for the final full business-ledger reconciliation and isolated recovery proof.

### 48.5 Tests authored and remaining proof

Added `src/data/sameDeviceRecoveryBackup.test.ts` covering:
1. all 30 tables and checksum creation;
2. wrong-device rejection without changing current data;
3. tampered-content checksum rejection;
4. missing-table rejection before current data is cleared;
5. full restore of variant/employee/sync-state tables, with processing-to-pending normalization and identity preservation;
6. rejection of an orphan product variant during export.

**Execution status:** tests authored only. No Vitest, lint, TypeScript, build, browser IndexedDB, crash/rollback, or multi-tab recovery test was run.

### 48.6 Scope and guardrails

- Added `src/data/sameDeviceRecoveryBackup.ts`.
- Added `src/data/sameDeviceRecoveryBackup.test.ts`.
- No change to `src/domain/backup.ts` or any `src/domain/` file.
- No change to `src/data/db.ts`, SQL/migrations, Supabase, production data, store/account records, `master`, Vercel, or user-facing backup UI.
- The legacy schema-v2 21-table backup remains unchanged; F14-42 does not close portable-transfer behavior or connect the new recovery format to the existing UI.
- F14-04 product-variant update/archive fail-closed guard remains active.
- No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 49. F14-43 — Durable browser identity for same-device recovery

**Disposition: isolated identity provider and recovery convenience APIs implemented. No user-facing restore UI is wired. Tests were authored but not executed.**

### 49.1 Identity provider

- Added `src/data/deviceIdentity.ts`.
- Stores one randomly generated UUID in a separate IndexedDB database named `daftar-al-mahall-device-identity-v1`, outside the business database `daftar-al-mahall-v2`.
- First-time identity creation occurs inside a read-write transaction, so concurrent tabs serialize and receive the same identity.
- Uses `crypto.randomUUID()` when available and a cryptographically secure `getRandomValues()` UUID v4 fallback otherwise.
- Does not use hardware identifiers, browser fingerprinting, account IDs, or secrets.
- The identity survives deletion/recreation of the business Dexie database, but clearing all site/browser storage removes it. It is a per-origin browser profile identity, not a physical-device guarantee.

### 49.2 Recovery API binding

Added convenience functions in `src/data/sameDeviceRecoveryBackup.ts`:
- `createCurrentDeviceRecoveryBackup()`
- `validateCurrentDeviceRecoveryBackup(value)`
- `restoreCurrentDeviceRecoveryBackup(value)`

These functions obtain the stable identity from the separate identity database and call the F14-42 explicit-identity APIs. The explicit-ID APIs remain available for controlled callers and tests.

### 49.3 Tests authored

Added `src/data/deviceIdentity.test.ts` with two cases:
1. UUID v4 format and stable identity across repeated calls.
2. Concurrent first-time requests converge on one identity.

F14-42 recovery tests remain six cases. No tests were executed.

### 49.4 Safety and integration boundaries

- The identity store is intentionally separate from the business database, so recovery can still identify the same browser profile after business database loss.
- Clearing all site data, changing browser profile, or changing origin produces a different identity; same-device recovery then fails closed. No identity migration or account-based override is provided.
- Recovery is destructive full replacement and still requires a future user-facing confirmation flow.
- No change to `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production data, `master`, or Vercel.
- F14-04 remains active. No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 50. F14-44 — User-facing same-device recovery workflow

**Disposition: implemented in Settings using the F14-42 recovery service and F14-43 browser identity. The legacy 21-table importer is no longer exposed by this screen. Tests/build were not executed. Phase 14 remains NOT VERIFIED / HOLD.**

### 50.1 Settings workflow

Updated `src/features/settings/SettingsScreen.tsx`:
- Backup export now calls `createCurrentDeviceRecoveryBackup()`, producing the versioned 30-table same-device archive with SHA-256 integrity checksum and current browser-profile identity.
- File selection parses JSON and calls `validateCurrentDeviceRecoveryBackup()` before presenting a preview.
- Preview displays format version, export date, included stores, total record count, table count, and successful same-browser identity validation.
- Import is blocked until the user explicitly checks a destructive-action acknowledgement.
- The confirmation warns that all business data in this browser database will be replaced, asks the user to preserve a fresh backup, and instructs closing other application tabs before proceeding.
- The restore button is disabled until acknowledgement and while restore is in progress.
- On success, the screen refreshes store state and schedules a full page reload so in-memory workspace state is rebuilt from the restored database.
- Export and import use the same 100 MiB archive limit; an oversized export is rejected before the download starts.

### 50.2 Legacy importer boundary

- The Settings screen no longer imports or invokes `createBackup`, `validateBackup`, or `importBackup` from `src/domain/backup.ts`.
- The legacy schema-v2 21-table importer/exporter remains in the protected domain file but is no longer exposed through this screen.
- Existing legacy schema-v2 archives are intentionally not accepted by the new same-device recovery flow. The new flow requires format version 1, manifest version 1, exact table inventory, matching device identity, and valid checksum.
- No change was made to `src/domain/backup.ts` or any other `src/domain/` file.

### 50.3 Safety and recovery semantics

- The UI cannot invoke restore without a validated preview and explicit checkbox confirmation.
- The service revalidates the archive and device identity immediately before the atomic all-table replacement.
- After commit, the UI refreshes its active store and reloads the application.
- Device identity is a persistent per-origin browser-profile identifier, not hardware identity. Clearing site data, switching browser profiles, or changing origin makes same-device restore fail closed.
- SHA-256 detects accidental or un-recomputed content changes; it is an integrity checksum, not a cryptographic signature or proof of archive authorship.
- The UI asks users to close other tabs; no cross-tab maintenance lock or forced shutdown protocol is implemented in this task.
- The 100 MiB limit is a client-side guard, not a streaming parser; very large databases need a future streaming/archive strategy.

### 50.4 Tests and deferred proof

- Existing six recovery-service tests cover full-table archive, wrong-device rejection, checksum tampering, missing-table rejection, full restoration of operational state, and orphan variant rejection.
- Existing two device-identity tests cover stable UUID and concurrent first-time identity creation.
- No dedicated React component test was added in F14-44.
- No Vitest, lint, TypeScript, build, browser, multi-tab, interruption, or rollback test was run. All authored tests remain unexecuted.

### 50.5 Scope and guardrails

- Changed only `src/features/settings/SettingsScreen.tsx`, repaired the recovery test placement in `src/data/sameDeviceRecoveryBackup.test.ts`, and updated this audit document.
- No changes to `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production data, stores/accounts, `master`, or Vercel.
- F14-04 product-variant update/archive fail-closed guard remains active.
- No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 51. F14-45 — Guarded portable offline transfer

**Disposition: portable export/import service and Settings workflow implemented. Imported stores remain intentionally blocked from cloud synchronization. This is not a cross-device cloud merge or a two-device sync handoff. Tests were authored but not run. Phase 14 remains NOT VERIFIED / HOLD.**

### 51.1 Portable archive contract

Added `src/data/portableOfflineBackup.ts`:
- Uses the versioned `portable_offline_transfer` envelope (format v1, manifest v1) with canonical SHA-256 checksum.
- Exports exactly the 26 business, financial, inventory, audit, and workflow tables from the manifest.
- Explicitly excludes `syncOutbox`, `syncEntityMappings`, `syncCursors`, and `operationIntents`; no source device ID is included.
- Reuses the strict 30-table recovery row validator by supplying empty arrays for the four intentionally excluded device-local tables. This retains store ownership, primary-key, variant, employee, and reference checks.
- Export is fail-closed unless every store is `linked`, has a non-negative safe-integer sync cursor, the Outbox is completely empty, and the operation-intent registry is completely empty.
- A linked source's historical setup bootstrap marker (`operations.storeId='setup'`, `operation='opening'`, matching `referenceId`) is omitted so it cannot authorize a first-link operation on the destination.
- Exported store records are rewritten to `syncStatus='pending_link'`; `ownerUserId` and `syncBootstrap` are omitted. This prevents source-account ownership and source snapshot checkpoint from crossing devices.
- Cursor existence and an empty Outbox prove local quiescence only. The operator must first run the source device's normal sync/pull; this exporter does not query the server to prove the local copy is the latest remote revision.

### 51.2 Destination import

- Validation requires exact envelope keys, exact 26-table inventory, valid row relationships, expected pending-link store state, absence of source account/bootstrap fields, and a matching SHA-256 checksum.
- Import is accepted only when **all 30 tables on the destination are empty**, including local sync-state tables. The emptiness check and insertion of the 26 business tables run in one Dexie read-write transaction.
- The four excluded tables remain empty on the destination. The destination keeps its own independently generated browser identity in the separate identity database.
- Imported stores have no `ownerUserId`, no source `syncBootstrap`, and no setup-opening marker. `processStoreSync()` therefore follows its existing fail-closed pending-link path and returns without push, pull, or cloud linking.
- A future separately authorized cloud relink/reconciliation workflow is required before the imported data may sync. Do not create a second linked device or merge this portable copy into an already populated cloud store using the current first-link flow.

### 51.3 Settings workflow

- Added a separate “نقل البيانات إلى جهاز آخر” section, distinct from same-device recovery.
- Provides portable export, file selection, checksum/structure preview, and explicit import acknowledgement.
- Import is refused if the target database is not empty; on success the app reloads with sync still blocked.
- UI warns that source sync/pull must be completed first and that the portable copy remains local-only after import.
- 100 MiB client-side JSON file limit remains a guard, not a streaming parser.

### 51.4 Tests and limitations

Added `src/data/portableOfflineBackup.test.ts` with eight authored cases:
1. Exactly 26 business tables and removal of account/bootstrap/device state.
2. Refusal when any Outbox event remains.
3. Refusal when any operation intent remains, including completed but unacknowledged intents.
4. Refusal without linked status and a valid cursor, including a pending-link store that happens to retain a cursor.
5. Tamper detection through checksum validation.
6. Empty-destination import with all four device-local tables left empty and pending-link sync fail-closed assertion.
7. Non-empty destination rejection without changing existing data.

No Vitest, lint, TypeScript, build, browser IndexedDB, cross-tab, rollback, or live cloud test was run. These tests are authored only.

### 51.5 Scope and guardrails

- Added `src/data/portableOfflineBackup.ts` and `src/data/portableOfflineBackup.test.ts`.
- Updated `src/data/sameDeviceRecoveryBackup.ts` to expose the strict shared table validator.
- Updated `src/features/settings/SettingsScreen.tsx` with the separate portable transfer workflow.
- No changes to `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production data, stores/accounts, `master`, or Vercel.
- F14-04 product-variant update/archive fail-closed guard remains active.
- No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 52. F14-46 — Portable import cloud re-link and reconciliation protocol

**Disposition: DESIGN ONLY — NOT IMPLEMENTED.** Portable archives remain local-only after import. Do not reuse the ordinary first-link path, synthesize setup markers, push historical ledger rows through Outbox, or create a cursor from archive timestamps. No SQL, Supabase project, production data, `src/domain/`, or runtime sync behavior was changed.

The dedicated protocol is documented in `docs/PHASE-14-F14-46-PORTABLE-RELINK-PROTOCOL.md`. It records current source evidence and the future staged-import design:

- Current portable export removes the source owner ID, setup checkpoint/marker, Outbox, entity mappings, cursor, and operation intents. The imported store is `pending_link`.
- Current `processStoreSync()` correctly refuses first-link when the original setup operation is absent. `linkPendingCloudStore()` requires the authenticated owner to match local owner metadata and expects an empty server snapshot. Those conditions do not describe a portable import of an already-linked cloud store.
- Missing source entity mappings mean local UUIDs cannot be assumed to be server IDs. Existing empty-destination snapshot hydration is not a merge/reconciliation mechanism.
- Future cloud continuation requires a dedicated server-side import session, verified owner membership, immutable manifest/idempotency, isolated staging, server validation, a conflict report, explicit owner approval, atomic audited commit, durable receipt, authoritative ID mapping and cursor, then atomic local apply before ordinary sync can start.
- Default disposition for a non-empty target or any financial/stock overlap is HOLD. No automatic merge or cloud replacement is authorized.
- Protocol decisions still open include target semantics, authority on conflicts, identity strategy, historical-ledger semantics, freshness proof, concurrent cloud activity policy, multi-store archive behavior, and operational limits.
- An isolated authorization/idempotency/concurrency/ledger/local-apply acceptance matrix is specified. No tests or database sessions were run.

**Scope guardrails:** no runtime source files, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production records, `master`, or Vercel changes. F14-04 variant update/archive guard remains active. No merge or deployment. Phase 14 remains **NOT VERIFIED / HOLD**.


## 53. F14-47 — Portable import identity and reconciliation matching model

**Disposition: DESIGN ONLY — NOT IMPLEMENTED.** The new contract is documented in `docs/PHASE-14-F14-47-PORTABLE-IDENTITY-MATCHING-MODEL.md`. It separates three identities that must not be inferred from one another:

- Source-record identity: `(import_session_id, source_store_id, entity_type, source_local_id)`; archive IDs and source store IDs are provenance labels, not authorization or target identity.
- Business-operation identity: authoritative server receipt/request evidence plus a complete validated operation/effect graph. The portable `operations.idempotencyKey` is useful provenance but is not proof of cloud commit or freshness by itself.
- Target-cloud identity: server-authorized `(target_store_id, entity_type, target_remote_id)`, returned only by a dedicated reconciliation/import contract.

The design specifies a complete server-issued source-to-target mapping set, deterministic match classifications, operation-graph matching for financial/stock effects, report-digest-bound owner approval, target revision CAS/freeze, atomic import receipt, exact server cursor, atomic local apply, and fail-closed recovery. Similar names, barcodes, dates, totals, quantities, UUID equality, or content similarity can produce review candidates only; they never authorize automatic deduplication.

Recommended default is HOLD for merging into a populated cloud store. A separate empty-cloud-store import path would require its own reviewed server-side ledger import contract. No implementation or proof is claimed.

**Source review:** `syncEntityMap.ts`, `operationIntents.ts`, `db.ts`, `cloudStore.ts`, `syncWorker.ts`, `portableOfflineBackup.ts`, and the F14-46 protocol were read on the feature branch. Existing local mapping guards are useful but cannot reconstruct mappings omitted from portable archives.

**Scope guardrails:** documentation only. No runtime source, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production records, store/account data, `master`, or Vercel changes. No tests, lint, typecheck, build, browser IndexedDB, isolated database, or device tests were run. Portable import remains local-only; F14-04 guard remains unchanged. Phase 14 remains **NOT VERIFIED / HOLD**.


## 54. F14-48 — Financial and inventory reconciliation contract

**Disposition: DESIGN + SYNTHETIC FIXTURE SPECIFICATIONS ONLY — NOT IMPLEMENTED OR EXECUTED.** The full contract is documented in `docs/PHASE-14-F14-48-FINANCIAL-INVENTORY-RECONCILIATION-CONTRACT.md`.

The design defines complete operation/effect graphs rather than matching isolated rows or aggregate balances. It separates document coverage, cash ledger, debt/payment allocations, inventory quantity/value, profit/cost, and cross-ledger consistency. It requires explicit opening baselines, complete movement history, store-safe references, safe-integer YER/quantity validation, immutable report digests, target revision binding, and fail-closed HOLD for unknown or incomplete evidence.

The cash equation is specified from signed cash movements only when account scope and period completeness are proven. Debt calculation is intentionally not simplified to original amount minus allocations until the actual domain's return/cancellation/opening-adjustment semantics are extracted. Inventory quantity/value are derived from a verified opening baseline plus signed stock movements; stock counts do not authorize rewriting history. Matching aggregate totals alone never proves common history.

Fourteen synthetic fixture specifications A–N cover exact replay, similar-but-distinct sales, changed payload, partial operation graphs, cash replay and same-net different history, payment allocation replay/overrun, stock replay, stale stock-count baseline, return/cancellation graphs, invalid references, concurrent/lost-response commit, and target revision changes. Expected results are documented; no fixtures were implemented or executed.

**Required next gates:** extract exact operation-to-effect cardinalities and debt/stock semantics from authoritative domain and server source; verify archive coverage and receipts; implement fixtures in an isolated environment; prove idempotent server commit, revision CAS, exact receipt recovery, and atomic local apply before any production authorization.

**Scope guardrails:** documentation only. No runtime code, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production records, store/account data, `master`, or Vercel changes. No tests, lint, typecheck, build, IndexedDB, isolated PostgreSQL, Supabase, or device tests were run. Portable imports remain local-only. F14-04 guard remains unchanged. Phase 14 remains **NOT VERIFIED / HOLD**.


## 55. F14-49 — Full financial and inventory operation coverage audit

**Disposition: STATIC SOURCE AUDIT RECORDED / REMEDIATION HOLD.** The crosswalk is documented in `docs/PHASE-14-F14-49-FINANCIAL-INVENTORY-COVERAGE-AUDIT.md`. It compares domain record families, the 26-table portable business manifest, Outbox `SUPPORTED_EVENTS`, Change Feed entity allowlist, and local Change Feed apply tables.

Static review identifies material coverage gaps requiring resolution before cloud relink:
- **P1 employee families:** `employees`, `employeePayTerms`, `employeeWorkEntries`, and `employeeLedgerEntries` are in the portable archive/domain but absent from the reviewed Change Feed and Outbox event paths.
- **P1 operation/audit provenance:** `operations` and `audits` are portable but absent from the reviewed Change Feed entity/apply contract; primary documents alone do not preserve complete provenance.
- **P1 day close:** `dayCloses` appears in Change Feed/apply and portable manifest, but no dedicated producer event appears in the reviewed Outbox allowlist.
- Customer/supplier updates are absent from the reviewed outbound event list; product variant update/archive remain intentionally blocked by F14-04.
- Cash-account opening/baseline, embedded line folding, payment allocations, and stock/cash side effects require complete per-operation graph/cardinality proof. Feed allowlist membership alone is not proof of producer or server trigger coverage.

The document specifies dispositions, required remediation waves, and release acceptance gates. These are static findings, not proof of deployed triggers/RPCs or live database state.

**Scope guardrails:** documentation only. No runtime source, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production data, stores/accounts, `master`, or Vercel changes. No tests, lint, typecheck, build, browser IndexedDB, isolated PostgreSQL, Supabase, or device execution. Portable imports remain local-only; F14-04 guard remains unchanged. Phase 14 remains **NOT VERIFIED / HOLD**.


## 56. F14-50 — Remediation contracts for uncovered financial and provenance families

**Disposition: CONTRACT DESIGN RECORDED / IMPLEMENTATION HOLD.** Detailed contract: `docs/PHASE-14-F14-50-REMEDIATION-CONTRACTS.md`.

Contracts now define:
- shared server operation receipt, canonical payload fingerprint, scoped idempotency, complete effect graph, atomic commit and Change Feed revision;
- employee dependency order and append-only ledger semantics, with explicit concerns about content-derived employee movement keys and random reversal keys in the current local domain implementation;
- operation log vs audit record vs server receipt vs Change Feed as separate evidence types;
- day-close as a control snapshot, not a cash movement, including recount/version and business-day cutoff semantics;
- CAS + durable idempotency for customer/supplier updates and safe archive behavior;
- cash account opening baseline plus signed cash movements, avoiding double-counting stored balances.

**Correction to F14-49:** its F49-P1-07 statement that `cashAccount` is absent from the Change Feed entity allowlist was incorrect. Current branch source confirms `cashAccount` exists in `SyncEntityType`, `StoreChangeEntityType`, accepted feed entities, apply mapping, and the `cash.opening_created` event mapping. The remaining issue is complete server/effect semantics and proof, not missing entity-type membership.

Proposed missing Change Feed entity families are `employee`, `employeePayTerm`, `employeeWorkEntry`, `employeeLedgerEntry`, `operation`, and `audit`. Existing `dayClose` support must be paired with a proven producer; existing `cashAccount` must not be redundantly added. Twenty-two isolated fixture requirements and implementation gates F14-51 through F14-56 are recorded.

Static source review additionally found that local employee movement idempotency is content-derived and reversal idempotency uses a random key with a pre-check. These are design risks for future server contracts; this is not a claim of live server behavior.

**Scope guardrails:** documentation only. No runtime source, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production data, stores/accounts, `master`, or Vercel changes. No tests, lint, typecheck, build, browser IndexedDB, isolated PostgreSQL, Supabase, or device execution. F14-04 remains unchanged; portable imports remain local-only. Phase 14 remains **NOT VERIFIED / HOLD**.


## 57. F14-51 — Server migration, trigger, RPC, and snapshot coverage audit

**Disposition: SOURCE AUDIT RECORDED / MIGRATION RECONCILIATION HOLD.** Detailed evidence: `docs/PHASE-14-F14-51-SERVER-MIGRATION-COVERAGE-AUDIT.md`.

Read-only current-branch SQL review confirms:
- `operation_requests` and `audit_logs` exist in the server foundation and are written by core business RPCs, but neither is in the current Change Feed trigger table list or effective snapshot union.
- `day_closes` is present in current server schema, trigger inventory, Change Feed, and snapshot. However, current worker event types contain no day-close producer event. A dedicated `apply_day_close_sync_event` migration exists on `development/audit-remediation-2026-12-09` but is absent from the current Phase 14 branch. The server table has unique `(store_id,date_key)`, so same-day recount requires an explicit new contract rather than silently relaxing uniqueness.
- Employee payroll migration `202612090014_phase6_employee_payroll_ledger.sql` exists on `feature/phase-6-employee-ledger-2026-12-09` (blob `c3204247213d53601a525cfb9a0089fd3dd3aab7`) but is absent from the current Phase 14 migration directory. It defines four employee tables, scoped constraints, one ledger entry per work entry, one reversal per original, reversal validation, RLS, and restricted direct writes; it does not define employee RPCs or Change Feed/snapshot integration.
- Current branch `sync_entity_mappings` type constraint and feed/snapshot contracts do not include employee, operation-request, or audit-log entities.
- `cashAccount` is present in current feed, snapshot, and mapping contracts; F14-49's missing-entity claim remains corrected by F14-50.
- The current branch contains 53 SQL migration files. Cloud-link migration comments retain an earlier 51-file count and refer to the absent payroll file. Existing Phase 10 validation records also document production-ledger/source mismatches and excluded migrations; repository sources, other branches, historical ledger metadata, and current live catalog must not be conflated.

No linked Supabase migration list or live database was queried. No SQL/DDL, migration, production, or source code was changed. No tests, lint, typecheck, build, browser, or device execution occurred. No migration may be generated/applied until authoritative migration history and exact SQL sources are reconciled.

F14-04 remains unchanged. Portable relink remains disabled. Phase 14 remains **NOT VERIFIED / HOLD**.


## 58. F14-52 — Server operation receipt and employee-ledger integrity design

**Disposition: DESIGN RECORDED / IMPLEMENTATION HOLD.** Detailed contract: `docs/PHASE-14-F14-52-OPERATION-RECEIPT-EMPLOYEE-LEDGER-DESIGN.md`.

The design separates two identities:
- `operation_requests`: one user/business command receipt, unique by store + operation intent key;
- `sync_event_receipts`: one Outbox transport-event receipt, unique by store + event key.

They must be explicitly linked when a transport event represents an existing local business command. Same-key/same-payload replay returns the original result; same-key/changed-payload fails. A completed receipt must prove its complete immutable effect manifest, not merely a root invoice or matching hash.

Employee schema/RPC design preserves store-scoped FKs, unique work and ledger intent keys, one wage-accrual row per work entry, one reversal per original, movement-type signed-delta checks, append-only ledger history, stable lock order, and server-authoritative balance validation. The current local content-derived movement key and random reversal key are not accepted as server idempotency design.

The contract includes 22 isolated acceptance fixtures, RLS/SECURITY DEFINER controls, feed/snapshot projection requirements, and explicit migration reconciliation gates. It does not authorize SQL or runtime changes.

**Scope guardrails:** documentation only; no database connection, SQL, DDL, migrations, source/domain changes, Supabase, production data, stores/accounts, `master`, or Vercel changes. No tests/lint/typecheck/build/runtime tests. F14-04 remains unchanged; portable relink remains disabled. Phase 14 remains **NOT VERIFIED / HOLD**.


## 59. F14-53 — Change Feed, snapshot, mapping, and local-apply extension design

**Disposition: CROSS-LAYER DESIGN RECORDED / IMPLEMENTATION HOLD.** Detailed contract: `docs/PHASE-14-F14-53-FEED-SNAPSHOT-APPLY-DESIGN.md`.

The design defines distinct feed entities and local mirror tables for:
- `employee`, `employeePayTerm`, `employeeWorkEntry`, `employeeLedgerEntry`;
- `operationReceipt` (completed server business receipts only);
- `serverAuditLog` (append-only server audit evidence).

It keeps local `operations` and `audits` separate from server receipt/audit mirrors. Existing `dayClose` and `cashAccount` support is retained, not redundantly added.

The complete chain is specified: server table → typed mapping → trigger/entity map → snapshot union → feed parser → Dexie table → staged reference resolver → atomic revision apply → backup manifest. Employee work approval + wage accrual must arrive in one revision; processing operation requests must not appear as completed receipts. Any missing reference/entity aborts the revision and prevents cursor advance.

Two new local mirror tables imply a future Dexie v11 and new backup manifest/archive version. Legacy backup v1 cannot silently claim full provenance if receipt/audit mirrors are missing. No migration or runtime change is authorized by this design.

**Scope guardrails:** documentation only; no source, Dexie schema, SQL/migrations, Supabase, production data, stores/accounts, `master`, or Vercel changes. No tests/lint/typecheck/build/IndexedDB/PostgreSQL/device execution. F14-04 remains unchanged. Migration reconciliation and portable relink remain HOLD. Phase 14 remains **NOT VERIFIED / HOLD**.


## 60. F14-54 — Authoritative migration ledger and Git source reconciliation

**Disposition: LIVE LEDGER / GIT SOURCE RECONCILIATION RECORDED — MIGRATION BODY PROVENANCE HOLD.** Full matrix: `docs/PHASE-14-F14-54-MIGRATION-LEDGER-RECONCILIATION.md`.

Read-only current project metadata and catalog inventory confirm 62 live applied migration records (the previous 59 count was historical; three Phase 10 records now appear). Current Phase 14 has 53 SQL files and its migration tree is byte-identical to master. Comparing by migration name:
- 37 entries have exact Git/live version + name;
- 14 names match but version timestamps differ (11 variant-family migrations + 3 Phase 10 migrations);
- 11 live entries have no same-name file in Phase 14, but their SQL sources are present on `development/audit-remediation-2026-12-09`;
- 2 Phase 14 files have no same-name live ledger entry (`product_variants_foundation`, `variant_transaction_links`). Their resulting variant table/columns/FKs are visible in the current catalog, but exact historical migration origin is not established.

The 11 source candidates were fetched and blob-identified. Ten filenames match their live version; repair source uses Git version `20261209123000` while live ledger records `20261209123050`. Prior read-only catalog comparison supports the candidate effects but does not provide historical SQL/checksum proof.

Payroll migration `202612090014_phase6_employee_payroll_ledger.sql` remains only on the Phase 6 branch. It is absent from the live ledger, and the inspected public schema has no employee/pay-term/work/ledger tables. Employee cloud sync remains disabled.

No raw SQL, DDL, migration application, data mutation, reset, or project setting change occurred. No migration files, source code, production data, stores/accounts, `master`, or Vercel changed. No tests/lint/typecheck/build/runtime tests were run.

Corrects the stale 59-count and clarifies that the 11 candidate sources exist on a separate Git branch and day-close is present in the live ledger/catalog. Do not rename/retimestamp/replay migrations or mark any version applied. F14-04 remains unchanged; portable relink remains disabled. Phase 14 remains **NOT VERIFIED / HOLD**.


## 61. F14-55 — Phase 10 live function-body and privilege parity audit

**Disposition: SELECTED LIVE FUNCTION / ACL PARITY RECORDED — PRODUCT VARIANT SNAPSHOT P1 STILL OPEN.** Full evidence: `docs/PHASE-14-F14-55-PHASE10-LIVE-FUNCTION-ACL-AUDIT.md`.

Read-only `pg_get_functiondef` comparison found normalized body matches for five key functions against current Git sources:
- `create_store_for_current_user`;
- `private.link_pending_store_for_current_user_impl`;
- `public.link_pending_store_for_current_user`;
- `begin_store_snapshot`;
- `finish_store_snapshot`.

All five are owned by postgres. The public link wrapper is SECURITY INVOKER; the private implementation and the other four functions have the intended SECURITY DEFINER settings. The five report anon=false, PUBLIC=false, authenticated=true for EXECUTE. Both private request tables exist with RLS enabled.

Nine live overload definitions across seven variant RPC names are SECURITY DEFINER, owner postgres, anon=false, PUBLIC=false, authenticated=true. This is consistent with the Phase 10 privilege-closure intent.

**P1 confirmed live:** `begin_store_snapshot` matches the current Git source, but both omit `productVariant` from the snapshot union. The current live function therefore retains the variant snapshot gap even though an earlier migration added variant capture. Employee, operation receipt, and server audit entities are also absent from this snapshot union.

The comparison proves selected normalized function-body parity and current ACL state, not byte-for-byte historical migration-file equality. No SQL write/DDL/migration, source code, production data, stores/accounts, `master`, or Vercel changes occurred. No tests/lint/typecheck/build/runtime tests were run. F14-04 remains unchanged; portable relink remains disabled. Phase 14 remains **NOT VERIFIED / HOLD**.


## 62. F14-56 — Product Variant snapshot, feed, mapping, and local-reference parity

**Disposition: VARIANT SYNC / RELINK HOLD — MULTIPLE P1 CONTRACT GAPS RECORDED.** Full evidence and repair contract: `docs/PHASE-14-F14-56-VARIANT-SNAPSHOT-FEED-PARITY-CONTRACT.md`.

New read-only live finding: `sync_entity_mappings_entity_type_check` excludes `productVariant`, while the live `apply_product_variant_sync_event` function inserts a mapping with that exact entity type. The live ledger contains both `202612080002 sync_entity_mappings` and `20261208234800 product_variant_sync_create`; the latter's RPC insert conflicts with the former's current allowlist. If the insert is reached, the CHECK rejects it and the enclosing transaction rolls back the variant insert and its trigger event. The RPC was not invoked. The migration header comment claiming 080002 was not applied is inconsistent with the current live migration ledger and must be treated as stale pending historical artifact review.

Other confirmed gaps:
- Effective live `begin_store_snapshot` omits `productVariant`, even though earlier 090003 added it and the client already supports it.
- Live `product_variants` Change Feed trigger is enabled, but existing variant rows have no guaranteed one-time backfill.
- Snapshot hydration validates variant references in sale/purchase/return lines but not equivalently in stock movements, stock counts, and damages.
- Incremental apply maps variant IDs in stock movements but not in damage/stockCount records; generic raw-remote-ID fallback can hide missing typed mappings.

F14-56 defines a forward-only repair order: (1) add productVariant to the validated server mapping allowlist while preserving all existing types/uniqueness/RLS; (2) rebuild the current Phase 10 snapshot function from its effective body while adding the productVariant union and preserving durable request tombstones, request-key idempotency, base-revision lock, expiry, limits, ownership, and ACLs; (3) one-time per-store idempotent feed backfill serialized on the same store_sync_state row; (4) strict local variant-reference validation and normalization; (5) isolated PostgreSQL/client acceptance tests and stale-client rollout gates.

No SQL, DDL, migration, RPC invocation, source code, production data, stores/accounts, `master`, or Vercel changed. No tests/lint/typecheck/build/browser/IndexedDB/isolated-DB/device execution was performed. F14-04 remains unchanged. Variant sync and portable relink remain disabled; Phase 14 remains **NOT VERIFIED / HOLD**.


## 63. F14-57 — Isolated server repair package and acceptance-test execution contract

**Disposition: DESIGN / TEST SPECIFICATION RECORDED — NO IMPLEMENTATION OR EXECUTION.** Full package: `docs/PHASE-14-F14-57-ISOLATED-REPAIR-AND-TEST-PACKAGE.md`.

F14-57 turns F14-56 into four separately reviewable packages:
- S1: validated mapping entity-type CHECK adds `productVariant` while preserving every existing allowed type, RLS, grants, local identity uniqueness, and current remote alias policy.
- S2: forward replacement of the effective Phase 10 snapshot function, adding only the missing variant union arm while preserving durable request tombstones, request-key idempotency, expiry, 100k row limit, base-revision locking, page/read/finish behavior, owner, SECURITY DEFINER, fixed search_path and ACLs.
- S3: durable per-store/protocol backfill receipt and one-time current-variant upserts, serialized on the same `store_sync_state` row lock as `capture_store_sync_change()`. No cursor reset, revision skip, or financial/inventory movement recreation.
- C1: strict snapshot and Change Feed variant-reference validation for sale/purchase/return lines, stock movements, stock counts, and damages. Missing typed mappings abort the entire local revision and preserve the cursor.

The package specifies a proposed pgTAP suite `supabase/tests/230_product_variant_sync_contract.test.sql`, seven two-session PostgreSQL concurrency schedules, client hydration/apply tests, 12 release gates, and rollback rules. The pgTAP suite alone is explicitly insufficient to prove two-session concurrency.

No migration, SQL, source code, or test code was created. No tests/lint/typecheck/build/local Supabase/isolated PostgreSQL/IndexedDB/browser/device execution occurred. No production SQL or data was changed. No `src/domain/`, `src/data/`, `supabase/migrations/`, stores/accounts, `master`, or Vercel changes. F14-04 remains unchanged. Variant sync and portable relink remain disabled. Phase 14 remains **NOT VERIFIED / HOLD**.


## 64. F14-58 — Client-side strict product-variant reference enforcement

**Disposition: CLIENT C1 IMPLEMENTED / TESTS AUTHORED BUT NOT RUN — SERVER P1 BLOCKERS REMAIN.** Full change record: `docs/PHASE-14-F14-58-CLIENT-VARIANT-REFERENCE-ENFORCEMENT.md`.

Changed:
- `src/data/applyStoreChanges.ts`: added required typed mapping for non-null variant IDs in sale/purchase/return lines, stock movements, stock counts, and damages; productVariant parent product mapping is strict; a revision-wide preflight validates store identity, local variant existence, and parent-product equality before the apply loop.
- `src/data/storeHydration.ts`: snapshot hydration now validates variant references in stock movements, stock counts, and damages before its existing IndexedDB write transaction.
- `src/data/applyStoreChanges.test.ts`: authored seven new cases for inventory normalization, same-revision variant dependency ordering, missing mappings, and wrong-parent rejection; existing sale-line test now asserts local variant ID mapping.
- `src/data/storeHydration.test.ts`: authored success, missing-variant per inventory family, and wrong-parent pre-write rejection cases.

The new checks are deliberately scoped to product-variant references; unrelated raw-ID fallback behavior is unchanged. Failed validation throws inside the existing atomic apply transaction and must not advance the cursor.

Tests were authored but not run. No lint/typecheck/build/browser/IndexedDB/device or isolated PostgreSQL execution occurred. No `src/domain/`, Dexie schema, SQL, migrations, production data, stores/accounts, `master`, or Vercel changes. F14-04 remains unchanged. Server mapping CHECK, effective snapshot, and legacy feed backfill P1s remain open; variant sync and portable relink remain disabled. Phase 14 remains **NOT VERIFIED / HOLD**.


## 65. F14-59 — Suspended-cart product-variant identity parity

**Disposition: ADDITIONAL CLIENT REFERENCE FAMILY COVERED — TESTS AUTHORED, NOT RUN.** Full record: `docs/PHASE-14-F14-59-SUSPENDED-CART-VARIANT-IDENTITY.md`.

A follow-up scan found `SuspendedCart.lines` also supports `variantId`, which was omitted from the first variant reference inventory. Before this correction, snapshot hydration translated source-local product IDs but not variant IDs in suspended carts; incremental apply likewise normalized product IDs only, and the F14-58 preflight did not inspect nested cart lines.

Updated:
- `src/data/storeHydration.ts`: translate source-local variant IDs to remote IDs using typed `syncEntityMapping` rows; validate the variant and parent product before writes.
- `src/data/applyStoreChanges.ts`: strict typed mapping for suspended-cart line variant IDs and revision-wide nested-line preflight using the parent cart's store identity.
- `src/data/storeHydration.test.ts`: success and missing source mapping cases.
- `src/data/applyStoreChanges.test.ts`: success and missing mapping/cursor preservation cases.

No `src/domain/`, SQL, migrations, Dexie schema, production data, stores/accounts, `master`, or Vercel changes. Tests/lint/typecheck/build/browser/IndexedDB/device/isolated DB were not run. Server mapping CHECK, effective snapshot, and legacy variant feed backfill P1s remain open. Variant sync and portable relink remain disabled; Phase 14 remains **NOT VERIFIED / HOLD**.


## 66. F14-60 — Live Supabase product-variant mapping, snapshot, and feed repair

**Disposition: LIVE SERVER SCHEMA REPAIR APPLIED / CATALOG VERIFIED — END-TO-END VARIANT SYNC NOT YET VERIFIED.** Full record: `docs/PHASE-14-F14-60-LIVE-SUPABASE-VARIANT-REPAIR.md`.

Applied on the existing `daftar-al-mahall` project (PostgreSQL 17.12), migration `20261210145621_phase14_variant_mapping_snapshot_feed_repair`:
- Replaced the live `sync_entity_mappings_entity_type_check` to add `productVariant` while preserving all previous wire types and refusing unexpected existing values.
- Added a private, RLS-enabled/forced, client-inaccessible durable per-store feed-backfill receipt.
- Ran the one-time backfill under the same `store_sync_state` row lock used by the live Change Feed trigger. All eight stores received receipts; each had zero variants, so no revision or feed event was synthesized.
- Replaced the effective Phase 10 `begin_store_snapshot` with its current durable request-key/tombstone, advisory lock, expiry, base-revision, 100,000-row and authorization behavior intact, adding only the missing `productVariant` union arm.
- Reasserted postgres ownership and anon/PUBLIC-denied, authenticated-allowed EXECUTE ACL on the snapshot function.

Post-change catalog verification: 10 Auth users and 8 stores remain; 0 variants; 8 receipts; 6 existing Change Feed rows and 6 transactions remain; 8 sync-state rows now exist because two stores previously lacked a state row and were initialized at revision zero. Snapshot variant inclusion is present. Snapshot anon EXECUTE is false and authenticated EXECUTE true. The private receipt table has RLS enabled and forced. No critical Supabase issues were returned.

No account/store/business data, sales, purchases, debts, stock, existing feed rows, or cursors were deleted or rewritten. A rollback-only live smoke test invoked the variant-create RPC inside one explicit transaction, verified mapping + Change Feed capture, same-local-ID replay, snapshot request idempotency, and inclusion of the variant in the snapshot. The transaction was rolled back, and post-rollback counts confirmed zero persisted test products, variants, mappings, or snapshot requests. True two-session concurrency, client tests F14-58/F14-59, and full end-to-end regression remain unexecuted. Existing non-critical advisor warnings were not blindly suppressed or bulk-revoked. No master merge, Vercel deployment, or production client activation occurred.

Phase 14 remains **NOT VERIFIED / HOLD** until server/client end-to-end variant sync, retries, and true concurrency acceptance tests pass.


## 67. F14-61 — Day-close Outbox replication and live verification

**Disposition: IMPLEMENTED / LIVE RPC + FEED + SNAPSHOT SMOKE VERIFIED / CI GREEN.** Full evidence: `docs/PHASE-14-F14-61-DAY-CLOSE-OUTBOX-REPLICATION.md`.

Added `day_close.created` to the Outbox event contract and worker. `closeDay()` now writes the local close and event atomically; retries reuse the stored close's original identity/key. The worker validates store/key/arithmetic, calls the existing `apply_day_close_sync_event`, requires the same returned UUID, and skips identity mapping because the server preserves that UUID. Tests cover the producer and worker RPC/ack path.

Added the exact existing source migration `20261209084547_day_close_sync.sql` from the audit-remediation branch to the Phase 14 tree; it was not re-applied to the live project. Live catalog inspection confirmed SECURITY INVOKER, authenticated-only RPC execution, membership checks, forced RLS, membership insert/read policies, and the enabled Change Feed trigger.

A rollback-only live smoke transaction verified RPC create + replay, exactly one Change Feed upsert, and exactly one dayClose snapshot row. The transaction was rolled back; post-rollback test row/feed/request counts were zero.

CI run `48578551535` on `f5ccf45a09eba063840455408eab41275b28218c` passed: 45 files / 387 tests, lint (45 warnings / 0 errors), TypeScript + Vite build, empty-database migration replay, database behavior/tenant isolation, SECURITY DEFINER privilege report, cloud-link concurrency test, and teardown.

F14-61 does not close the remaining F14-49 gaps: operation/audit provenance, employee cloud schema/feed/apply, customer/supplier updates, product-variant update/archive CAS, true two-session variant concurrency, or portable relink reconciliation. The migration source/ledger mismatch from F14-54 remains a release hold; no migration push to live is authorized by this report. Phase 14 remains **NOT VERIFIED / HOLD**.


## 68. F14-69 — Employee cloud-sync readiness audit

**Disposition: LEGACY EMPLOYEE SCHEMA RECOVERED / SERVER SYNC INCOMPLETE / LIVE DDL HELD.** Full evidence: `docs/PHASE-14-F14-69-EMPLOYEE-CLOUD-SYNC-READINESS-AUDIT.md`.

Recovered the earlier Phase 6 employee schema and implementation from its feature branch. Confirmed the old SQL is not a complete cloud-sync release: it lacks trusted atomic payroll RPC workflows, employee feed/snapshot projections, Outbox integration, and cross-device hydration/apply. The migration was not applied to live Supabase. F14-68 also changed local movement identity to distinguish independent identical payments; F14-69 made local reversal retries return the existing reversal for the same reason and reject a changed reason.

## 69. F14-70 — Employee backup and restore integrity

**Disposition: IMPLEMENTED / VALIDATE GREEN / DATABASE-INTEGRATION PENDING.** Full evidence: `docs/PHASE-14-F14-70-EMPLOYEE-BACKUP-RESTORE-INTEGRITY.md`.

Found and fixed a data-loss gap: the portable backup omitted all four existing employee Dexie tables. Backup schema version 3 now exports/restores employee profiles, pay terms, work entries and ledger entries; validation checks same-store references, approved-work accrual linkage, signed ledger deltas and reversal integrity. Version-2 backups remain importable with empty employee collections. Tests cover round-trip restore, cross-store rejection and legacy compatibility. CI run `48590265712`: validate success; database-integration pending at report time.

Employee records remain local-only. Cloud payroll remains blocked until server-authoritative RPCs, grants/RLS, receipts, feed/snapshot, Outbox, hydration/apply and two-device replay tests are implemented. No live employee DDL, merge or deployment occurred.


## 40. F14-71 employee cloud-sync contract

**Status: CONTRACT COMPLETE / IMPLEMENTATION AND LIVE ENABLEMENT STILL BLOCKED.**

Created `docs/PHASE-14-F14-71-EMPLOYEE-CLOUD-SYNC-CONTRACT.md` at commit `60f161fbb6f8f84536a40c6b96c517fce0c69946`.

The contract maps the four existing local employee tables to canonical cloud entities and records all integration surfaces that must change together:
- client entity and event type allowlists;
- server change-capture trigger and trigger installation;
- snapshot materialization;
- client parsing, identity mappings, normalization, hydration, and incremental apply;
- dependency-aware Outbox dispatch and acknowledgement.

It defines server-authoritative command families, stable idempotency/fingerprint semantics, employee-first lock ordering, effective pay-term validation, atomic work approval/accrual, append-only ledger/reversal invariants, owner-only access, FORCE RLS, minimal grants, and a multi-session acceptance matrix.

The audit confirmed the existing feed and snapshot implementations are explicit projections rather than automatic table discovery. Therefore employee tables added without corresponding feed and snapshot changes would be silently absent from restore/pull. The Phase 6 SQL remains reference material only.

No SQL, production schema, user data, or account was changed. No Supabase development branch was created. No merge or deployment occurred.

**Next implementation unit (F14-72): reconcile migration history and design the forward-only employee schema/security migration. Do not apply it to production.**


## 41. F14-72 live/local migration-history reconciliation

**Status: READ-ONLY RECONCILIATION COMPLETE / EMPLOYEE MIGRATION GENERATION HELD.**

Created `docs/PHASE-14-F14-72-MIGRATION-HISTORY-RECONCILIATION.md` at commit `46a584855df90e2d9730f08e0d333ff3ab1f24a7`.

Read-only live Supabase metadata and current branch migration inventory:
- 64 live migration ledger entries;
- 55 local SQL migration files;
- 54 migration names match between the two sets;
- 40 same-name entries also share the same version identifier;
- 14 same-name entries have different version identifiers; prior F14-64 source comparison found their bodies equivalent after whitespace normalization;
- 10 live-only migration names and one local-only file remain to be represented/reconciled in canonical history.

The current local-only file is `202612080018_product_variants_canonical_foundation.sql`; product-variant catalog effects already exist live, so replay is prohibited. The live-only set includes `expiry_lot_sync`; preserve its historical live body and the later live repair rather than copying the known mismatching candidate.

The live schema also confirms no employee tables and confirms that the existing `sync_entity_mappings.entity_type` and `sync_event_receipts.entity_type` constraints do not yet include employee entities.

The latest live migration version is `20261210160206`. No new version was invented: Supabase CLI must generate the next migration in the checked-out project workspace after canonical history is reconciled. No SQL was executed and no production data/schema was changed.

**Next: recover/reconcile the canonical migration history in the actual CLI workspace, then generate and review the employee schema/security migration.**


## 42. F14-73 employee client snapshot and feed support

**Status: CLIENT READ/APPLY SUPPORT COMPLETE / SERVER EMPLOYEE SYNC NOT ENABLED.**

Created `docs/PHASE-14-F14-73-EMPLOYEE-CLIENT-SNAPSHOT-FEED.md` at commit `943b350defcd01e96fc6ebadf98c3f18a99b0d9c`.

Implemented client support for employee, pay-term, work-entry, and ledger-entry entity types across:
- local sync entity types and change-feed parser allowlist;
- atomic snapshot hydration, identity mapping, employee relationship validation, and cursor persistence;
- incremental feed routing, remote-to-local reference normalization, validation, and atomic cursor application.

The new validation covers same-store ownership, pay-term effective dates and overlap, work-to-pay-term links, approval-to-accrual consistency, ledger signed deltas, reversal parity and uniqueness. The explicit cloud column `reversed_by_ledger_entry_id` maps to the existing local `reversedByEntryId` field; the old Phase 6 foreign-key definition is not reused.

Tests include reverse arrival order, missing references, cross-employee pay-term mismatch, snapshot restore, and reversal mapping.

GitHub Actions run `48592380222` for commit `446b63b9b12aebacd60dd3068f15b7c04bd62fe9` passed its validate job: 46 test files and 405 tests passed, lint reported 44 warnings and 0 errors, and the production build succeeded. Its database-integration job was still running when recorded.

No SQL, production schema, or business data changed. No Supabase development branch, merge, master update, or deployment occurred. Employee cloud sync remains disabled until the server schema, RPCs, receipts, feed capture, snapshot projection, and Outbox dispatch are implemented and validated.

**Next: employee server schema/RPC migration, but only after canonical migration history is repaired and a Supabase CLI-generated migration version is available.**


## 43. F14-74 employee Outbox producer and dispatcher readiness

**Status: READ-ONLY AUDIT COMPLETE / NO EMPLOYEE EVENTS ENQUEUED.**

Created `docs/PHASE-14-F14-74-EMPLOYEE-OUTBOX-READINESS-AUDIT.md` at commit `683b69f285a8087da4b8da16c19973fd8173d9f7`.

Confirmed that all employee domain mutations in `src/domain/employeeLedger.ts` currently write only to Dexie and do not atomically enqueue Outbox events. The worker has no employee event allowlist, dependency extraction, or RPC dispatch. Importantly, `processStoreSync()` blocks feed download while any non-conflict Outbox event remains; therefore queueing an unsupported employee event before the server dispatcher exists would block normal sync for that store.

Recorded the command-level event families, local transaction table scopes, dependency ordering, durable RPC result/mapping requirements, and ten acceptance tests. No employee event type or producer was enabled, intentionally avoiding stranded queue records.

### F14-73 CI completion correction

GitHub Actions run `48592645733` for `774880105f9bbe5d890b96b1a2264057fce6d696` completed successfully:
- `validate`: success;
- `database-integration`: success.

The run includes the employee snapshot/feed client tests. This closes the earlier pending database-integration status recorded in the F14-73 report.

No SQL, production data, merge, or deployment occurred. Employee cloud sync remains disabled.

**Next: establish a canonical Supabase CLI migration workspace, reconcile live/local migration history there, then generate and review the employee schema/receipt/RPC migration before adding any client event producers.**


## 44. F14-79 — Employee pay-term closure integrity

**Status: IMPLEMENTED / AUTOMATED TESTS ADDED / CI VALIDATION PENDING.**

Created `docs/PHASE-14-F14-79-EMPLOYEE-PAY-TERM-CLOSURE-INTEGRITY.md`.

Hardened `closePayTerm()` so date validation, overlap checks, later-work validation, and the final update occur inside one Dexie read-write transaction. Invalid calendar dates, overlapping effective agreements, and closure before already-recorded work are rejected without changing the agreement. Added three focused tests for these invariants.

This is a repository-only local-domain correction. It does not enable employee Outbox events or claim employee cloud sync is complete. The server-authoritative employee sync slice remains a separate, not-yet-implemented release gate. No SQL, live database, business data, or deployment was changed.

**Next:** validate this change in CI, then continue the open Phase 14 acceptance gates without enabling unsupported employee events.


## 45. F14-80 — Variant concurrency and recovery acceptance package

**Status: ACCEPTANCE PACKAGE DOCUMENTED / EXISTING FAIL-CLOSED GUARD PRESERVED / EXECUTION DEFERRED.**

Created `docs/PHASE-14-F14-80-VARIANT-CONCURRENCY-RECOVERY-ACCEPTANCE.md`.

- Reconfirmed that `productVariant.updated` and `productVariant.archived` must fail closed before RPC dispatch. Existing worker tests assert both events become durable business conflicts and that no RPC is called.
- Documented why the current variant maintenance RPC's row lock is insufficient: it neither compares an expected base/version nor persists a durable request fingerprint/result.
- Defined the server-side compare-and-swap, idempotency receipt, authorization, archive stock guard, and change-feed contract required before re-enabling either event.
- Specified an isolated PostgreSQL harness using two independent connections and deterministic barriers, including same-key replay/mismatch, last-unit sale, sale/purchase, adjustment/sale, debt payment races, reversed lock order, variant stock, future variant CAS, lease reclaim, and adjacent feed revisions.
- Mapped the existing client test surfaces for Outbox recovery, lost-response replay, dependency resume, strict variant references, atomic cursor application, and same-device recovery. Added explicit crash/fault points and ledger reconciliation assertions.
- Preserved all guardrails: no `src/domain/`, SQL/migration, Supabase, production data, store/account, `master`, or Vercel changes. Employee cloud sync and variant update/archive dispatch remain disabled.

No tests, lint, typecheck, build, browser/IndexedDB, isolated PostgreSQL, or device execution was performed. The two-session harness is specified but not implemented or executed; this package is not evidence of concurrency success. Phase 14 remains **NOT VERIFIED / HOLD**.


## 46. F14-81 — Client sync interleaving and recovery fault tests

**Status: TEST CASES AUTHORED / EXECUTION DEFERRED / SERVER TWO-SESSION PROOF STILL OPEN.**

Added focused cases without changing `src/domain/`, production code paths, SQL, or database state:

- `src/data/syncOutbox.test.ts`: concurrently request two one-event claims for the same store and assert each Outbox row has exactly one active owner/token. This covers concurrent local worker claims in IndexedDB; it is **not** a PostgreSQL/server-session concurrency test.
- `src/data/applyStoreChanges.test.ts`: stage a valid product update, then fail while assembling a later sale-line patch whose mapped parent sale is absent; assert Dexie rolls back the earlier product write and leaves the feed cursor unchanged.
- `src/data/applyStoreChanges.test.ts`: replay an already-applied revision and assert it is a no-op without duplicate rows or mappings and without changing the cursor.
- Existing focused coverage remains in place for lost RPC response with exact event-key/payload replay, stale lease fencing, idempotency-key payload mismatch, durable conflict preservation, same-device restore, and feed download pagination.

### Explicit remaining server-side gap

The repository currently has no independent PostgreSQL connection/test harness or fixture lifecycle for deterministic two-session schedules. The new local IndexedDB claim test must not be represented as proof of database row-locking or financial concurrency. Sale-last-unit, concurrent debt payment, sale-vs-purchase/adjustment, reversed lock ordering, and server-side same-key receipt races remain release gates. They require an isolated disposable PostgreSQL target, two separately authenticated sessions/connections, deterministic barriers, and verified rollback/cleanup. Do not substitute a single-transaction pgTAP test or mocked RPC for that proof.

### Scope and execution

No test command, lint, typecheck, build, browser, IndexedDB, PostgreSQL, or device run was performed. No production RPC/migration or client dispatch guard was changed. Product-variant update/archive remains zero-RPC fail-closed; employee cloud sync remains disabled. No `src/domain/`, SQL/migration, Supabase, production data, store/account, `master`, or Vercel changes occurred. Phase 14 remains **NOT VERIFIED / HOLD**.


## 47. F14-82 — Two-session runner scaffold and phase handoff

**Status: SAFE LOCAL RUNNER SCAFFOLD ADDED / SCENARIO SUITE AND SERVER PROOF STILL OPEN.**

Added `scripts/phase14/run-two-session.sh` and its usage/safety contract in `scripts/phase14/README.md`.

- The runner launches two separate `psql` processes, hence two independent PostgreSQL connections.
- It requires an explicitly supplied `PHASE14_TEST_DATABASE_URL`, refuses database names outside the `phase14_test_*` namespace, and refuses non-local server addresses.
- It does not create, migrate, truncate, or drop databases and does not read application/Supabase environment variables.
- It accepts two SQL session scripts so future schedules can coordinate with bounded database-side barriers.
- The fixture lifecycle, JWT/authenticated-role setup, scenario SQL, assertion collection, and reconciliation output are **not yet implemented**. Runner completion alone is not a concurrency pass.

**Phase 14 disposition: AUTHORING SCAFFOLD IN PLACE / NOT VERIFIED / RELEASE HOLD.** The following remain explicit end-of-phase validation gates: implement and run all independent-session schedules on a disposable local PostgreSQL database; complete server-side employee schema/RPC/receipt/feed/snapshot/Outbox integration; implement and prove variant compare-and-swap plus durable idempotency before reconsidering the zero-RPC guard; run focused and full client validation; complete two-device recovery acceptance. No claim of phase closure or release readiness is made.

No `src/domain/`, SQL/migration, Supabase, production data, account/store, `master`, or Vercel changes were made in this unit. No test, lint, typecheck, build, database, or browser execution was performed.

**Phase 15 handoff:** initial repository review is recorded in `docs/PHASE-15-ACCOUNT-ACCESS-ACTIVATION-AUDIT.md`. Continue with a focused security and lifecycle review before changing entitlement behavior.


## 48. F14-83 — Activation redemption independent-session scenario authored

**Status: ONE REAL SERVER RPC RACE SCENARIO AUTHORED / NOT EXECUTED.**

Added two separate psql schedules and a wrapper:
- `scripts/phase14/schedules/activation-redemption-session-a.sql`
- `scripts/phase14/schedules/activation-redemption-session-b.sql`
- `scripts/phase14/run-activation-redemption-race.sh`

Both independent sessions use different pre-created eligible Auth users and the same active single-use activation code, then call the existing `public.redeem_activation_code(text)` RPC. The wrapper asserts exactly one success and one expected rejection, and reconciles `activation_codes.redeemed_count = 1` with exactly one durable `activation_code_redemptions` row.

This scenario exercises the existing `FOR UPDATE` activation-code row lock. It requires a disposable local database with migrations applied, two eligible pre-created users, and a fresh single-use activation code. It does not seed or clean up fixtures, and it has not been executed.

**Phase 14 remains NOT VERIFIED / HOLD.** This adds only the activation-code race. Financial two-session schedules (last-unit sale, concurrent debt payments, sale-vs-purchase/adjustment, idempotency-key collision and receipt replay) are still absent. Employee server schema/RPC/receipt/mapping/feed/snapshot/Outbox integration is incomplete. Product-variant compare-and-swap and durable request idempotency are incomplete, so the zero-RPC variant guard remains mandatory. No phase-closure claim is made.

No `src/domain/`, SQL/migration source, production DB, account/store data, `master`, or Vercel change was made. No tests, shell scripts, PostgreSQL, lint, typecheck, build, or browser execution was performed.


## 49. F14-84 — Financial two-session schedules authored; adapters remain open

**Status: THREE SCENARIO PAIRS ADDED / FAIL-CLOSED ADAPTER PLACEHOLDERS / NOT EXECUTABLE YET.**

Added A/B SQL schedule files for:
- last-unit sale with negative stock disabled;
- two concurrent payments against one debt;
- sale versus purchase/settlement against the same product and supplier ledger.

Each file checks for the explicit test-only adapter `public.phase14_test_run_session(text,text)` and exits with code 78 before any business operation if it is absent. This is intentional: the actual financial RPC signatures and server-side idempotency contracts have not yet been verified, so the schedules do not guess or call invented production RPCs.

The acceptance contract, fixtures, overlap barriers, expected outcomes, and reconciliation fields are described in `scripts/phase14/FINANCIAL-TWO-SESSION-SCENARIOS.md`. The adapter must call the real existing business RPCs and collect real SQLSTATE/receipt/ledger evidence; it must not simulate business logic. Until that adapter and fixture lifecycle exist, these files are schedule contracts, not runnable tests.

No role-policy enforcement change or admin-recovery SQL was made. See `docs/PHASE-15-ROLE-AND-ADMIN-RECOVERY-SECURITY.md` for the current authorization facts and remaining release gates. Phase 14 remains NOT VERIFIED / HOLD.


## 50. F14-85 — Financial scenario launcher and adapter boundary

**Status: GUARDED LAUNCHER ADDED / SERVER BUSINESS ADAPTER NOT IMPLEMENTED / NOT EXECUTED.**

Added `scripts/phase14/run-financial-two-session.sh`, selecting the last-unit-sale, concurrent-debt-payment, or sale-vs-purchase/settlement A/B schedule and delegating to the local-only two-session runner. The underlying runner enforces a local `phase14_test_*` database name and refuses remote PostgreSQL hosts.

The three SQL pairs still require `public.phase14_test_run_session(text,text)`. This function is not present in the reviewed migrations. The repository evidence available in this branch does not establish the real server RPC signatures, durable receipt schema, or server-side financial ledger tables for the requested operations. The client Dexie Outbox is not a substitute. Therefore no fake function, guessed RPC call, or simulated ledger reconciliation was introduced. The schedule exits before business writes if the adapter is absent.

Added a detailed adapter prerequisite to `scripts/phase14/FINANCIAL-TWO-SESSION-SCENARIOS.md`. To implement the adapter safely, first inspect the complete final isolated PostgreSQL schema and bind each scenario to the actual server RPCs, idempotency keys, receipt records, and financial tables. Phase 14 remains NOT VERIFIED / HOLD.


## 51. F14-86 — Financial RPC and durable receipt contracts extracted

**Status: SOURCE CONTRACTS VERIFIED / READ-ONLY INSPECTOR AUTHORED / TEST ADAPTER STILL OPEN / NOT EXECUTED.**

Repository-only inspection corrected the previous F14-85 assumption that financial server RPC contracts were not available. Confirmed from migrations and cross-checked against `src/data/syncWorker.ts`:
- `apply_sale_sync_event(...)` delegates to `post_sale(...)`; `apply_purchase_sync_event(...)` delegates to `post_purchase(...)`.
- `apply_payment_sync_event(...)` is the sync wrapper for `post_payment(...)`, including stable payment/allocation identity mapping.
- `operation_requests` is the durable idempotency/operation receipt (unique store + key, request hash, status, result ID); `sync_entity_mappings` preserves local-to-remote IDs. No separate cloud receipt table exists in the reviewed migrations.
- The relevant reconciliation ledger is sales/purchases/payments, their lines/allocations, debts, stock movements, cash movements/accounts, and audit logs.

Added `scripts/phase14/FINANCIAL-RPC-CONTRACT-INVENTORY.md` and read-only `scripts/phase14/inspect-financial-rpc-contracts.sql`. Updated the scenario document with the exact RPC map and a correction: sale-vs-purchase-plus-supplier-settlement currently specifies three operations but only two session scripts, so its concurrency sequencing must be decided before adapter implementation.

**Not implemented:** `public.phase14_test_run_session(text,text)`. The A/B schedule files do not yet define fixture IDs, two authenticated identities, mappings, deterministic barrier/coordinator, or how the third supplier-settlement operation participates. The adapter must remain unimplemented until that fixture protocol is explicit; this is a known missing test harness contract, not missing production RPC knowledge. The helper belongs only in test setup SQL, never a production migration.

No `src/domain/`, application code, migration, database, production data, `master`, merge, or Vercel deployment changed. The catalog inspector was authored but not executed; no tests, build, or database session ran. Phase 14 remains **NOT VERIFIED / HOLD**.


## 52. F14-87 — Test-only financial adapter, fixtures, committed barrier, and reconciliation authored

**Status: ADAPTER AND FIXTURE SQL AUTHORED / NOT INSTALLED OR EXECUTED / PHASE 14 NOT VERIFIED.**

Implemented under `scripts/phase14/`:
- `install-test-adapter.sql`: creates test-only `phase14_test` fixture/arrival/result tables plus `public.phase14_test_arrive(text,text)`, `public.phase14_test_run_session(text,text)`, and `public.phase14_test_assert_scenario(text)`. It refuses non-local databases not named with the `phase14_test_*` prefix. This is a test harness file, not a Supabase production migration.
- `prepare-fixtures.sql`: provisions three PHASE14-labelled stores, owner/manager memberships, products, customer debt, supplier, and cash opening balances. It requires two distinct Auth user IDs already present in the isolated local `auth.users`; it neither creates identities nor deletes existing rows.
- `assert-financial-scenario.sql`: invokes post-run reconciliation.
- All six A/B schedules now commit an arrival marker in a separate statement before entering the adapter. The adapter waits for two distinct backend PIDs with a 30-second bound, then dispatches the real sync wrappers.
- `run-financial-two-session.sh` now runs the assertion entrypoint after both session processes exit successfully.

Scenario behavior:
1. Last-unit sale: both sessions submit distinct cash sales against one unit; expected one commit and one rejection.
2. Concurrent customer debt payments: both sessions submit 70 against one 100 debt; expected one commit, one rejection, 30 remaining.
3. Sale versus purchase: sale and purchase race against the same product; after purchase returns its mapped supplier debt, the purchase session submits supplier settlement sequentially. Expected final quantity 6 and cash balance 950.

The reconciliation checks durable operation requests, local/remote mappings, business documents, debt/allocation rows, stock/cash movements, audit rows, and balances.

No `src/domain/`, application source, production migration, database, account/store data, `master`, merge, or Vercel deployment changed. No SQL, shell script, test, build, or browser execution was performed. The authored harness must be reviewed and then run only at the final verification stage against a fresh disposable local database. Phase 14 remains **NOT VERIFIED / HOLD**.


## 53. F14-88 — Employee sync and variant mutation release gates reconciled

**Status: SOURCE AUDIT AND RELEASE CONTRACT RECORDED / NO UNSAFE SYNC ENABLEMENT / NOT VERIFIED.**

### Employee synchronization

A repository-wide migration inventory on this branch contains no employee-specific cloud synchronization migration or employee RPC for employee, pay-term, work-entry, or employee-ledger replication. The local Dexie schema and entity-type vocabulary include employee entities, but the sync event union and SUPPORTED_EVENTS do not include employee mutations, and the worker has no employee dispatch branch. The F14-79 local pay-term closure integrity work therefore remains local-only; it is not evidence of cloud payroll synchronization.

The employee cloud slice remains blocked until a separately reviewed implementation supplies, together: tenant/role authorization; atomic employee/pay-term/work-entry/ledger RPCs; stable operation keys and durable request receipts; local-to-remote identity mappings; dependency ordering; change-feed and snapshot hydration support; Outbox event creation and worker dispatch; conflict/replay behavior; and focused isolated tests. Do not add event names or a permissive dispatch branch alone, because that would create a partially synchronized payroll ledger.

### Product variant update/archive

productVariant.created has a worker path, but update/archive are explicitly rejected with product_variant_concurrency_guard_required before RPC invocation. The current 202612090012_product_variant_maintenance.sql update/archive functions enforce active membership and owner/manager role, lock the target row, and enforce zero quantity/value before archive. They do not accept an expected base/version, persist a request fingerprint/receipt, or return a replay-stable prior result. Later variant foundation/create/mapping/feed repairs do not supply the missing update/archive compare-and-swap contract. Keep the zero-RPC guard and its tests unchanged.

Re-enablement requires a reviewed server transaction that checks active owner/manager membership, validates the event key and canonical payload hash, locks and tenant-checks the variant, compares a versioned expected editable state, rejects stale bases without mutation, returns the original result on same-key/same-payload replay, rejects same-key/different-payload reuse, preserves stock and parent identity, enforces zero-stock archive, and records audit/feed effects atomically. This requires a separately approved migration in a later release stage; none is authored or applied here.

### F14-87 harness status

The F14-87 financial adapter, fixtures, A/B schedules, and reconciliation SQL are authored only. They remain uninstalled and unexecuted. No assertion is upgraded to PASS based on source inspection or Git commits.

### Disposition

F14-88 closes the source-level reconciliation and records the exact remaining implementation contracts; it does not close Phase 14. Employee cloud synchronization, variant update/archive CAS + durable replay, execution of all focused and full tests, isolated two-session proof, and two-device recovery acceptance remain release gates. No src/domain/, production migration/database, production data, master, or Vercel deployment was changed. No SQL, tests, build, lint, typecheck, or browser execution was performed.


## 54. F14-89 — Employee sync and variant CAS target designs; Phase 15 catalog coverage expanded

**Status: DESIGN AND READ-ONLY INVENTORY AUTHORED / NO SYNC ENABLEMENT / NOT VERIFIED.**

### Phase 15 authorization inventory
- Added `docs/PHASE-15-STATIC-AUTHORIZATION-SURFACE-INVENTORY.md` with the reviewed migration-level findings, minimum role intent, and exact closure evidence.
- Expanded `scripts/phase15/inspect-authorization-surface.sql` to report effective table privileges, RLS/force-RLS gaps, sequence privileges, storage buckets, view security options, and default privileges in addition to policies and SECURITY DEFINER definitions.
- Reworked `scripts/phase15/role-matrix-assertions.sql` to discover actual function overload signatures from pg_proc instead of relying on guessed function signatures; added explicit positive/negative identity test cases.
- Static source review is not a complete RLS/RPC/storage certification. The catalog inspector remains unexecuted; Phase 15 remains open pending final-schema review and separate authenticated identity tests.

### Employee cloud synchronization design
- Added `docs/PHASE-14-EMPLOYEE-CLOUD-SYNC-DESIGN.md`.
- Defines employee, pay-term, work-entry and append-only ledger events; atomic RPC boundaries; receipt/hash and mapping contracts; Outbox dependencies; change-feed/snapshot hydration; conflicts, reversals, role gates and acceptance cases.
- No employee RPC, server table, mapping constraint, worker dispatch, or production migration was added. Local employee/payroll remains local-only.

### Product variant CAS design
- Added `docs/PHASE-14-PRODUCT-VARIANT-CAS-DESIGN.md`.
- Defines a monotonic server revision, expected-base comparison, receipt-aware update/archive RPCs, stale-base and idempotency-conflict behavior, mapping/feed ordering and rollout sequence.
- The existing zero-RPC guard remains mandatory. No CAS migration or worker enablement was implemented.

**Disposition:** F14-89 closes design documentation only. Phase 14 and Phase 15 remain NOT VERIFIED / HOLD. No `src/domain/`, migration, database, production data, `master`, merge, or Vercel deployment was changed. No SQL, tests, build, lint, typecheck, or browser execution was performed.


## 55. F14-90 — Unified sync contract, server implementation packet and RPC classification

**Status: CONTRACTS CONSOLIDATED / IMPLEMENTATION BLUEPRINT READY / SOURCE RPC FAMILIES CLASSIFIED / NO ENABLEMENT OR RUNTIME VERIFICATION.**

### Unified synchronization contract
- Added `docs/PHASE-14-UNIFIED-SYNC-AND-SERVER-IMPLEMENTATION-PACKET.md`.
- Reconciled the actual receipt architecture: financial operations use `operation_requests`; catalog and product-variant create use `sync_event_receipts`; `sync_entity_mappings` preserves local/remote identity. These are not silently merged or double-written.
- Defined one logical receipt envelope and one retry/claim/ack/feed/snapshot contract while preserving each existing authoritative physical receipt store.
- Specified tenant isolation, server-computed canonical hashes, same-key replay/collision behavior, atomic mutation/receipt/mapping/audit/feed boundaries, dependency ordering and response validation.
- The packet contains ordered server execution work for employee/payroll tables/RPCs/mappings/feed/snapshot/Outbox integration and variant revision/CAS/receipt-aware update/archive RPCs.

### Phase 14 safety disposition
- Employee cloud sync remains unimplemented and undispatched. No employee event names, worker branch, mapping allow-list change, server table or RPC was enabled.
- Variant update/archive remain guarded before RPC. No revision column or CAS RPC was added; the zero-RPC guard was not removed.
- F14-87 two-session harness remains authored only and unexecuted.
- No migration, `src/domain/`, production database/data, `master`, merge or Vercel deployment changed.

### Phase 15 RPC classification
- Added `docs/PHASE-15-RPC-AUTHORIZATION-CLASSIFICATION.md` covering account/bootstrap, app-admin, atomic business, delegated sync, catalog/variant and snapshot/feed RPC families.
- Reworked `scripts/phase15/role-matrix-assertions.sql` to report all public authenticated/anon-executable function overloads against the source classification and separately surface unknown RPCs.
- Confirmed role distinctions: sale allows cashier; purchase, expenses, returns, cancellations, stock/cash adjustments and variant/catalog maintenance are owner/manager; customer collection permits cashier while supplier settlement does not; app-admin RPCs are separately guarded by `app_admins`.
- Explicit caution remains for membership-only day-close and snapshot/feed paths: cashier exposure and role-safe data projections need independent identity tests and product approval.

**Disposition:** F14-90 closes the consolidated design/blueprint and source-level RPC classification work only. Phase 14 remains NOT VERIFIED / HOLD until employee and variant server implementation and isolated concurrency/recovery tests exist. Phase 15 remains NOT VERIFIED / HOLD until final-schema catalog, RLS/storage and independent identity tests are executed and reviewed. No SQL, tests, build, lint, typecheck, browser/device trial or deployment was run.
