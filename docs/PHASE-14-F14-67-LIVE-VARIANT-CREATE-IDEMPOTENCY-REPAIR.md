# F14-67 — Production variant-create idempotency repair applied

**Status: APPLIED TO LIVE SUPABASE AND READ-BACK VERIFIED**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Pre-write HEAD:** `d195e220764f53b2d35b3887de6e8bc17fe804f1`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Live Supabase project:** `daftar-al-mahall` (`yazhaltlreodwbyeclus`)  
**Live migration version:** `20261210160206`  
**Live migration name:** `phase14_variant_create_idempotency_and_locking`

## 1. Preflight

Before applying the forward migration, read-only checks confirmed:
- `sync_event_receipts` had 0 rows;
- its entity-type CHECK allowed the five existing types and did not yet allow `productVariant`;
- no existing receipt values would be excluded by the replacement CHECK;
- `anon` and `authenticated` had no direct SELECT/INSERT privilege on the receipt table.

The migration's own preflight also refuses to replace the CHECK if any unexpected existing entity type is present.

## 2. Production migration applied

Applied `phase14_variant_create_idempotency_and_locking` to the existing live project (no Supabase development branch).

The migration:
1. extends the receipt entity-type CHECK with `productVariant`, preserving all existing values;
2. replaces `apply_product_variant_sync_event` with exact same-key receipt replay;
3. hashes the canonical request fields and rejects changed-payload reuse;
4. takes deterministic advisory locks for event identity and local variant identity;
5. rejects a conflicting local identity rather than returning an unrelated prior mapping;
6. inserts the variant, mapping, event receipt, and audit row atomically;
7. enforces authenticated user, store membership, and owner/manager role;
8. fixes the function owner to `postgres`, revokes PUBLIC/anon EXECUTE, and grants EXECUTE only to `authenticated`.

Supabase recorded the applied version as `20261210160206`. The GitHub migration source was renamed to exactly match that live version:
`supabase/migrations/20261210160206_phase14_variant_create_idempotency_and_locking.sql`.

## 3. Live read-back verification

After application, read-only checks confirmed:
- the receipt CHECK now includes `productVariant`;
- `apply_product_variant_sync_event` contains the advisory locks, idempotency conflict guard, and audit insert;
- function owner is `postgres`;
- `anon` cannot execute the function;
- `authenticated` can execute the intended RPC;
- receipt rows remain 0;
- audit rows remain 0.

No product variant create RPC was invoked against production during this repair. No product, variant, stock, sale, purchase, debt, or account record was created or changed by the smoke verification.

## 4. Test evidence

The same SQL migration body passed isolated empty-database replay and the full CI database suite in run `48586994777`:
- 24 SQL test files / 414 assertions passed;
- variant exactly-once concurrency and both snapshot lock orders passed;
- application tests, lint, and production build passed.

The only change after that run was renaming the migration file to the exact version recorded by live Supabase. A fresh CI run for the final renamed tree is pending.

## 5. Scope

- This was a forward-only schema/function migration on the existing project.
- No Supabase branch was created.
- No production business rows were deleted or rewritten.
- The migration ledger was updated only through Supabase's supported migration application action; no manual ledger edits.
- `master` was not modified or merged.
- No Vercel deployment was made.

**Disposition: F14-67 LIVE PRODUCT-VARIANT CREATE IDEMPOTENCY REPAIR APPLIED / READ-BACK VERIFIED. Full release remains on HOLD for employee/provenance replication, final security settings, and end-to-end acceptance.**
