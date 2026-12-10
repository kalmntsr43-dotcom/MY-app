# Production migration reconciliation — current status (2026-12-11)

## Baseline and evidence

- Repository: `kalmntsr43-dotcom/MY-app`
- Branch inspected: `master`
- Application commit validated by CI: `0de1458feb338e9e61565ffef2bf346bffec5342`
- Supabase project: `yazhaltlreodwbyeclus`
- Tracked files in `supabase/migrations`: 64
- Production migration ledger rows: 72
- Matching migration names: 62
- Matching names with different version prefixes: 14
- Production-applied names without active migration files: 10
- Local migration files without a matching production ledger name: 2

This is a source-history/reproducibility discrepancy. It is not evidence that production is corrupt.

## Ten production-only migration sources

The ten source files have been recovered and are archived under `docs/recovered-live-migrations/`, and exact applied SQL bodies have been recovered from the production migration ledger into `docs/recovered-live-ledger-bodies/`, outside the executable Supabase migration directory:

1. `20261209122133_expiry_lot_sync.sql`
2. `20261209122152_foreign_key_supporting_indexes.sql`
3. `20261209122157_guard_ledger_managed_catalog_fields.sql`
4. `20261209122200_prevent_catalog_tenant_reassignment.sql`
5. `20261209122202_protect_purchase_lots_after_inventory_adjustments.sql`
6. `20261209122204_inventory_adjustment_variant_product_integrity.sql`
7. `20261209122206_inventory_adjustment_lot_sync.sql`
8. `20261209122328_revoke_trigger_function_public_execute.sql`
9. `20261209122444_optimize_auth_rls_initplan_policies.sql`
10. `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`

The production ledger records the final repair as `20261209123050 / repair_purchase_expiry_and_lock_definer_grants`, while the recovered candidate filename was `20261209123000`. The exact live ledger bodies for the two historically important migrations are now archived under `docs/recovered-live-ledger-bodies/`:
- `20261209122133_expiry_lot_sync.sql` (55,314 characters)
- `20261209123050_repair_purchase_expiry_and_lock_definer_grants.sql` (12,731 characters)

The exact live expiry migration body differs from the candidate archived source: the candidate adds `expiry_date` to the historical `post_purchase` insertion, while the recorded live body does not. The later repair migration body is byte-for-byte equal to the recovered candidate and supplies the expiry-aware corrected implementation. Preserve both historical steps in that order; do not substitute the later implementation into the earlier migration or replay either migration against production.

## Fourteen version-drift pairs

The following migration names exist in both places but use different version prefixes. A name match is not proof of identical SQL:

- `add_product_variant_sync_capture_and_snapshots`: production `20261208233630`, repository `202612090003`
- `variant_aware_sale_purchase`: production `20261208234537`, repository `202612090004`
- `product_variant_sync_create`: production `20261208234800`, repository `202612090005`
- `variant_aware_returns`: production `20261208235223`, repository `202612090006`
- `variant_aware_credit_returns`: production `20261208235243`, repository `202612090007`
- `variant_aware_cancellations`: production `20261208235524`, repository `202612090008`
- `variant_aware_damage_and_counts`: production `20261208235720`, repository `202612090009`
- `limit_variants_to_piece_units`: production `20261209000058`, repository `202612090010`
- `shared_product_attributes`: production `20261209001401`, repository `202612090011`
- `product_variant_maintenance`: production `20261209003151`, repository `202612090012`
- `category_profitability_snapshots`: production `20261209004342`, repository `202612090013`
- `phase10_security_privilege_closure`: production `20261210100136`, repository `202612100001`
- `phase10_snapshot_request_idempotency`: production `20261210100140`, repository `202612100002`
- `phase10_cloud_link_rpc`: production `20261210100145`, repository `20261210084721`

The recorded SQL bodies in `supabase_migrations.schema_migrations.statements[1]` were compared with the corresponding repository sources: all 14 pairs match after whitespace normalization; 12 are byte-for-byte equal and two differ only in formatting. This resolves the SQL-body equivalence question for this set. Do not reapply or retimestamp these migrations; preserve their production version prefixes and keep the production ledger unchanged.

## Two repository-only migration files

### `202612080018_product_variants_canonical_foundation.sql`

The production catalog audit recorded that the product-variant table, expected columns, named constraints, core indexes, policies, and authenticated grants already exist. The migration is not recorded under this name in the production ledger. Do not apply it merely to create a matching ledger row. Its clean-install role and idempotency must remain part of the reconciliation review.

