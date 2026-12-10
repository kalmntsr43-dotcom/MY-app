# Phase 12 — Sync Coverage Matrix

Baseline: `6fb9c4a05ec6709485b6fbd39ad181248fc30252`
Branch: `feature/phase-12-sync-two-devices-2026-12-10`

## 1. Interpret the counts correctly

The 21 Outbox event types and 24 Change Feed entity types are different layers, not two lists that should match one-to-one:

- Outbox events are commands submitted by a device. They are aggregated business operations, each carrying a stable `idempotencyKey`.
- Change Feed entities are rows emitted by the committed server transaction. One event may create or update several entity rows.
- The 24 feed types comprise the 21 identity-mapped types plus three special types: `store`, `dayClose`, and `suspendedCart`.
- `store` preserves the device's local role while applying shared store fields. `dayClose` is stored directly without a SyncEntityMapping. `suspendedCart` is stored directly and is the only entity whose tombstone deletion is accepted.
- The four line entities (`saleLine`, `purchaseLine`, `saleReturnLine`, `purchaseReturnLine`) are nested/attached to their parent records and use identity mappings; they are not independent Outbox commands.

This is therefore not evidence of three missing upload adapters. It is a command-to-row fan-out contract that needs explicit tests.

## 2. Outbox upload command matrix (21)

| Outbox event | Primary entity returned/mapped | Additional identity mappings or notes |
|---|---|---|
| `cash.opening_created` | `cashAccount` | Opening balance account |
| `product.created` | `product` | Optional opening `stockMovement` mapping |
| `product.updated` | `product` | Optimistic base-product conflict guard |
| `product.archived` | `product` | Optimistic base-product conflict guard |
| `productVariant.created` | `productVariant` | Requires mapped parent product |
| `productVariant.updated` | `productVariant` | Requires existing variant mapping |
| `productVariant.archived` | `productVariant` | Requires existing variant mapping |
| `customer.created` | `customer` | Customer catalog row |
| `supplier.created` | `supplier` | Supplier catalog row |
| `sale.created` | `sale` | Maps `saleLine` IDs and optional credit `debt`; server transaction changes are later pulled |
| `purchase.created` | `purchase` | Maps `purchaseLine` IDs and optional credit `debt`; server transaction changes are later pulled |
| `payment.created` | `payment` | Maps `paymentAllocation` IDs |
| `expense.created` | `expense` | Maps generated `cashMovement` |
| `cash.withdrawal_created` | `cashMovement` | Withdrawal movement |
| `sale_return.created` | `saleReturn` | References original `saleLine`; return-line rows arrive in Change Feed |
| `purchase_return.created` | `purchaseReturn` | References original `purchaseLine`; return-line rows arrive in Change Feed |
| `sale.cancelled` | `sale` | Uses existing invoice mapping |
| `purchase.cancelled` | `purchase` | Uses existing invoice mapping |
| `inventory.damage_created` | `damage` | Also maps generated `stockMovement` |
| `inventory.stock_count_created` | `stockCount` | Also maps generated `stockMovement` |
| `debt.opening_created` | `debt` | Requires customer/supplier identity mapping |

The event-to-primary-entity contract is implemented by `expectedEntityType` and the adapter branches in `syncWorker.ts`. Secondary mappings above are only those explicitly written by the current client adapter; other rows produced by the server transaction are consumed through Change Feed.

## 3. Change Feed receive matrix (24)

| Feed entity | Local application behavior | Identity mapping |
|---|---|---|
| `store` | Updates shared store fields; preserves local `role` | No |
| `product` | `products` | Yes |
| `productVariant` | `productVariants` | Yes |
| `customer` | `customers` | Yes |
| `supplier` | `suppliers` | Yes |
| `cashAccount` | `cashAccounts` | Yes |
| `cashMovement` | `cashMovements` | Yes |
| `expense` | `expenses` | Yes |
| `sale` | `sales`; line collection patched separately | Yes |
| `saleLine` | Attached to parent sale | Yes |
| `purchase` | `purchases`; line collection patched separately | Yes |
| `purchaseLine` | Attached to parent purchase | Yes |
| `debt` | `debts` | Yes |
| `payment` | `payments` | Yes |
| `paymentAllocation` | `paymentAllocations` | Yes |
| `stockMovement` | `stockMovements` | Yes |
| `stockCount` | `stockCounts` | Yes |
| `damage` | `damages` | Yes |
| `saleReturn` | `saleReturns`; return lines patched separately | Yes |
| `saleReturnLine` | Attached to source sale line / return | Yes |
| `purchaseReturn` | `purchaseReturns`; return lines patched separately | Yes |
| `purchaseReturnLine` | Attached to source purchase line / return | Yes |
| `dayClose` | `dayCloses` | No |
| `suspendedCart` | `suspendedCarts`; tombstone delete is permitted | No |

