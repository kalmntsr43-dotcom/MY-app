# F14-59 — Suspended-cart product-variant identity parity

**Status: CLIENT SOURCE + TESTS AUTHORED — TESTS NOT EXECUTED.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `82fb922000161a0dd0073533f1d6706015eb7f65`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Related work:** F14-56, F14-57, F14-58.

## 1. Additional gap discovered

A follow-up scan of `src/domain/types.ts` found that `SuspendedCart.lines` also supports optional `variantId`. This path was not included in the first F14-56 reference-family list.

Before F14-59:
- snapshot hydration translated suspended-cart product IDs from source-local to remote IDs using `syncEntityMapping`, but did not translate variant IDs;
- snapshot validation checked suspended-cart product references but not variant/parent-product references;
- incremental Change Feed apply translated suspended-cart product IDs but did not translate variant IDs;
- the revision-wide variant preflight did not inspect nested suspended-cart lines.

This could leave a suspended cart referring to a source-device variant UUID on a different device.

## 2. Client changes

### 2.1 Snapshot hydration — `src/data/storeHydration.ts`

- Build a source-local variant ID → remote variant ID map from `syncEntityMapping` rows with `entityType='productVariant'`.
- Translate each suspended-cart line's optional `variantId` before local hydration, matching the existing product-ID conversion.
- Validate each non-null cart-line variant against the imported variant set and require the variant's parent product to match the line's product.
- If no source-local mapping exists, the original ID remains subject to strict validation; it cannot be accepted unless it is itself a valid imported remote variant ID.

### 2.2 Incremental apply — `src/data/applyStoreChanges.ts`

- Translate each suspended-cart line's non-null `variantId` using required typed `productVariant` mapping.
- Extend the revision-wide preflight to inspect nested cart lines and inherit the parent cart's store identity.
- Verify the variant and product mappings, local variant existence, store identity, and parent-product match before applying any rows.
- A missing mapping aborts the entire revision; no suspended cart or cursor update is committed.

## 3. Authored tests

### `applyStoreChanges.test.ts`
- Suspended-cart line with a variant maps to the local variant ID.
- Suspended-cart line without a variant mapping is rejected and cursor remains unchanged.

### `storeHydration.test.ts`
- Snapshot converts a source-local suspended-cart variant ID to the remote/new-device identity and restores it correctly.
- Missing source-local variant mapping is rejected before store/cart writes.

Existing product-only suspended-cart lines with no variant ID remain valid.

## 4. Scope and verification

No `src/domain/`, SQL, migration, Dexie schema, production data, stores/accounts, `master`, or Vercel changes. No tests, lint, typecheck, build, browser, IndexedDB, multi-tab, device, or isolated database execution occurred.

F14-59 is a client-side completeness extension to F14-58. Server mapping CHECK, effective snapshot, and legacy variant feed backfill blockers remain open. Variant sync and portable relink remain disabled. Phase 14 remains **NOT VERIFIED / HOLD**.

**Disposition: SUSPENDED-CART VARIANT REFERENCES INCLUDED IN CLIENT IDENTITY VALIDATION — TESTS AUTHORED, NOT RUN.**
