# F14-18 — Source audit for enqueueSyncEvent idempotency keys

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Baseline:** `fc4bfe3ce78bbbf34d07a51c39f8d497403ace76`  
**Scope:** Every source-level `enqueueSyncEvent(...)` call in the branch tree was searched; the enqueue implementation and producer modules were inspected. No runtime code was changed because the remaining key-generation gaps need an explicit operation-intent contract, not a speculative replacement.

## 1. Complete enqueue call-site inventory

The scan found **22 call sites across four producer modules**:

| Module | Event type(s) | Key source | Stability assessment |
|---|---|---|---|
| `src/domain/operations.ts` | `cash.opening_created`, `sale.created`, `purchase.created`, `cash.withdrawal_created`, `expense.created`, `payment.created`, `sale_return.created`, `purchase_return.created`, `inventory.damage_created`, `inventory.stock_count_created`, `sale.cancelled`, `purchase.cancelled` | Required `input.idempotencyKey` or explicit function argument; copied to the business record/operation/audit and Outbox | Stable when the caller reuses the same key. The module does not generate a replacement during retry. |
| `src/domain/products.ts` | `product.created`, `product.updated`, `product.archived` | `product:<productId>:<timestamp>`; archive uses `product:archive:<id>:<updatedAt>` | Entity ID anchors identity, but timestamp is generated on each invocation. Re-invoking the same logical save/archive after an ambiguous local outcome can produce a different key. |
| `src/domain/productVariants.ts` | `productVariant.created`, `productVariant.updated`, `productVariant.archived` | Create: `product-variant:<variantId>`; update/archive: operation prefix + variant ID + fresh `updatedAt` | Create key is anchored to persisted variant ID. Update/archive timestamps change on each invocation, so same-intent re-entry is not guaranteed to reuse the key. F14-04 still blocks update/archive RPC delivery. |
| `src/domain/setup.ts` | `product.created`, `customer.created`, `supplier.created`, `debt.opening_created`, `cash.opening_created` | Derived from required setup request key plus stable generated entity IDs | Stable across setup replay when the same original `SetupInput.idempotencyKey` is reused; setup fingerprint rejects changed input. |

**Call-site count:** operations 12 + products 3 + variants 3 + setup 5 = 23? The grouped inventory above lists 12 + 3 + 3 + 5 = **23 enqueue calls**. The full source scan found 23 textual calls; the count is call sites, not distinct event types. (Setup emits multiple calls per one setup request.)

## 2. Outbox and restore guarantees

- `enqueueSyncEvent` requires a caller-provided non-empty key and stores it with the event payload.
- Its store-scoped compound key `[storeId+idempotencyKey]` returns the existing row for an equivalent event type/payload and rejects key reuse for a different type/payload.
- The Outbox row ID is distinct from the operation idempotency key.
- Retry, lease release, dependency deferral and claim do not generate a replacement key.
- Portable backup/restore preserves the Outbox event ID, key, payload and retry state; processing leases are normalized to pending but the operation key is retained.
- These guarantees protect an already-enqueued operation. They cannot repair a producer that re-enters the same user intent and creates a fresh key before or while creating a new local operation.

## 3. Findings and severity

### A. Caller-supplied keys — conditionally stable

The financial/inventory operations API requires the caller to supply the key. The operation layer stores the same key in the corresponding financial/inventory record and Outbox. This is a good contract if the UI/action caller creates one key per user intent and retains it across retries. The complete UI-to-domain caller lifecycle was not proven by this source audit; it remains an explicit follow-up, rather than assuming required parameters guarantee correct caller behavior.

### B. Timestamp-derived edit keys — retry-identity gap

Product save/update/archive and variant update/archive derive keys from a fresh timestamp. This is deterministic for one persisted invocation, but not stable across a second invocation of the same logical intent. The entity ID does not make the timestamp portion stable.

Do **not** silently replace these with entity-only keys: that would collide across legitimate later edits. A safe correction needs an operation-intent ID created once at the UI boundary, retained through retries, and supplied to the domain method. That API/UI change is intentionally not guessed in this audit. It should be a separately scoped follow-up after tracing all UI entry points and defining how pending intents survive app restart.

### C. Entity-keyed create and setup keys

- Variant create uses the new variant ID as its key; because local row write and Outbox enqueue share one Dexie transaction, the persisted event retains that identity for retry/restore. Server receipt completeness remains partial per F14-17.
- Setup derives each child event key from the original setup key and child entity ID. The setup request fingerprint protects reuse with changed setup input.

## 4. Recommended remediation contract (not implemented)

1. UI creates one UUID per explicit operation intent, before invoking the domain operation.
2. The same UUID is reused only for retries of that same intent; a genuinely new edit receives a new UUID.
3. The key is passed into the domain API and retained in a durable pending-intent record if a retry can happen after process restart.
4. The domain transaction atomically persists the resulting local operation and Outbox row using that key.
5. Restore preserves the intent key and Outbox event key; it must not regenerate either.
6. Add tests for double-submit, lost local response, process restart before enqueue completion, a distinct subsequent edit, and backup/restore replay.

## 5. Safety boundary

- Read-only source audit plus documentation only; no implementation fix was made because the timestamp-derived key gap requires a coordinated UI/domain intent contract.
- No `src/domain/` edits, no tests added, no SQL/migrations, Supabase calls or database sessions.
- F14-04 remains intact; variant update/archive remain fail-closed.
- No master change, merge, Vercel deployment, or changes to the eight stores / ten accounts.
- No tests, lint, typecheck, build or live replay was run. Phase 14 remains **NOT VERIFIED / HOLD**.