Any delete operation for an entity other than `suspendedCart` is rejected. A transaction must be applied atomically with its cursor; gaps, duplicate revisions, missing parent rows, and outstanding local Outbox work must leave the cursor unchanged.

## 4. Existing coverage found during read-only review

- Outbox: idempotent enqueue replay, payload mismatch rejection, store isolation, lease recovery, retry backoff, conflict state, and lease-token acknowledgement.
- Worker: failed request replay with the original event key, supported adapters, product conflict resolution, and a pull from a committed remote transaction.
- Change Feed parser: pagination, complete-transaction boundaries, store identity, duplicate/reversed revisions, empty transactions, and page bounds.
- Local apply: identity mapping, line attachment independent of row order, pending-Outbox gate, missing-revision gate, financial-delete rejection, and suspended-cart tombstone.
- Entity map: idempotent mapping and both local/remote uniqueness constraints.

## 5. Phase 12 reliability scenarios to cover

| Scenario | Required assertion | Existing status / next test |
|---|---|---|
| Server commits but response is lost before local acknowledgement | Retry uses the exact same event key; server-side idempotency prevents a second business effect | Added worker test simulates server success followed by lost local acknowledgement and checks exact same key on replay; Outbox test rejects stale-token acknowledgement/release after 30-second reclaim |
| 30-second lease expires while first worker is still active | Old lease token cannot acknowledge or release the event after a second claim | Added exact-boundary Outbox test and a slow-worker test where a second worker reclaims the lease; the first worker's late acknowledgement cannot clear the second lease |
| More than 20 pending operations | First default batch claims 20; later pass claims the remaining operations in order without duplication | Added Outbox test drains 25 events as 20 + 5 without overlap |
| Catalog conflict | Conflict remains visible, is not auto-claimed, and blocks pulling until resolved | Existing Outbox and worker conflict tests; retain as regression gate |
| Missing / skipped cursor revision | No later revision is applied and cursor does not advance | Existing local-apply gap test plus new parser-level rejection of a skipped revision |
| Disconnect / reconnect | Local Outbox remains durable; reconnect/visibility/30-second scheduler retries safely | Existing workspace scheduler; add end-to-end device-pair validation at final test station |
| Two devices edit the same catalog item | Optimistic base guard prevents silent overwrite; user resolution is explicit | Existing worker conflict tests; final two-device integration scenario required |
| Two workers claim one due event concurrently | Exactly one claim receives the event; the other sees no claim | Added Promise.all claim race test; relies on IndexedDB transaction serialization in the same browser origin |
| A late RPC response arrives after another worker reclaimed the event | Stale worker cannot acknowledge/release the new lease; both requests retain the same idempotency key | Added controlled slow-RPC worker race test; duplicate RPC delivery remains possible and server-side idempotency must prevent duplicate business effects |
| Older Change Feed transaction arrives after a newer one | Older revision is ignored and cannot revert local rows or cursor | Added apply test: revision 1, then 2, then replay 1; final data remains revision 2 |

## 6. Adapter review findings and remaining concurrency boundary

- The current worker has explicit branches for all 21 values in `SUPPORTED_SYNC_EVENTS`; `expectedEntityType` maps all 21 to their primary entity.
- Added direct adapter tests for all 21 Outbox event types, including product variant create/update/archive, parent-product dependency blocking, variant damage/count, variant-aware sale and purchase lines, product archive, and opening cash account mapping.
- Product updates/archives use `apply_catalog_sync_event_with_conflict_guard` and pass `baseProduct`.
- Product variant updates currently pass the mapped remote variant ID and new fields to `update_product_variant_sync_event`, but do not pass `baseVariant` to the RPC. The reviewed migration `202612090012_product_variant_maintenance.sql` locks the row and updates it, but does not compare an expected base version or persist/check an event request hash; the update/archive RPCs validate the key's format but do not use it for server-side deduplication. Therefore concurrent edits to the same variant are last-write-wins at the server boundary, and the local `baseVariant` checks only protect immutable stock/parent fields before the call. They are not an atomic conflict or idempotency guard.
- Do not claim variant-vs-variant concurrent edit protection until a future, separately approved database migration adds an atomic optimistic guard. No SQL change is included in this phase under the current scope.
- Variant creation requires an already mapped parent product. Variant damage/count require both product and variant mappings; their server RPCs create additional stock movement records, which the worker maps after validating the server result.
- Sale line mapping now has a direct regression test for remote product/variant IDs and preservation of the entered-unit/conversion/category/variant-label snapshots.

