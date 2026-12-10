# F14-75 — Production test-store cleanup and next execution gate

**Status: TEST DATA CLEANUP VERIFIED / EMPLOYEE-SYNC MIGRATION STILL BLOCKED**
**Date:** 2026-12-10
**Repository baseline:** `master` at `d474cebe2de6f77e52979b8ce5e07e2456b2d260`
**Live Supabase project:** `yazhaltlreodwbyeclus`

## 1. Scope and authorization

The project owner explicitly confirmed that all eight rows in `public.stores` were their own test stores, not real merchants' stores, and explicitly instructed their deletion from the production database to clear test data. The cleanup was restricted to those eight store IDs. Authentication users were not deleted.

## 2. Pre-cleanup inspection

Read-only inspection found:
- 8 rows in `public.stores`.
- No product, customer, supplier, sale, or purchase records.
- Test-only dependent rows existed in store memberships and sync metadata, including `store_sync_change_log`, `store_sync_state`, `store_sync_transactions`, and `phase10_private.product_variant_feed_backfills`.
- The `stores` table had an `AFTER DELETE` sync-capture trigger. Its function attempted to upsert a `store_sync_state` row for the deleted store, which violated the foreign key back to `stores` and aborted the first delete attempt. That transaction rolled back; no store was deleted by the failed attempt.

## 3. Cleanup execution

A single transactional SQL block:
1. Temporarily disabled only `trg_capture_store_sync_change` on `public.stores`, because recording a tombstone for a store being physically removed is invalid for this explicit test-data reset and the trigger's current implementation cannot handle the delete.
2. Deleted exactly the eight explicitly confirmed test store IDs.
3. Raised an exception unless exactly eight rows were deleted.
4. Re-enabled `trg_capture_store_sync_change` before transaction completion.

No trigger function, foreign key, RLS policy, migration ledger, or authentication setting was changed. The owner-membership trigger was not disabled. The deletion was not a broad table truncate.

Deleted store IDs:
- `6b5fc81b-dd09-4748-bdd1-efb249c2640e`
- `a5fc6d5d-c9b4-40ac-8d88-5ed65362859e`
- `c74bab6d-261c-4839-902b-1225c06a23cf`
- `03b3b6ea-5ccb-4124-8862-0597fa45c905`
- `bdfe6c6c-9855-4404-abe4-bf384660018d`
- `5d2c78ec-44a9-4585-8b17-8d4ab83b01d3`
- `cdad98bc-c1f4-4924-8844-8895169a9110`
- `7da3ea1a-6ee1-47e0-afe1-d87c11039d5e`

## 4. Post-cleanup verification

A separate read-only query after commit returned:
- `public.stores`: 0 rows.
- `auth.users`: 10 rows preserved.
- `public.store_memberships`: 0 rows.
- `public.store_sync_change_log`: 0 rows.
- `public.store_sync_state`: 0 rows.
- `public.store_sync_transactions`: 0 rows.
- `phase10_private.product_variant_feed_backfills`: 0 rows.
- `phase10_private.store_snapshot_requests`: 0 rows.
- `private.store_link_requests`: 0 rows.
- The store sync capture trigger state is `O` (enabled).

A further read-only verification returned zero stores, zero products, zero sales, and zero purchases. Ten authentication users remained.

## 5. Production migration gate — not cleared

This cleanup does not reconcile the migration ledger and does not authorize replaying historical migrations.

The prior F14-72 evidence remains the controlling gate:
- Live migration ledger: 64 entries.
- Repository migration files: 55.
- 54 names match; 14 of those have version drift; 10 live names lack same-name source files; one local migration has no same-name live entry.
- The local `202612080018_product_variants_canonical_foundation.sql` must not be replayed merely because its local migration-ledger entry is absent; its objects already exist in the live catalog.
- The live schema still has no employee tables.
- Employee support must be delivered as a complete forward-only slice: schema and constraints, authenticated/authorized RPCs, idempotency receipts, identity mappings, feed/snapshot projection, local outbox producers and dispatch, dependency handling, retry/recovery behavior, and two-device acceptance tests.
- No Supabase CLI workspace is available through the current GitHub/Supabase connector session. Therefore a CLI-generated migration timestamp and a clean isolated replay cannot be honestly claimed here.

## 6. Next actions

1. Reconcile the canonical migration source history in the actual project workspace without renumbering applied migrations or editing the live migration ledger by hand.
2. Generate the employee migration using the Supabase CLI after that reconciliation.
3. Replay the full migration set against an empty isolated PostgreSQL/Supabase database and compare the resulting schema with the live catalog.
4. Implement and test the complete employee sync vertical slice.
5. Apply the reviewed forward-only migration to production only after the isolated replay, authorization review, and CI gates pass.
6. Configure leaked-password protection in Supabase Dashboard Authentication settings; the current connector does not expose this setting.
7. Do not deploy to Vercel as part of this cleanup.

## 7. Safety record

- The eight owner-confirmed test stores and their dependent test records were deleted.
- All ten authentication users were preserved.
- No real merchant records were identified in the inspected business tables.
- No sales, purchases, products, customers, or suppliers were present before cleanup.
- The sync capture trigger was re-enabled and verified enabled.
- No SQL migration was applied, no migration history was rewritten, no production RPC or policy was modified, and no Vercel deployment was initiated.

**Disposition: TEST-STORE CLEANUP COMPLETE AND VERIFIED. PRODUCTION EMPLOYEE-SYNC MIGRATION REMAINS ON HOLD UNTIL CANONICAL MIGRATION HISTORY AND ISOLATED REPLAY ARE COMPLETE.**
