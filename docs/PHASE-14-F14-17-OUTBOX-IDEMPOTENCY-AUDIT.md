# F14-17 — Outbox idempotency-key coverage and server-proof register

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Audit type:** Read-only review of Outbox contract, worker RPC routing, and existing committed migration audit.  
**Baseline before this step:** `65133ecb326b76204d63c40de6c5ca7f66688187`  
**Scope:** All 21 names in `SUPPORTED_EVENTS`; Outbox key creation/validation/persistence; RPC event-key forwarding; classification of remaining server-side proof.

## 1. Client-side key contract

- `enqueueSyncEvent` receives the key from its caller; it does not mint a semantic key itself. It rejects blank keys and keys longer than 160 characters.
- The Outbox `id` is separate: when absent, it is generated with `crypto.randomUUID()`. The row ID must not be confused with the idempotency key.
- Enqueue checks the compound `[storeId+idempotencyKey]` identity inside a Dexie transaction. Same key + same event type + JSON-equivalent payload returns the existing row; same key with a different type or payload is rejected.
- The stored `SyncOutboxRecord.idempotencyKey` is required. Claim, retry, dependency deferral, lease release, backup/restore and resume retain it and the original payload.
- The worker routes the stored key into the RPC's event-key parameter (`p_event_key` on the reviewed event handlers). Where the business payload mirrors the key, worker validation compares that value with the Outbox key.
- This is a complete Outbox-to-worker boundary review. It does not claim that every upstream producer's initial key-generation strategy was independently traced to its UI/domain command; that producer-origin audit remains an explicit follow-up.

## 2. Event/RPC matrix

| Event | RPC path | Key forwarding | Static rating |
|---|---|---|---|
| `cash.opening_created` | `apply_cash_opening_sync_event` | `p_event_key` | Receipt-backed in source |
| `product.created` | `apply_catalog_sync_event` | `p_event_key` | Receipt-backed in source |
| `product.updated` | `apply_catalog_sync_event_with_conflict_guard` | `p_event_key` | Receipt-backed effect; base snapshot omitted from delegated fingerprint |
| `product.archived` | `apply_catalog_sync_event_with_conflict_guard` | `p_event_key` | Receipt-backed effect; same fingerprint caveat |
| `productVariant.created` | `apply_product_variant_sync_event` | `p_event_key` | **Partial** — mapping replay, no durable request fingerprint/result |
| `productVariant.updated` | F14-04 blocks before RPC | Stored in Outbox; not sent | **Blocked/unsafe server contract** |
| `productVariant.archived` | F14-04 blocks before RPC | Stored in Outbox; not sent | **Blocked/unsafe server contract** |
| `sale.created` | `apply_sale_sync_event` → `post_sale` | `p_event_key` | Receipt-backed in source |
| `purchase.created` | `apply_purchase_sync_event` → `post_purchase` | `p_event_key` | Receipt-backed in source |
| `payment.created` | `apply_payment_sync_event` → `post_payment` | `p_event_key` | Receipt-backed in source |
| `expense.created` | `apply_expense_sync_event` → `post_expense` | `p_event_key` | Receipt-backed in source |
| `cash.withdrawal_created` | `apply_cash_withdrawal_sync_event` → `post_cash_adjustment` | `p_event_key` | Receipt-backed in source |
| `sale_return.created` | `apply_sale_return_sync_event` → `post_sale_return` | `p_event_key` | Receipt-backed in source |
| `purchase_return.created` | `apply_purchase_return_sync_event` → `post_purchase_return` | `p_event_key` | Receipt-backed in source |
| `sale.cancelled` | `apply_sale_cancel_sync_event` → `cancel_sale` | `p_event_key` | Receipt-backed in source |
| `purchase.cancelled` | `apply_purchase_cancel_sync_event` → `cancel_purchase` | `p_event_key` | Receipt-backed in source |
| `inventory.damage_created` | `apply_inventory_damage_sync_event` (variant branch if applicable) | `p_event_key` | Receipt-backed in source |
| `inventory.stock_count_created` | `apply_stock_count_sync_event` (variant branch if applicable) | `p_event_key` | Receipt-backed in source |
| `customer.created` | `apply_catalog_sync_event` | `p_event_key` | Receipt-backed in source |
| `supplier.created` | `apply_catalog_sync_event` | `p_event_key` | Receipt-backed in source |
| `debt.opening_created` | `apply_opening_debt_sync_event` | `p_event_key` | Receipt-backed in source |

## 3. What still requires actual server proof

### Priority 1 — `productVariant.created` (partial)

An existing local-variant mapping can be returned on replay, but there is no durable event receipt with a request fingerprint and stored result. Prove in a disposable database:
- simultaneous first-create requests for the same store/local variant/key;
- exact replay after a committed create and dropped response;
- same key with changed payload;
- uniqueness conflict behavior and mapping consistency;
- rollback atomicity.

### Priority 2 — `productVariant.updated` and `productVariant.archived` (blocked)

F14-04 remains mandatory. Current maintenance RPC contracts do not establish durable receipt/fingerprint replay or expected-base compare-and-swap. Do not enable these event paths until a separately authorized server migration and isolated tests prove both concurrency control and idempotency.

### Priority 3 — receipt-backed families (static evidence only)

For the other 18 event paths, source/migration review found receipt-backed patterns with store-scoped keys, request fingerprints and replayable results. Product update/archive additionally have the base-snapshot fingerprint caveat. Every family still needs isolated evidence for:
- simultaneous identical requests → one business effect and stable identical result;
- same key / different payload → deterministic rejection;
- commit + lost response + exact replay → no second financial/stock effect;
- wrapper/mapping failure → receipt and business effect roll back atomically;
- tenant scope → no cross-store receipt collision or result disclosure.

## 4. Counting and interpretation

- 21 supported event names in the worker.
- 18 receipt-backed static paths (with the product base-snapshot caveat).
- 1 partial path: `productVariant.created`.
- 2 blocked paths: `productVariant.updated`, `productVariant.archived`.
- None are live-concurrency verified by F14-17.
- A stable client key and `p_event_key` forwarding are necessary, but they do not independently prove server-side deduplication.

## 5. Boundaries

- No SQL/migration files or database calls were made.
- No source implementation, tests, `src/domain/`, accounting or stock rules changed.
- F14-04 remains in place.
- No master change, merge, Vercel deployment, or modification of the eight stores / ten accounts.
- Tests, lint, typecheck, build and isolated database proof remain deferred. Phase 14 stays **NOT VERIFIED / HOLD**.
