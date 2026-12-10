# F14-10 — Concurrent RPC idempotency test plan

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Design baseline:** F14-09 commit `c98565818a9027ecb9393ccfffb0d4e57f70fcbe`  
**Purpose:** Define isolated, repeatable PostgreSQL/Supabase tests for same-key RPC concurrency, payload mismatch, commit/response-loss replay, financial/inventory effect uniqueness, and the partial `productVariant.created` path.

**Status:** Plan only. No SQL, application source, production database, or live test database was changed or exercised.

## 1. Safety and environment prerequisites

Run this plan only after a separately approved test window, in a disposable local PostgreSQL/Supabase stack or throwaway project with no production credentials or copied production customer data.

- Use two genuinely independent database sessions/connections (Session A and Session B), authenticated as the same test store user unless a test explicitly varies authorization.
- Seed isolated test store, cash account, products, variants, customer, supplier, invoices/debts, and starting balances. Record all baseline IDs and quantities.
- Use fresh unique store-scoped idempotency keys per test. Reuse a key only where the scenario explicitly tests replay or payload mismatch.
- Capture SQLSTATE, returned result IDs, operation-request/catalog-receipt rows, sync-entity mappings, stock/cash/debt balances, ledger movements, audit rows, and store revision/change-feed entries.
- Coordinate sessions with a test harness barrier (or test-only controlled pause point) after request admission/receipt insertion and before the business effect/commit. Do not add production sleeps, advisory-lock behavior, or debug branches to deployed functions.
- Apply a strict timeout to every test. On timeout, capture both sessions' activity/locks before cleanup.
- Roll back or destroy the disposable environment after each scenario; never clean up by deleting or resetting real store records.

## 2. Expected idempotency contract

For RPCs classified receipt-backed in F14-09:

1. Same store + same key + same canonical request payload: exactly one logical business operation; concurrent callers converge on the same stable result ID/result.
2. Same store + same key + different request payload: one payload may win; the other must receive a deterministic key-reuse error. No second business effect is allowed.
3. Different stores + same key: keys must not collide across stores; each store's isolated operation may complete independently, subject to normal authorization.
4. A committed operation whose response is lost: retrying the exact same key and payload must return the original result without repeating effects.
5. A failed/rolled-back operation: no completed receipt or partial financial/inventory effect may remain; a later exact retry may execute once.
6. Client retry must preserve event ID, idempotency key, and canonical payload. Do not mint a new key to work around an ambiguous result.

A successful RPC response alone is not sufficient evidence. Assertions must inspect durable database effects and receipt state.

## 3. Scenario matrix

### F10-01 — Two sessions, same key and same payload

**Coverage:** receipt-backed RPC families: sale, purchase, payment, expense, cash adjustment/withdrawal, sale/purchase return, cancellation, inventory damage/count, catalog events, cash opening, and opening debt. Run a parameterized case per concrete RPC/wrapper path rather than assuming one family proves all others.

**Inputs**
- Identical store ID, authenticated actor, idempotency key, operation type, and semantically identical canonical payload in A and B.
- For operations with arrays (invoice lines or debt allocations), send identical ordered arrays and IDs.

**Interleaving**
1. A starts and reaches the test barrier after it has claimed/inserted the request receipt, before final business completion.
2. B submits the exact same request while A is paused.
3. Release A; wait for both calls to settle.
4. Repeat with reversed session order and with B arriving just before A's commit boundary.

**Expected**
- One logical invoice/payment/return/cash/stock/debt operation only.
- Both callers return the same stable result identity (or B receives the documented in-progress/replay response followed by the same result; document exact RPC contract).
- One completed request/receipt for the store/key, with the expected request hash.
- No duplicate invoice lines, allocations, movements, audit entries, mappings, or change-feed revision.
- No unexplained residual `processing` receipt after both calls finish.

### F10-02 — Two sessions, same key but different payloads

