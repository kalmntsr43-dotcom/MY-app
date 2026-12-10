# F14-56 — Product Variant snapshot, feed, mapping, and local-reference parity contract

**Status: READ-ONLY LIVE CATALOG + SOURCE AUDIT / FORWARD-REPAIR DESIGN ONLY.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `83228f5db23552aea9b59d8ef0ce8ea334ea77e2`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Live Supabase project:** `yazhaltlreodwbyeclus`  
**No SQL, migration, source-code, or production write was performed.**

## 1. Executive result

F14-56 confirms that the product-variant path has more than one independent P1 gap. The correct repair is not simply adding one row to the snapshot union. The server mapping contract, snapshot, feed history, and local reference normalization must be repaired as one release unit.

New live finding:

**P1-A — live `sync_entity_mappings_entity_type_check` excludes `productVariant`, while the live `apply_product_variant_sync_event` function inserts `entity_type='productVariant'`.**

The live check constraint allows product, customer, supplier, sale, purchase, debt, payment, paymentAllocation, cashAccount, cashMovement, expense, saleReturn, purchaseReturn, saleLine, purchaseLine, saleReturnLine, purchaseReturnLine, damage, stockCount, and stockMovement — but not productVariant.

The live migration ledger contains:
- `202612080002 sync_entity_mappings`;
- `20261208234800 product_variant_sync_create`;
- `20261208233630 add_product_variant_sync_capture_and_snapshots`.

The source of `202612080002_sync_entity_mappings.sql` defines the same restrictive allowlist. Its header comment says it was not applied to any Supabase project, but the current live migration ledger lists that version as applied. Treat the comment as stale or inaccurate; the ledger and live catalog are the stronger current evidence.

The live variant-create RPC attempts to insert a `productVariant` mapping after creating the variant row. Given the live CHECK constraint, that mapping insert is rejected; because it is in the same transaction, the variant insert and its Change Feed trigger row roll back with it. This is a deterministic schema/function contract conflict, not a runtime test result: F14-56 did not invoke the RPC.

**P1-B — effective live `begin_store_snapshot` omits `productVariant`.** The earlier variant migration added it, but the later Phase 10 replacement removed it. The current live function and current Git migration `202612100002_phase10_snapshot_request_idempotency.sql` both omit the entity.

**P1-C — variant feed history is not backfilled.** The live `product_variants` Change Feed trigger is enabled, but the original trigger addition did not backfill pre-existing variant rows. Older variants can therefore be absent from a device's incremental history unless a later update happens to emit an event.

**P1-D — local variant references are not consistently validated or normalized.**
- Snapshot hydration validates variant references in sale lines, purchase lines, and return lines, but not equivalently in stock movements, stock counts, and damages.
- Incremental apply maps `variantId` in stock movements, but the `damage` and `stockCount` normalization branches only map `productId`; a non-null variant ID can remain in the remote ID namespace.
- Generic local-reference fallback can silently use a remote UUID when a required typed mapping is absent.

These findings mean variant-based sync/relink must remain disabled.

## 2. Evidence inspected

### 2.1 Live PostgreSQL metadata

Read-only catalog queries confirmed:
- `public.product_variants` has enabled trigger `trg_capture_store_sync_change`, calling `capture_store_sync_change`;
- live `public.sync_entity_mappings_entity_type_check` excludes `productVariant`;
- live `public.apply_product_variant_sync_event` exists and its body contains the mapping insert with literal `productVariant`;
- live `public.begin_store_snapshot(uuid,text)` contains neither `productVariant` nor `product_variants`.

No variant-create RPC was invoked. No row counts, business rows, or store-specific records were changed.

### 2.2 Current Git sources

