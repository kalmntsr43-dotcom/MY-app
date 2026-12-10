# F14-58 — Client-side strict product-variant reference enforcement

**Status: CLIENT SOURCE + TESTS AUTHORED — TESTS NOT EXECUTED.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `c7b414e1d3abd0e20bd17bb99b17d431a0d2b4e0`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Related contracts:** F14-56 and F14-57.

## 1. Result

F14-58 implements the client-only C1 portion of F14-57. It does not change server SQL, migration files, Dexie schema, domain calculation rules, or production data.

### Changed source

1. `src/data/applyStoreChanges.ts`
2. `src/data/storeHydration.ts`

### Changed tests

1. `src/data/applyStoreChanges.test.ts`
2. `src/data/storeHydration.test.ts`

## 2. Incremental Change Feed apply

### 2.1 Strict typed mapping

Added `requiredLocalReference()`. Unlike the existing general `localReference()`, it does not fall back to the remote UUID. It throws if the required typed mapping is absent.

For non-null variant references, strict mapping now applies to:
- sale lines;
- purchase lines;
- sale-return lines;
- purchase-return lines;
- stock movements;
- stock counts;
- damages.

The product parent of a `productVariant` row is also resolved through a required typed product mapping.

### 2.2 Revision-wide preflight

Added `validateVariantReferences()`, called after all transaction identities/mappings have been staged in memory but before any business row is written.

It:
- loads current products and variants for the target store;
- resolves current remote-variant mappings to local variants;
- incorporates product and variant upserts arriving in the same server revision;
- excludes incoming rows pinned by an unresolved conflict;
- verifies store identity for variant rows and variant-referencing rows;
- requires the variant mapping and the parent-product mapping;
- verifies that the variant exists locally or is included as an upsert in this same revision;
- verifies that the variant's local `productId` equals the referenced record's mapped local product ID.

A missing, wrong-store, missing-row, or wrong-parent reference throws before the apply loop starts. The surrounding Dexie transaction then preserves the previous cursor and commits none of the staged mapping or business rows.

The implementation does not globally remove raw-ID fallback for unrelated entity references; this change is scoped to product-variant integrity.

## 3. Snapshot hydration

Added the existing `validateVariantReference()` check to:
- stock movements;
- stock counts;
- damages.

Snapshot hydration now verifies that each non-null variant reference resolves to an imported variant whose parent product matches the row's product. This validation runs before the existing single Dexie write transaction.

Null variant IDs remain valid for product-only records. No synthetic/default variant is created.

## 4. Authored tests

### 4.1 `applyStoreChanges.test.ts`

Added cases for:
1. stock-movement variant ID maps to local ID;
2. stock-count variant ID maps to local ID;
3. damage variant ID maps to local ID;
4. new variant and inventory movement resolve correctly when the movement arrives first in the same revision;
5. invoice line with missing variant mapping is rejected before saving its sale;
6. damage record with missing variant mapping is rejected and cursor remains unchanged;
7. wrong parent product is rejected and cursor remains unchanged.

Also strengthened the existing sale-line test to assert that its variant ID is translated to the local variant ID.

### 4.2 `storeHydration.test.ts`

Added cases for:
1. successful hydration of a variant plus stock movement, stock count, and damage references;
2. missing variant rejection for each of those three inventory record families;
3. wrong parent product rejection before any local write.

The tests explicitly check that rejected snapshots leave store, variant, inventory rows, and mappings empty.

## 5. Safety and transaction boundaries

- No changes to `src/domain/` or business calculation semantics.
- No changes to Dexie schema or database version.
- No SQL or migration changes.
- No change to Outbox identity, retry, lease, cursor sequencing, or conflict policy.
- No cursor advancement on failed preflight.
- No server variant sync/relink activation.

The new preflight is intentionally conservative. If the device cannot prove the variant's local identity and parent-product relationship, it stops the entire revision instead of storing a raw remote UUID.

## 6. Verification status

Tests were authored but **not run**, consistent with the current project-wide instruction to defer test execution until the final isolated verification stage.

Not run:
- Vitest;
- lint;
- TypeScript typecheck;
- build;
- browser/IndexedDB runtime;
- multi-tab/device synchronization;
- isolated PostgreSQL/Supabase tests.

Static source review was performed after authoring. This is not a substitute for compilation or execution.

## 7. Remaining blockers

F14-58 closes only the client-side strict-reference implementation portion. It does not close:
- server mapping CHECK omission for `productVariant`;
- effective Phase 10 snapshot omission;
- existing-variant Change Feed backfill;
- two-session snapshot/backfill/feed concurrency proof;
- historical migration provenance;
- stale-client protocol compatibility.

Variant sync and portable relink remain **HOLD**. Phase 14 remains **NOT VERIFIED / HOLD**.

**Disposition: CLIENT VARIANT REFERENCE VALIDATION IMPLEMENTED AND TESTS AUTHORED — NOT EXECUTED; SERVER P1 BLOCKERS REMAIN.**