## 7. Concurrent worker and stale-revision findings

- `claimSyncEvents` selects due rows and writes fresh lease tokens inside one Dexie read/write transaction. The new concurrent-claim test starts two claim calls together and requires exactly one winner for the same due event.
- Lease expiry is a local ownership fence, not cancellation of an already-running network request. A slow worker may still complete its RPC after another worker reclaims the event. The new controlled race test verifies that the old worker cannot acknowledge or release the new worker's lease and that both deliveries carry the original stable `idempotencyKey`.
- This client-side behavior can still produce two RPC deliveries. It does not by itself prove one server-side business effect; that guarantee depends on the receiving RPC's durable idempotency implementation and remains part of final integration validation.
- `applyStoreChangeTransaction` compares every incoming revision with the current cursor inside the same Dexie transaction. A revision at or below the cursor returns `already_applied`; the new regression test applies revisions 1 and 2, then replays revision 1 and asserts that the newer row and cursor remain unchanged.
- No worker/outbox/apply implementation defect was established that warrants changing runtime behavior in this pass. The changes are regression tests and documentation only; do not interpret the tests as executed or as a real two-device validation.

## 8. Concurrent edits and out-of-order delivery by entity

| Entity | Outbound local edit support | Conflict boundary | Change Feed ordering |
|---|---|---|---|
| Product | Create, update, archive | Update/archive send `baseProduct` to the atomic catalog conflict-guard RPC; stale base can be surfaced as a conflict | Global store revision gate prevents stale transaction replay |
| Product variant | Create, update, archive | Update/archive validate the local `baseVariant` snapshot but do not send it to the server RPC; concurrent remote edits remain last-write-wins until a separately approved atomic server guard exists | Global store revision gate prevents stale transaction replay |
| Customer | Create only | No dedicated `customer.updated` Outbox event or optimistic update guard exists in the current event union | Incoming customer upserts are revision-ordered with all other store entities |
| Supplier | Create only | No dedicated `supplier.updated` Outbox event or optimistic update guard exists in the current event union | Incoming supplier upserts are revision-ordered with all other store entities |

- Added a worker test that keeps `customer.updated` and `supplier.updated` event records pending without attempting an RPC. This makes the current unsupported outbound-update boundary explicit rather than treating them as protected updates.
- Added a direct assertion that the product-variant update RPC arguments do not contain `p_base_variant`. This is a regression marker for the known server-side concurrency gap, not a claim that the gap is solved.
- Added a Change Feed test that applies older then newer values for product, product variant, customer, and supplier, subsequently replays all four old revisions, and asserts that none of the four local records or the revision-8 cursor regresses.
- The Change Feed revision is store-global, not a per-entity timestamp comparison. It protects against stale/reordered committed transactions only when they carry their original revision and the cursor gate remains atomic. It does not create outbound conflict detection for entity types lacking guarded RPCs.
- Do not claim full two-device edit conflict protection for variants, customers, or suppliers. Customer/supplier update support and the variant atomic guard require separately scoped design work; no SQL or domain changes are included here.

## 9. Phase 12 closure record — implementation scope only

### Completed in this branch
- Outbox coverage for all 21 supported upload event adapters and their dependent mappings.
- Concurrent worker claim, lease expiry, stale lease acknowledgement fencing, and retry-key stability scenarios.
- Change Feed revision gap/replay protection and out-of-order stale transaction regression coverage.
- Entity-specific concurrency boundaries documented for product, product variant, customer, and supplier.
- No accounting/domain calculation or database migration changes.

### Deferred / conditional exit criteria
1. **Product variant atomic conflict guard:** requires a separately approved database migration that accepts and compares a base version (or equivalent revision) inside the server transaction.
2. **Customer and supplier updates:** no outbound update event/adapter currently exists; product design, payload contract, conflict policy, and server support must be scoped before claiming two-device edit support.
3. **Durable server idempotency:** verify that each receiving RPC persists and enforces the event key so repeated delivery cannot duplicate business effects. Client-side lease fencing alone is insufficient.
4. **Final validation:** execute the complete application/database test suites, test two real devices with delayed/duplicated/reordered network responses, and validate backup/restore interoperability before any production rollout.

### Phase status
**Implementation and review scope documented; not certified as fully production-ready.** The remaining items above are explicit blockers/conditions, not silently assumed capabilities.

## 10. Scope and safety boundaries

This phase may change sync orchestration, parser validation, local Outbox behavior, tests, and documentation only. Do not change accounting or inventory domain calculations, SQL migrations, Supabase production data, store/user records, `master`, or Vercel deployment. Full test execution and hands-on two-device trials remain deferred to the final validation station as requested.