| Source | Current blob SHA | Relevant fact |
|---|---|---|
| `supabase/migrations/202612080002_sync_entity_mappings.sql` | `fa01f62592534467750676941c0b284a928989a5` | Check allowlist omits productVariant |
| `supabase/migrations/202612090003_add_product_variant_sync_capture_and_snapshots.sql` | `364ba56d7ac611bc981882bd7c944fa185983b9d` | Adds variant trigger mapping and originally adds productVariant to snapshot |
| `supabase/migrations/202612090005_product_variant_sync_create.sql` | `fb1cdec83733401b9950140624898c1ca8247e81` | Variant-create RPC inserts productVariant mapping |
| `supabase/migrations/202612100002_phase10_snapshot_request_idempotency.sql` | `f45b976cc5e5835ee5965603a79bcaea28d2fff0` | Replaces snapshot function but omits productVariant |
| `src/data/storeChanges.ts` | `4cee170ba8840da0718a11f1a7fa1dad4adc32d9` | Feed parser already accepts productVariant |
| `src/data/applyStoreChanges.ts` | `354131e823be4e1b13910d6ba9d09ce11c079717` | Maps productVariant to Dexie productVariants |
| `src/data/storeHydration.ts` | `9fd58d816fc9dcf6e67fc6dc2a5b56b5be14d4ab` | Hydrator supports productVariant and creates local identity mappings |
| `src/data/storeSnapshot.ts` | `d6b064a2de5ab18338cb909162ac20eb8e48f2fa` | Downloads a complete materialized snapshot and base revision |
| `supabase/tests/130_store_snapshot.test.sql` | `619cd9919a15826422323da00f50ccfd9ca7b7c4` | Existing snapshot fixtures do not seed a product variant |

### 2.3 Layer status

| Layer | Current support | Gap |
|---|---|---|
| Product variant table | Present | No schema-presence gap identified |
| Variant Change Feed trigger | Present and enabled | Existing rows lack guaranteed one-time backfill |
| Server entity mapping allowlist | Incomplete | P1: productVariant excluded |
| Variant create RPC | Present | Writes a mapping type forbidden by live CHECK |
| Snapshot RPC | Present | P1: productVariant omitted |
| Snapshot client parser | Generic entity type | No explicit per-entity contract manifest |
| Snapshot hydrator | Supports productVariant | Missing strict validation for inventory variant references |
| Incremental parser | Supports productVariant | Good |
| Incremental local apply | Supports productVariant | Damage/stockCount variant references not normalized |
| Dexie | Has productVariants + mappings | Schema v10 has required local table |
| Backup manifest | Includes productVariants | No additional Dexie table required for this correction |

## 3. Canonical product-variant replication contract

The same identity and row semantics must be used by snapshot and Change Feed.

### 3.1 Entity contract

| Property | Required contract |
|---|---|
| Server table | `public.product_variants` |
| Feed entity type | `productVariant` (exact case) |
| Snapshot entity type | `productVariant` (exact case) |
| Local Dexie table | `productVariants` |
| Local mapping entity type | `productVariant` |
| Primary identity | Server `id` equals feed `entity_id` |
| Store ownership | `store_id` must equal the requested store |
| Parent reference | `product_id` must resolve to a product in the same store |
| Delete semantics | Archive/update only; no hard delete replication |
| Row shape | Snapshot and Change Feed both use the same server row representation (`to_jsonb(product_variants)`) |

Do not introduce an alternate name such as `variant`, `product_variant`, or `productVariants` at the wire layer. Convert to the local camelCase representation only after validating the wire row.

### 3.2 Required reference graph

Every non-null variant reference in these rows must resolve to exactly one product variant in the same store and match its parent product:

- `sale_lines.variant_id`;
- `purchase_lines.variant_id`;
- `sale_return_lines.variant_id`;
- `purchase_return_lines.variant_id`;
- `stock_movements.variant_id`;
- `stock_counts.variant_id`;
- `damages.variant_id`.

For every reference, validate both:
1. referenced variant exists and belongs to the store;
2. referenced variant `product_id` equals the row's `product_id`.

Legacy product-only rows with `variant_id IS NULL` remain valid. Do not invent a default variant for them.

## 4. Forward migration repair sequence

Migration provenance is still governed by F14-54. The following is a design contract only; no filename, SQL body, or migration was created in F14-56.

### 4.1 Repair server entity mapping allowlist first

A forward-only migration must update the existing `sync_entity_mappings_entity_type_check` to include `productVariant` while preserving every currently allowed type. Before replacing the constraint:
- inspect all current values for unknown entity types;
- retain store-scoped local identity uniqueness;
- preserve the current many-to-one remote mapping policy where it is intentionally allowed;
- do not add a unique remote identity constraint globally;
- keep RLS and existing table grants unchanged;
- ensure only intended RPCs can write mappings.

