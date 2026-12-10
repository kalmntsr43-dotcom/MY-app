# Phase 10 isolated-scope validation report — 2026-12-10

## Decision

**HOLD — do not merge into master.** The isolated CI checks pass, but production-schema equivalence and legacy-client compatibility are not yet proven.

## Scope and safeguards

- Branch: `feature/phase-10-isolated-scope-2026-12-10`
- Master base remains `4cedce499ffcd1b74357f5bd1de1f45b8856f91f`.
- No merge, pull request, deployment, master modification, production database write, migration application to production, or data deletion/reset was performed.
- Supabase Development Branch creation was rejected because branching requires Pro or above. No branch was created and no hourly branch charge was incurred.
- Payroll migration `202612090014_phase6_employee_payroll_ledger.sql` is excluded from the isolated branch and Phase 10 test chain; it was not deleted or edited.

## Latest GitHub Actions run

Run: `48515706134`

Both jobs completed successfully:

### validate — success
- App tests, lint, TypeScript, and production build completed successfully.
- The run's validate job conclusion is `success`.

### database-integration — success
Every job step completed successfully:
- Set up job and checkout.
- Set up Supabase CLI.
- Start isolated local Supabase.
- Apply every migration present in the branch from an empty local database.
- SECURITY DEFINER privilege report.
- Database behavior and tenant-isolation tests.
- Concurrent Phase 10 cloud-link retry test.
- Stop local Supabase.

The database-integration job conclusion is `success`. The workflow run is therefore fully successful.

Important limitation: the local reset applies the migration files available in this branch. It does not reconstruct production-only migrations absent from the branch, so this success is not proof of production-ledger equivalence.

## Exact Git blob comparison for the 11 candidate migration files

The following 11 local files were compared by Git blob SHA across these three source refs:
- `feature/phase-9-security-design-gate-2026-12-09`
- `feature/phase-10-store-onboarding-2026-12-09`
- `feature/phase-10-premerge-prep-2026-12-10`

For every row, all three refs expose the same blob SHA. Equal Git blob SHA proves byte-for-byte identical file content across those three Git refs.

| Local file | Git blob SHA (all three refs) |
|---|---|
| `202612090003_add_product_variant_sync_capture_and_snapshots.sql` | `364ba56d7ac611bc981882bd7c944fa185983b9d` |
| `202612090004_variant_aware_sale_purchase.sql` | `6b498ece3de935e5384d5b231701fcda8825beb4` |
| `202612090005_product_variant_sync_create.sql` | `fb1cdec83733401b9950140624898c1ca8247e81` |
| `202612090006_variant_aware_returns.sql` | `66a377e6292e19183945655df93bb0a069ea0171` |
| `202612090007_variant_aware_credit_returns.sql` | `c2786b70eb3f9aacb19c5f74a73fc46e8f71ae40` |
| `202612090008_variant_aware_cancellations.sql` | `6276009930af8a403f0ea896110f7d5f063e4a07` |
| `202612090009_variant_aware_damage_and_counts.sql` | `7144a6b8e2f1458cab8891e10ee78cdc02b8450a` |
| `202612090010_limit_variants_to_piece_units.sql` | `f85c4f9cb19894bb41d311e33af21a01f359d077` |
| `202612090011_shared_product_attributes.sql` | `0e060a647b32303d6eba414b3e3f3b0a054f59fd` |
| `202612090012_product_variant_maintenance.sql` | `726b61c6395e5f86e876b62b1e170786fe2505fa` |
| `202612090013_category_profitability_snapshots.sql` | `f9056c7d70700446c4e53edfc9606e588f37eb36` |

This establishes exact equivalence between the three Git refs for those files. It does **not** establish equivalence to the production migrations with different version timestamps: the live migration ledger returns version/name metadata, not the SQL bodies or their checksums. Production-body equivalence remains unverified.

## Production-only migration sources still missing

The following 11 migration names appear in the production ledger but their SQL source files were not found in the migration trees of the five refs checked (master, isolated branch, phase-9 security branch, phase-10 original branch, and phase-10 prep branch):

- `20261209084547_day_close_sync`
- `20261209122133_expiry_lot_sync`
- `20261209122152_foreign_key_supporting_indexes`
- `20261209122157_guard_ledger_managed_catalog_fields`
- `20261209122200_prevent_catalog_tenant_reassignment`
- `20261209122202_protect_purchase_lots_after_inventory_adjustments`
- `20261209122204_inventory_adjustment_variant_product_integrity`
- `20261209122206_inventory_adjustment_lot_sync`
- `20261209122328_revoke_trigger_function_public_execute`
- `20261209122444_optimize_auth_rls_initplan_policies`
- `20261209123050_repair_purchase_expiry_and_lock_definer_grants`

No SQL body has been reconstructed or invented. The ledger metadata alone is insufficient to restore these migrations. An authoritative backup, deployment artifact, original repository ref, or other trusted source is still required.

## Phase 10 migrations and payroll exclusion

The isolated branch contains:
- `202612100001_phase10_security_privilege_closure.sql`
- `202612100002_phase10_snapshot_request_idempotency.sql`
- `20261210084721_phase10_cloud_link_rpc.sql`

The payroll migration `202612090014_phase6_employee_payroll_ledger.sql` remains outside the isolated branch's migration chain. No historical migration was renamed or retimestamped.

The three Phase 10 migrations passed the branch's local CI migration/test flow, but have not been certified against a reconstructed production-equivalent schema because the 11 production-only migration sources are unavailable.

## Legacy-client compatibility gate

The privilege-closure migration removes direct authenticated INSERT on `public.stores`. The legacy RPC `create_store_for_current_user(text,text,boolean)` is retained, but this does not prove every deployed older client uses that RPC instead of direct table insertion.

The repository does not provide a complete inventory of deployed APK/PWA/service-worker versions or external integrations. This compatibility gate remains open until supported client versions and their store-creation paths are inventoried and checked.

## Final merge recommendation

**HOLD / reject merge for now.** Reconsider only after:

1. Obtaining authoritative SQL bodies for the 11 production-only migrations.
2. Comparing the 11 candidate files against authoritative production migration bodies or checksums.
3. Reconstructing a local isolated chain that faithfully represents the production schema without rewriting historical migration identities.
4. Re-running app, database, concurrency, and SECURITY DEFINER checks on that reconstructed chain, with the three Phase 10 migrations included and payroll migration `202612090014` excluded from Phase 10 scope.
5. Documenting compatibility for all supported legacy client paths affected by revoking direct INSERT on `public.stores`.

No production write, merge, PR, deployment, master change, or data deletion/reset is authorized by this report.
