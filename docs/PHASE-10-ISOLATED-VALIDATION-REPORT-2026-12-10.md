# Phase 10 isolated-scope validation report — 2026-12-10

## Decision

**HOLD — do not merge into master.** This report records successful isolated CI checks, but does not claim production-schema equivalence or production migration readiness.

## Scope and safeguards

- Branch: `feature/phase-10-isolated-scope-2026-12-10`
- Base: `master` at `4cedce499ffcd1b74357f5bd1de1f45b8856f91f`
- Current branch head before this report: `b0aca99b1a4206384c8c7c25813c11d4e2726537`
- No merge, pull request, deployment, master modification, production database write, migration application to production, or data deletion/reset was performed.
- The Supabase Development Branch attempt was rejected because branching requires Pro or above. No branch was created and no hourly branch charge was incurred.
- Payroll migration `202612090014_phase6_employee_payroll_ledger.sql` remains excluded from this isolated branch and from its Phase 10 migration chain; it was not deleted or edited.

## Verified isolated CI run

GitHub Actions run: `48513990763`  
Tested commit: `cf0f1a348c915494b1d879ded6dbc8ca5af3aa8c`  
The current branch head `b0aca99b1a4206384c8c7c25813c11d4e2726537` adds only a comment to the workflow; its diff contains no executable code or migration changes.

Both jobs completed successfully:

### validate
- `npm test`: 308/308 tests across 37 files.
- Lint: 0 errors, 44 warnings.
- TypeScript check: success.
- Production build: success.

### database-integration
- Supabase CLI started an isolated local Supabase stack.
- `supabase db reset --local` applied the branch's available migration chain from an empty local database successfully.
- SECURITY DEFINER privilege report completed successfully.
- Database behavior and tenant-isolation tests: 392/392 across 22 files.
- Phase 10 concurrent cloud-link retry test succeeded, including created/replayed idempotency behavior.
- Local Supabase stack was stopped successfully.

These results verify the migration files present in this branch and the tests present in this branch. They do **not** verify that the branch contains every migration currently recorded in the live production ledger.

## Production-ledger reconciliation still open

The production ledger has 59 versions. The repository's local migration filenames show 11 possible name matches for files `202612090003` through `202612090013`, but the version timestamps differ. A name match is not proof that SQL bodies are identical.

The following 11 production migration sources are still absent from the isolated branch's migration directory and have not been recovered or recreated:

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

The live migration ledger exposes version/name metadata, not SQL bodies. No missing SQL body has been invented. The 11 possible name matches still require source-level body comparison against authoritative historical source/backup.

## Phase 10 migration status

The branch contains the three Phase 10 migrations:

- `202612100001_phase10_security_privilege_closure.sql`
- `202612100002_phase10_snapshot_request_idempotency.sql`
- `20261210084721_phase10_cloud_link_rpc.sql`

The local CI reset/test passed for the branch's available migration chain. Because the 11 production-only migrations are not present, this is not yet a faithful reconstruction of the live production schema. Therefore the three migrations have **not** been certified against a production-equivalent schema.

## Legacy-client compatibility gate

The privilege-closure migration removes direct authenticated INSERT on `public.stores`. The legacy RPC `create_store_for_current_user(text,text,boolean)` is retained, but that alone does not prove every deployed older client uses the RPC rather than direct table insertion.

The repository does not provide a complete inventory of deployed APK/PWA/service-worker versions or external integrations. This compatibility gate remains open until supported client versions and their store-creation paths are inventoried and checked.

## Final merge recommendation

**Reject/hold merge for now.** Reconsider only after:

1. Recovering the authoritative SQL source for the 11 production-only migrations and comparing the 11 candidate matches by exact SQL body/checksum.
2. Reconstructing a local isolated migration chain that faithfully represents the production schema without rewriting historical migration identities.
3. Re-running application, database, concurrency, and SECURITY DEFINER checks on that reconstructed chain, with the three Phase 10 migrations included and payroll migration `202612090014` excluded from the Phase 10 scope.
4. Documenting compatibility for every supported legacy client path affected by revoking direct INSERT on `public.stores`.

No production write, merge, PR, deployment, master change, or data deletion/reset is authorized by this report.