**Inputs**
- Same store and idempotency key; alter exactly one meaningful field between A and B (e.g. amount, product quantity, customer/debt allocation, date, or note if that field is part of the request fingerprint).
- Keep all unrelated fields identical.

**Interleaving**
1. Pause A after its request has been admitted.
2. Submit B with changed payload.
3. Release A and record both outcomes.
4. Repeat with B admitted first.

**Expected**
- Exactly one payload fingerprint is bound to the key.
- The losing request receives the documented deterministic key-reuse error (e.g. `idempotency_key_reused_with_different_payload` or RPC-specific equivalent).
- No mixed payload, second invoice/movement, balance delta, mapping, or revision.
- Receipt hash and result correspond to the winning request only.
- If both payloads can commit, classify the RPC unsafe and block automatic replay pending an independently reviewed server fix.

### F10-03 — Server commits, response is deliberately dropped, exact replay

**Inputs**
- One valid event and stable event ID/key/payload.
- Test proxy or RPC harness capable of dropping the response after the database transaction commits. Do not simulate this by rolling back the database transaction.

**Interleaving**
1. A submits the RPC.
2. Allow server transaction to commit fully.
3. Drop the response before the client receives it; record the client-side network error.
4. Replay from B (or the same worker after lease recovery) with the exact same key and payload.
5. Inspect the original and replay responses plus durable state.

**Expected**
- Replay returns the original result ID/result.
- No second business row or stock/cash/debt effect.
- Exactly one receipt and one logical audit/change-feed effect.
- The client Outbox retains the original event identity/key/payload until it receives a successful replay response and acknowledges it.

### F10-04 — Financial and inventory effect uniqueness

Run F10-01 and F10-03 against representative high-impact operation paths, using isolated fixtures and explicit before/after snapshots.

| Operation | Must remain single |
|---|---|
| Cash sale / credit sale | Sale header, lines, stock deductions, debt, cash receipt, audit/revision |
| Purchase | Purchase header, lines, stock additions, supplier debt/cash payment, audit/revision |
| Debt payment | Payment, each allocation, debt remaining amount, cash movement |
| Sale return | Return header/lines, stock restoration, debt/cash settlement |
| Purchase return | Return header/lines, stock deduction, supplier debt/cash settlement |
| Sale/purchase cancellation | Cancellation record, reversed movements, debt/cash adjustments, stock restoration |
| Inventory damage / stock count | One adjustment/count record and one stock delta per target |
| Expense / withdrawal / cash adjustment | One movement and one cash-balance delta |

For every case assert:
- Opening balance + all committed movements = final balance.
- Stock before + additions − sales − damage ± returns/count corrections = final stock.
- Debt before + credit − payments ± returns/cancellations = final remaining debt.
- Each movement references one originating operation and carries the expected idempotency identity.
- Exactly one store revision/change-feed representation for the logical operation.
- No negative/duplicate allocations or repeated line-level effects.

Do not change accounting formulas to make tests pass. A mismatch is a failure to investigate.

### F10-05 — Dedicated `productVariant.created` partial-protection tests

This event is explicitly **PARTIAL** in F14-09: the wrapper can return an existing local-entity mapping, but it does not establish a full request-receipt fingerprint contract.

Run three distinct cases:

**A. Concurrent first create**
- A and B submit the same store + local variant ID + event key + identical parent product and variant data at the same time.
- Expected safe outcome: one remote variant and one stable mapping; second caller returns the same remote ID or a documented deterministic conflict. No duplicate variant, stock movement, or revision.
- Any unique violation that leaves an ambiguous mapping or duplicate side effect is a failure.

**B. Sequential replay**
- Complete create once, then replay same local variant ID/key/payload.
- Expected: same remote variant ID and no second row/effect.

**C. Same local ID/key, changed payload**
- Complete or pause the first create; submit a second request with changed name/barcode/price/parent or other fingerprint-relevant field.
- Expected target contract: deterministic key/payload mismatch rejection and no mutation of the first remote variant. If current code silently returns the mapping without comparing payload, record this as a confirmed gap (not a passing idempotency test).

