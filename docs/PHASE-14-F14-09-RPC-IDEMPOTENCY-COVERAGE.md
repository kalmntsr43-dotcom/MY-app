# F14-09 — RPC idempotency coverage audit

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Audit type:** Read-only source and migration review.  
**Baseline at start:** `3f544de0eb8dbdc52c32049ff36c6f0bfe9214eb`  
**Scope:** All 21 event names in `SUPPORTED_EVENTS`, their `applyEvent` RPC routing, and relevant committed migration definitions.  
**No SQL or runtime database changes were made.**

## 1. Rating criteria

- **Verified in source (static):** active RPC path reaches a database-side durable request/receipt record keyed by store + idempotency key, checks a request fingerprint, and returns the stored result for a completed replay. This is static code evidence, not a live concurrency proof.
- **Partial:** a key is passed or a mapping/unique constraint prevents some duplicate identities, but there is no complete durable request fingerprint/result replay guarantee at that event boundary.
- **Blocked / unsafe server contract:** the current client intentionally does not send the event, or the RPC itself does not implement durable request deduplication. Do not enable until separately repaired and tested.

## 2. Event-to-RPC coverage matrix

| Outbox event | RPC selected by worker | Static finding | Rating |
|---|---|---|---|
| `cash.opening_created` | `apply_cash_opening_sync_event` → `open_cash_account` | Store-scoped `operation_requests`, request hash, completed result replay; wrapper records mapping. | Verified in source |
| `product.created` | `apply_catalog_sync_event` | Catalog receipt keyed by `(store_id,event_key)`, request hash and stored JSON result. | Verified in source |
| `product.updated` | `apply_catalog_sync_event_with_conflict_guard` → catalog RPC | Locks product, compares base editable fields, then delegates to receipt-backed catalog RPC. Base snapshot is not included in delegated receipt fingerprint. | Verified for effect replay; fingerprint caveat |
| `product.archived` | `apply_catalog_sync_event_with_conflict_guard` → catalog RPC | Same guarded path and caveat as product update. | Verified for effect replay; fingerprint caveat |
| `productVariant.created` | `apply_product_variant_sync_event` | Existing local-entity mapping is returned on replay; no event receipt/request hash or payload comparison. Concurrent first-time calls rely on mapping uniqueness/transaction rollback, not a full replay receipt. | Partial |
| `productVariant.updated` | No RPC reached | Worker throws `product_variant_concurrency_guard_required`; durable business conflict retains event. SQL update RPC only validates key shape and updates under row lock; no request receipt/fingerprint or expected-base comparison. | Client blocked; server contract unsafe |
| `productVariant.archived` | No RPC reached | Same fail-closed worker guard. SQL archive RPC validates key shape and updates under row lock, without durable request receipt/fingerprint or expected-base comparison. | Client blocked; server contract unsafe |
| `sale.created` | `apply_sale_sync_event` → `post_sale` | Base sale RPC uses `operation_requests`, request hash and completed result replay; wrapper writes sale/line/debt mappings in the same transaction. | Verified in source |
| `purchase.created` | `apply_purchase_sync_event` → `post_purchase` | Base purchase RPC uses `operation_requests`, request hash and completed result replay; wrapper writes purchase/line/debt mappings in the same transaction. | Verified in source |
| `payment.created` | `apply_payment_sync_event` → `post_payment` | Payment RPC uses `operation_requests`, validates allocation identity/order, fingerprints request and replays completed result; wrapper adds mappings. | Verified in source |
| `expense.created` | `apply_expense_sync_event` → `post_expense` | Base expense RPC uses `operation_requests` and request hash; wrapper resolves cash movement and writes mappings in same transaction. | Verified in source |
| `cash.withdrawal_created` | `apply_cash_withdrawal_sync_event` → `post_cash_adjustment` | Base cash adjustment uses `operation_requests`, request hash and completed result replay; wrapper maps movement. | Verified in source |
| `sale_return.created` | `apply_sale_return_sync_event` → `post_sale_return` | Base return RPC uses `operation_requests`, request hash and completed result replay; wrapper maps returned invoice. | Verified in source |
| `purchase_return.created` | `apply_purchase_return_sync_event` → `post_purchase_return` | Base return RPC uses `operation_requests`, request hash and completed result replay; wrapper maps returned invoice. | Verified in source |
| `sale.cancelled` | `apply_sale_cancel_sync_event` → `cancel_sale` | Cancellation replay migration adds store-scoped request hash, row lock, completed result replay; wrapper resolves local invoice mapping. | Verified in source |
| `purchase.cancelled` | `apply_purchase_cancel_sync_event` → `cancel_purchase` | Same cancellation replay design as sale cancellation. | Verified in source |
| `inventory.damage_created` | `apply_inventory_damage_sync_event` (variant counterpart when applicable) | Damage RPC uses `operation_requests`, request hash and completed result replay. Later guard migration preserves replay-before-state-check behavior. | Verified in source |
| `inventory.stock_count_created` | `apply_stock_count_sync_event` (variant counterpart when applicable) | Stock-count RPC uses `operation_requests`, request hash and completed result replay; replay-guard migration explicitly lets the base RPC decide replay before expected-stock validation. | Verified in source |
| `customer.created` | `apply_catalog_sync_event` | Catalog receipt keyed by store/event key with request fingerprint and stored result. | Verified in source |
| `supplier.created` | `apply_catalog_sync_event` | Catalog receipt keyed by store/event key with request fingerprint and stored result. | Verified in source |
| `debt.opening_created` | `apply_opening_debt_sync_event` | Uses a store-scoped event receipt with request hash and stored result; validates party identity and maps the debt. | Verified in source |