The exact allowed type list must be shared as a reviewed contract with the client `SyncEntityType`, `MAPPABLE_TYPES`, hydration mapping list, and server RPC event inventory. A type present in one layer but absent in another is a release blocker.

The migration must not use `NOT VALID` as a way to ignore the problem: a CHECK constraint not validated against old rows still rejects new productVariant mapping inserts. The end state must be validated.

### 4.2 Restore productVariant to the effective snapshot function

Create a new forward migration based on the current Phase 10 function body, not a wholesale copy of the older 202612090003 function.

Preserve all current Phase 10 semantics:
- durable request tombstone in `phase10_private.store_snapshot_requests`;
- store + user + request-key idempotency;
- finished/expired request behavior;
- request-key length validation;
- snapshot expiry and cleanup behavior;
- row limit of 100,000;
- `store_sync_state` row lock and `base_revision` capture;
- current function owner, SECURITY DEFINER setting, fixed search_path, and EXECUTE ACL;
- private request-table RLS and grants.

Add exactly one `productVariant` union arm reading `public.product_variants` for the requested store. Preserve `to_jsonb(t)` so its wire row shape matches the Change Feed trigger.

Do not revert to the older snapshot implementation: doing so would lose the durable Phase 10 request tombstone and idempotent retry contract.

### 4.3 One-time idempotent backfill of existing variants

A forward migration must make pre-existing product variants visible to every device whose cursor predates the repair.

Required behavior:
1. Establish a durable per-store backfill receipt keyed by store + entity family + backfill protocol version.
2. For each store, serialize backfill against `capture_store_sync_change()` using the same `store_sync_state` row lock.
3. In one transaction, allocate one new store revision and one transaction identity.
4. Emit an `upsert` Change Feed row for every current product variant in that store, with deterministic sequence numbers and `to_jsonb(variant)`.
5. Commit the backfill receipt and all feed rows atomically.
6. Re-running the migration must not allocate another backfill revision or duplicate the backfill rows.
7. Concurrent insert/update transactions must either precede the backfill revision or follow it with their own trigger event; no change may disappear between the backfill and normal feed.

Do not reset existing cursors, delete feed history, manually skip revisions, or rewrite financial movements. The backfill contains only current variant master rows; it must not recreate sales, purchases, inventory movements, or balances.

### 4.4 Keep trigger revision semantics intact

The current variant trigger uses `capture_store_sync_change()`, which:
- maps `product_variants` to `productVariant`;
- locks the per-store sync state row;
- groups rows from one database transaction under one revision and transaction ID;
- allocates sequence numbers within that revision.

The snapshot and backfill must use the same per-store serialization boundary. Do not create a second independent revision allocator.

## 5. Client-side strict-reference repair

No source code was changed in F14-56. The following changes are required before variant sync/relink is enabled.

### 5.1 Snapshot hydration

In `storeHydration.ts`, retain current checks for:
- variant parent product;
- sale and purchase line references;
- sale-return and purchase-return line references.

Add strict validation for:
- stock movement `variantId`;
- stock count `variantId`;
- damage `variantId`.

For each non-null variant reference, require a matching `productVariants` row and matching `productId`. Reject the entire snapshot before any Dexie write if one is missing or mismatched.

The current hydration already creates new-device identity mappings for product variants. Preserve this: the new device uses the remote UUID as its initial local UUID and writes a typed `productVariant` mapping. Never import the source device's local UUID namespace.

### 5.2 Incremental Change Feed apply

In `applyStoreChanges.ts`:
- map `damage.variantId` through the `productVariant` mapping;
- map `stockCount.variantId` through the `productVariant` mapping;
- retain existing `stockMovement.variantId` and invoice-line variant mapping;
- require a typed mapping for every non-null variant reference;
- validate the mapped variant's store and parent product before writing;
- do not silently fall back to a raw remote ID for a required variant reference.

A missing variant mapping must abort the whole Change Feed transaction and leave its cursor unchanged. It must not partially apply inventory records.

### 5.3 Backup compatibility