Also test same local variant ID with a different event key, and same event key with a different local variant ID, to establish the actual uniqueness boundaries and ensure no cross-entity aliasing.

### F10-06 — Rollback and retry after pre-commit failure

For each wrapper that calls a base RPC then writes entity mappings:
1. Inject a controlled failure at the mapping stage before transaction commit.
2. Assert the base business operation, receipt, mappings, movements, and revision all roll back together.
3. Retry exact same key/payload without injection.
4. Assert one completed operation and consistent mapping/result.

This confirms wrapper + base RPC atomicity, rather than merely observing duplicate suppression after success.

### F10-07 — Store scope and authorization boundary

- Use the same key in two disposable stores and assert independent store-scoped receipts and results.
- Attempt cross-store references in the payload and assert rejection before any business effect.
- Verify unauthenticated and unauthorized actors cannot create, replay, or inspect another store's operation result.
- Do not treat store-scoped uniqueness as a substitute for authorization.

## 4. Evidence template per run

Record one row per RPC and scenario:

| Field | Recorded value |
|---|---|
| Scenario ID / RPC name | |
| Migration/function version | |
| Store fixture ID (test-only) | |
| Session A/B request start and barrier order | |
| Event ID / idempotency key | |
| Canonical payload fingerprint A/B | |
| SQLSTATE and returned result IDs | |
| Receipt row before/after | |
| Mapping rows before/after | |
| Business rows / movement counts before/after | |
| Stock, cash, debt balances before/after | |
| Store revision/change-feed before/after | |
| Pass/fail and evidence reference | |

Never include production secrets or real customer data in the evidence artifact.

## 5. Pass/fail rules

A path passes only when all applicable assertions hold:
- Same-key same-payload concurrency produces one effect and stable replay result.
- Same-key different-payload is rejected deterministically without a second effect.
- Commit/response-loss replay returns the original result without duplicating any effect.
- Failure before commit leaves no partial business or receipt state.
- Wrapper mapping and base operation commit or roll back atomically.
- Store scope and authorization are preserved.

Mark **PARTIAL / NOT PROVEN** if any concurrency interleaving was not exercised, result replay was not checked, or only client behavior was observed. Mark **UNSAFE** if duplicate effects, mixed payloads, inconsistent mappings, or ambiguous committed outcomes occur.

## 6. Required outcomes from F14-09 carried forward

- Keep `productVariant.updated` and `productVariant.archived` blocked by the existing F14-04 worker guard. Do not call their maintenance RPCs from the client.
- Do not upgrade `productVariant.created` from PARTIAL until concurrent-first-create, sequential replay, and same-key/different-payload cases pass with a durable server-side contract.
- Review whether product update/archive `baseEntity` must be included in the catalog receipt fingerprint; test the same event key with altered base snapshot metadata before changing that contract.
- Do not claim exactly-once delivery. The practical target is at-least-once client replay plus proven server-side single logical effect per store-scoped key.

## 7. Execution order and approvals

1. Approve disposable environment and fixture strategy.
2. Map each worker event to its exact deployed RPC signature and migration version.
3. Execute F10-01/F10-02 for every receipt-backed RPC family.
4. Execute F10-03/F10-04 for financial and inventory critical paths.
5. Execute F10-05 for variant creation.
6. Execute F10-06 rollback tests and F10-07 store/authorization tests.
7. Publish results and unresolved gaps; only then prepare a separate proposal for any SQL migration or worker change.

**No implementation change is authorized by this plan.** Any SQL/CAS/receipt changes require a separate review and explicit approval.

## 8. Current non-execution declaration

This artifact is a test design only. No tests, lint, typecheck, build, database sessions, local Supabase startup, SQL migration, production query, merge, master update, or Vercel deployment was performed. The existing F14-04 guard, production database, eight stores, and ten accounts remain untouched.
