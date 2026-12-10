# F14-60 — Live Supabase product-variant mapping, snapshot, and feed repair

**Disposition: LIVE SERVER SCHEMA REPAIR APPLIED / CATALOG VERIFIED — END-TO-END VARIANT SYNC NOT YET VERIFIED.**

- **Supabase project:** `daftar-al-mahall`
- **Project ref:** `yazhaltlreodwbyeclus`
- **Database:** PostgreSQL 17.12
- **Applied migration:** `20261210145621_phase14_variant_mapping_snapshot_feed_repair`
- **Git branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`
- **Pre-change branch HEAD:** `48e6bf4b585e6ce0b740c6ec5e14e0507bfdadbf`
- **Migration source:** `supabase/migrations/20261210145621_phase14_variant_mapping_snapshot_feed_repair.sql`

## 1. Pre-change live evidence

Read-only inspection confirmed:
- 10 Auth users and 8 stores;
- 6 `store_sync_state` rows, 6 sync transactions, and 6 Change Feed rows;
- 0 product variants and 0 sync entity mappings;
- live `sync_entity_mappings_entity_type_check` omitted `productVariant`;
- `apply_product_variant_sync_event` attempted to insert the omitted type;
- effective Phase 10 `begin_store_snapshot` omitted the `productVariant` union arm;
- `capture_store_sync_change()` already recognized `product_variants` and its trigger was enabled;
- snapshot function owner was postgres, SECURITY DEFINER, anon execution denied, authenticated execution allowed.

## 2. Applied forward-only repair

The migration made these changes atomically:

1. Replaced only `sync_entity_mappings_entity_type_check`, preserving all prior allowed values and adding `productVariant`. It fails before replacement if an unexpected existing mapping type is present.
2. Added `phase10_private.product_variant_feed_backfills` as a durable per-store/protocol receipt table, with RLS enabled and forced and all client-role privileges revoked.
3. Ran a one-time per-store feed capture serialized on the same `store_sync_state` row lock used by `capture_store_sync_change()`. Non-empty stores would receive one new revision, one transaction record, deterministic variant upserts, and an atomic receipt. Empty stores receive a zero-row receipt without consuming a revision.
4. Replaced the effective Phase 10 `begin_store_snapshot` body with the existing durable request tombstone, advisory request lock, retry/fail-closed behavior, 24-hour expiry, base-revision lock, and 100,000-row guard intact; added only the missing `productVariant` snapshot source.
5. Reasserted the current snapshot function owner and EXECUTE ACL: postgres owner, anon/PUBLIC denied, authenticated allowed.

No account, store, product, sale, purchase, debt, stock, cursor, or existing feed row was deleted or rewritten.

## 3. Post-change verification

Catalog queries after migration confirmed:
- mapping CHECK now includes `productVariant` and all 20 previous wire types;
- snapshot function contains the variant union;
- durable Phase 10 request table, advisory lock, and row-limit guard remain in the function;
- snapshot EXECUTE: anon=false, authenticated=true;
- private backfill receipt table has RLS enabled and forced;
- 8 durable backfill receipts exist, one for each current store;
- all 8 receipts record zero variants and no allocated revision;
- product variants remain 0;
- Auth users remain 10 and stores remain 8;
- Change Feed rows and sync transaction rows remain 6 each;
- sync state rows are now 8 because the two stores that previously had no state row received the required zero-revision state row before receipt creation;
- no critical Supabase issues were returned by the post-change issue scan.

## 4. Rollback-only live smoke test

A transaction-scoped smoke test was executed against one existing store using its current owner identity. Inside one explicit transaction it:
- inserted a temporary zero-stock piece product;
- invoked `apply_product_variant_sync_event` and verified the new `productVariant` mapping;
- verified the Change Feed trigger emitted the variant upsert;
- replayed the same local variant identity and verified the same remote ID was returned;
- called `begin_store_snapshot` twice with the same request key and verified the same snapshot ID/base revision;
- verified the snapshot contained exactly one matching variant row with consistent entity and store identity.

The transaction was explicitly rolled back. A post-rollback query confirmed zero persisted test products, variants, mappings, and snapshot request rows. This is a successful transactional smoke test, not a substitute for a full suite or two-session concurrency proof.

## 5. Explicit limits

- No test product, variant, mapping, feed row, or snapshot request remains in the live database.
- No real two-session concurrency harness was run. The lock ordering is aligned with the existing trigger, but the seven concurrency schedules from F14-57 remain an acceptance requirement.
- Client tests from F14-58/F14-59 remain authored but not run.
- No lint, typecheck, build, browser, IndexedDB, multi-device, or full financial regression suite was run.
- Existing non-critical Supabase warnings were not bulk-suppressed or blindly changed; several SECURITY DEFINER warnings require per-function authorization review rather than blanket revocation.
- No Vercel deployment, master merge, or branch activation occurred.

**Release status:** the two live server-side product-variant blockers (mapping CHECK and snapshot union) are repaired. The full Phase 14 release gate remains **NOT VERIFIED / HOLD** until client and server end-to-end, retry, and true concurrency acceptance tests pass.