### `202612090014_phase6_employee_payroll_ledger.sql`

This is not deployed to production. It creates employee, pay-term, work-entry, and employee-ledger tables, but explicitly does not implement the trusted payroll command RPCs, employee sync receipt/mapping support, feed capture, snapshot projection, or two-device hydration.

The live project has no employee payroll tables. Keep this migration unapplied and employee cloud sync disabled. The local employee screen must continue to disclose that it is device-local and not suitable for cross-device or authoritative payroll use.

## Current production checks

- Restaurant activity migration is recorded in production.
- Variant maintenance guard and supporting-index migrations are recorded in production.
- The current production catalog check found 86 public foreign keys with supporting indexes.
- The current employee-table inventory found no employee/payroll/work tables.
- No production migration-ledger rows were inserted, deleted, repaired, or retimestamped during this reconciliation.
- No production business rows were deleted or rewritten.
- Security audit found excess `MAINTAIN`, `REFERENCES`, `TRIGGER`, and `TRUNCATE` privileges on public tables for `anon` and `authenticated`, inherited from default ACLs.
- Added `supabase/tests/270_api_role_table_privileges.test.sql`; its database integration and validation CI checks passed.
- Migration `202612110005_revoke_excess_table_privileges` was applied to production. Verification now finds zero public base tables (41 checked) where either API role retains any of those four excess privileges. Existing SELECT/INSERT/UPDATE/DELETE grants and RLS policies were not changed.
- Default privileges for the `postgres` migration role were corrected. Default privileges owned by `supabase_admin` remain overbroad; the connected database session is `postgres`, which is not a member of `supabase_admin`, so it cannot safely alter that role's defaults. Future tables created specifically by `supabase_admin` may inherit the excess privileges until an authorized `supabase_admin` session corrects them.
- Supabase advisor review: 57 public `SECURITY DEFINER` functions are executable by `authenticated`; all 57 set a fixed `search_path`. 56 directly reference `auth.uid()`; the remaining `is_store_manager_or_owner` helper delegates to `current_store_role`, which checks `auth.uid()` and account eligibility. No blanket EXECUTE revocation was applied because these are the application's authenticated RPC surface.
- Ten public tables flagged by the advisor as RLS-enabled without policies currently grant no SELECT/INSERT/UPDATE/DELETE privileges to `anon` or `authenticated`; three additional findings are in non-public internal schemas. These are currently closed by table grants as well as RLS.
- Advisor warnings about anonymous-auth policies remain for review because anonymous trial access is an existing product flow with dedicated tests. Leaked-password protection is reported disabled and must be enabled in Supabase Auth security settings by an authorized project administrator.

## Verification

GitHub Actions run `48669478358` on master commit `0de1458feb338e9e61565ffef2bf346bffec5342` completed successfully:
- validate: 54 test files, 495 tests passed; TypeScript, lint, and production build passed;
- database integration: clean local Supabase migration replay, database behavior and tenant-isolation tests, Phase 10 concurrent cloud-link retries, Phase 14 variant creation/snapshot race tests, and the new API-role privilege regression test passed.

This verifies the tracked migration chain on a clean disposable database. It does not prove that the production migration history is byte-for-byte reproducible.

## Release gates still open

1. Complete the remaining catalog comparison for the ten production-only migrations, focusing on exact overloads, grants, trigger bindings, policy definitions, and constraint validation state. Their source SQL and all ten applied bodies are now preserved; the expiry historical body and final repair body are verified against the live ledger.
2. Preserve the fourteen version-drift pairs at their production version prefixes; their stored SQL bodies have been proven equivalent after whitespace normalization.
3. Classify the canonical variant foundation migration without replaying it against production. The live resulting catalog is present, but no matching ledger entry exists.
4. Keep the employee payroll migration unapplied until the complete server/client sync vertical slice, append-only enforcement, authorization, receipt/mapping, feed/snapshot, and two-device tests are implemented.
5. Correct the `supabase_admin` default table privileges from an authorized `supabase_admin` session; the current connected `postgres` role cannot modify that role's defaults.
6. Obtain a restorable production backup and demonstrate restore in an isolated target before any production release migration.
7. Perform a final deployment/preview smoke test after the release candidate is selected.

**Disposition: CI is green; production migration reproducibility and release readiness remain blocked. No production schema change is authorized by this report.**