The current 30-table Dexie manifest already includes `productVariants` and `syncEntityMappings`; this variant repair alone does not require Dexie v11 or a new backup table. Keep the existing manifest exact and do not change backup archive versions for this correction.

The four device-local tables remain excluded from portable offline transfer under F14-45. Imported data stays `pending_link` and cannot start cloud synchronization before the dedicated reconciliation workflow is approved.

## 6. Acceptance tests required before release

### 6.1 Isolated PostgreSQL / pgTAP

1. The validated server mapping CHECK accepts `productVariant`.
2. The same CHECK continues to reject an unknown entity type.
3. `apply_product_variant_sync_event` creates the variant, mapping, and trigger feed row atomically.
4. A duplicate same-key variant-create request returns the existing mapping without another variant.
5. A changed payload under the same key fails without a second variant.
6. A mapping constraint failure rolls back the variant and Change Feed event.
7. The effective snapshot contains one row for every current product variant.
8. Snapshot rows use exact `productVariant` entity type, matching entity ID and store ID.
9. A repeated snapshot request key returns the same snapshot ID and base revision.
10. A snapshot concurrent with variant insert/update has no revision gap: the change is either included in the snapshot base or appears in the feed after that base.
11. Backfill emits one upsert for every current variant and one revision per store.
12. Backfill replay does not duplicate rows or allocate another revision.
13. A concurrent variant update during backfill is observed either in the backfill state or a later feed revision.
14. Existing product-only records with null variant IDs remain valid.
15. Cross-store or wrong-parent variant references are rejected.
16. RLS and function ACLs remain unchanged: no anon/PUBLIC execution; only intended authenticated RPCs remain callable.

### 6.2 Client unit/integration tests

17. Snapshot hydration imports variant rows and creates their typed identity mappings.
18. Missing variant parent product rejects the snapshot.
19. Sale/purchase/return line variant references resolve to the correct variant.
20. Stock movement, stock count, and damage variant references resolve to the correct variant.
21. A mismatched variant/product pair rejects the entire snapshot.
22. A missing mapping for a non-null variant ID aborts the entire Change Feed revision.
23. Damage and stock-count normalization use the local variant ID, not the remote ID.
24. A failed revision does not advance the cursor or persist staged mappings.
25. Replaying an already-applied revision does not duplicate a variant or inventory row.
26. New-device hydration does not emit Outbox events for historical variants.
27. An unknown entity type remains fail-closed.
28. Existing variant mappings remain stable across backup/restore on the same device.

## 7. Rollout gates and ordering

1. Resolve F14-54 migration source provenance; preserve the live migration ledger.
2. In an isolated database, repair and validate the mapping type constraint.
3. Apply the forward snapshot correction only after preserving the Phase 10 request/tombstone contract.
4. Apply the idempotent variant feed backfill with per-store revision serialization.
5. Implement strict client reference mapping and hydration validation.
6. Run the PostgreSQL, RLS, RPC idempotency, snapshot/feed concurrency, IndexedDB, and multi-tab suites on an isolated environment.
7. Verify supported client-version compatibility before any production release; stale clients must not receive an entity shape they cannot parse.
8. Only after all evidence passes, reconsider portable relink activation.

No existing cursor may be manually advanced. No local financial history may be rebuilt from current product balances. No historical migration may be renamed, retimestamped, marked applied, or replayed to repair this defect.

## 8. Scope and explicit non-claims

F14-56 used read-only GitHub and Supabase metadata/catalog queries. It did not invoke the variant-create RPC, execute raw SQL, apply DDL, create a migration, mutate production data, change project settings, or modify source code. No tests, lint, typecheck, build, browser, IndexedDB, isolated PostgreSQL, or device tests were run.

No changes were made to `src/domain/`, `src/data/`, `supabase/migrations/`, stores/accounts, `master`, or Vercel. F14-04 remains unchanged. Portable relink and variant sync remain **HOLD** until the P1 mapping constraint, snapshot omission, feed backfill, and strict client reference gates are closed.

**Disposition: F14-56 VARIANT SNAPSHOT / FEED / MAPPING / LOCAL-REFERENCE PARITY CONTRACT RECORDED — IMPLEMENTATION AND PRODUCTION ACTIVATION HOLD.**