**Scope note:** customer/supplier updates are not among the 21 supported outbound events. Do not infer outbound synchronization from Change Feed support.

## 3. Main findings and limits

### Strong static coverage

The following families have a database-side receipt or operation request with a request fingerprint and stored result: sales, purchases, payments, expenses, cash adjustments/withdrawals, sale/purchase returns, cancellations, inventory damage/counts, catalog events, cash opening, and opening debt.

The patterns use a store-scoped uniqueness boundary such as `operation_requests(store_id,idempotency_key)` or a catalog/event receipt uniqueness boundary, compare a request hash, reject same-key/different-payload reuse, and return the prior completed result. Wrapper mapping writes occur in the same SQL transaction as the delegated operation, so a mapping failure rolls back the business operation too.

### Partial variant creation

`apply_product_variant_sync_event` treats an existing `sync_entity_mappings` row for the local variant as replay and returns its remote ID. However, it does not store/compare a request fingerprint for the event key or creation payload. This protects an already-mapped local identity from creating another variant in the ordinary retry case, but does not establish same-key/different-payload rejection or a complete concurrent-first-create replay contract. Test unique-conflict behavior and mapping consistency in an isolated database before upgrading this rating.

### Product catalog receipt fingerprint caveat

The guarded product update/archive RPC checks the supplied base snapshot before delegating to `apply_catalog_sync_event`. The receipt hash is calculated by the delegated catalog function from its own event arguments; the separate `p_base_entity` is not passed into that receipt function. Effect replay remains receipt-backed, but expected-base metadata is not part of the receipt fingerprint.

### Variant update/archive remain intentionally disabled

The worker does not call either variant maintenance RPC; it throws the F14-04 guard marker and preserves the Outbox event as a business conflict. The SQL functions accept an event key but do not persist a request receipt or compare expected base values. Do not remove the client guard until a separately approved migration supplies atomic expected-version comparison and same-key request deduplication.

### Static evidence is not a concurrency proof

This audit reads source and migration definitions only. It does not prove live PostgreSQL behavior under simultaneous duplicate RPC calls, transaction cancellation, lost responses, lock waits, or retries. F14-08's isolated test matrix remains necessary. Prove that same-key concurrent requests serialize on the unique receipt/operation-request row and that the second caller receives the first committed result.

## 4. Required isolated verification

1. For every receipt-backed family, submit two concurrent calls with identical store/key/payload; assert one logical business effect and identical stable result IDs.
2. Repeat with same store/key but changed payload; assert deterministic key-reuse rejection and no second effect.
3. Commit remotely, drop the response, then replay the exact event; assert no duplicate invoice, debt, payment allocation, return, stock/cash movement, audit row, mapping, or store revision.
4. For sale/purchase/payment/expense/return/cancellation wrappers, force a mapping-stage failure and assert the underlying business transaction rolls back atomically.
5. For variant creation, test two concurrent first-time requests, same local variant with same key/payload, and same local variant with changed payload.
6. Confirm variant update/archive are unreachable through the worker and remain durable conflicts until server-side CAS + receipt migration is independently reviewed.
7. Verify receipt retention and result shape, including completed replay and key reuse after client restore.

## 5. Boundaries

- Read-only inspection of worker code and committed migrations only.
- No SQL files edited, no migration generated/applied, no Supabase production calls, and no test database sessions.
- No `src/domain/` changes or accounting formula changes.
- F14-04 product-variant update/archive fail-closed guard remains unchanged.
- No tests, lint, typecheck, build, merge, master update, or Vercel deployment were performed.

## 6. Source files reviewed

- `src/data/syncWorker.ts`
- Migrations: `202612070003` through `202612070010` (atomic sales, purchases, payments, expense/cash, returns and cancellations)
- `202612080003_missing_inventory_cash_rpcs.sql`
- `202612080005_return_settlement_and_line_idempotency.sql`
- `202612080006_catalog_sync_rpc.sql`
- `202612080007_opening_debt_sync_rpc.sql`
- `202612080008_cash_opening_sync_mapping.sql`
- `202612080009_sale_purchase_sync_wrappers.sql`
- `202612080010_payment_sync_identity.sql`
- `202612080011_expense_sync_wrapper.sql`
- `202612080012_cash_withdrawal_sync.sql`
- `202612080013_return_sync_wrappers.sql`
- `202612080014_cancellation_sync_wrappers.sql`
- `202612080015_inventory_adjustment_sync_wrappers.sql`
- `202612080016_inventory_adjustment_sync_guards.sql`
- `202612080017_cancellation_idempotency_replay.sql`
- `202612080019_stock_count_sync_replay_guard.sql`
- `20261208193205_catalog_optimistic_conflict_guard.sql`
- `202612090005_product_variant_sync_create.sql`
- `202612090012_product_variant_maintenance.sql`
