# Production migration reconciliation — 2026-12-10

## Scope and safety

This is a read-only comparison between the Supabase migration ledger for the intended project and the tracked `supabase/migrations` directory on `feature/phase-14-f14-79-employee-server-sync-2026-12-10`. No production SQL was executed, no migration ledger rows were inserted/deleted, and no application data was changed.

Project ref inspected: `yazhaltlreodwbyeclus`.

## Observed counts

- Production migration ledger: **64** rows.
- Tracked migration files on the branch: **55**.
- Exact version + migration-name matches: **40**.
- Same migration name but different version prefix: **14**.
- Production ledger migrations with no matching tracked file/name: **10**.
- Tracked migration file with no matching production ledger name: **1**.

The discrepancy is not simply "nine missing migrations": there are ten production-applied migrations whose source files are absent, fourteen new branch migration versions awaiting application, and one branch-only canonical foundation file.

## Same migration name, different version prefix

| Production ledger version | Tracked file version | Migration name |
|---|---|---|
| 20261208233630 | 202612090003 | add_product_variant_sync_capture_and_snapshots |
| 20261208234537 | 202612090004 | variant_aware_sale_purchase |
| 20261208234800 | 202612090005 | product_variant_sync_create |
| 20261208235223 | 202612090006 | variant_aware_returns |
| 20261208235243 | 202612090007 | variant_aware_credit_returns |
| 20261208235524 | 202612090008 | variant_aware_cancellations |
| 20261208235720 | 202612090009 | variant_aware_damage_and_counts |
| 20261209000058 | 202612090010 | limit_variants_to_piece_units |
| 20261209001401 | 202612090011 | shared_product_attributes |
| 20261209003151 | 202612090012 | product_variant_maintenance |
| 20261209004342 | 202612090013 | category_profitability_snapshots |
| 20261210100136 | 202612100001 | phase10_security_privilege_closure |
| 20261210100140 | 202612100002 | phase10_snapshot_request_idempotency |
| 20261210100145 | 20261210084721 | phase10_cloud_link_rpc |

These are **14 pending branch migration versions**: the production ledger has the older version for the same migration name, but not the branch's version. Treat each as a new migration to review and apply in order, not as an already-applied migration and not as a file-renaming exercise. The current SQL may contain corrections/updates beyond the older production migration. Each pending file must be tested against the current production schema before application.

## Production migrations with no matching tracked source file

- 20261209122133 — expiry_lot_sync
- 20261209122152 — foreign_key_supporting_indexes
- 20261209122157 — guard_ledger_managed_catalog_fields
- 20261209122200 — prevent_catalog_tenant_reassignment
- 20261209122202 — protect_purchase_lots_after_inventory_adjustments
- 20261209122204 — inventory_adjustment_variant_product_integrity
- 20261209122206 — inventory_adjustment_lot_sync
- 20261209122328 — revoke_trigger_function_public_execute
- 20261209122444 — optimize_auth_rls_initplan_policies
- 20261209123050 — repair_purchase_expiry_and_lock_definer_grants

These ten applied production changes are not represented by matching files in the current branch or master migration directory. Their live objects must be inventoried and their original SQL recovered/reconstructed before the repository can be declared reproducible or a normal `db push` can be trusted.

## Tracked file without matching production ledger name

- 202612080018 — product_variants_canonical_foundation

This file is present in the branch and is required for a clean local migration run, but there is no ledger row with this version/name in production. It must be classified as a clean-install baseline/prerequisite or a genuinely unapplied migration. Do not apply it to production based only on the filename.

## Safe reconciliation sequence

1. Preserve the production ledger exactly as observed; do not use `db push`, `migration repair`, or direct edits to `supabase_migrations.schema_migrations` during reconciliation.
2. Recover the ten missing SQL sources from the originating commit/artifact or reconstruct them from catalog definitions, then review each definition and its grants.
3. For the fourteen timestamp-drift pairs, prove semantic equivalence before aligning filenames/version prefixes. A name match alone is insufficient.
4. Determine the role of `202612080018_product_variants_canonical_foundation.sql` and ensure it does not duplicate the production variant migrations.
5. Build a disposable clean database from the reconciled migration directory and compare schema, functions, triggers, indexes, constraints, RLS policies and grants against the production catalog.
6. Only after that comparison passes, prepare a reviewed forward-only production migration plan with backup/restore evidence and an explicit execution approval.

## Release gate

**Blocked:** the migration directory is not yet a trustworthy, reproducible representation of the production schema. This is a repository/source-of-truth issue, not evidence that production is corrupt. Production remains untouched. PR #14 must not be merged and no production migration should be applied until this gate is closed.


## Read-only catalog evidence recovered from production

The following live objects are present and can be used to reconstruct/review the missing migration source. This is an inventory, not a substitute for the original migration SQL:

- `expiry_lot_sync`: `lot_allocations` JSONB columns exist on `damages`, `sale_lines`, `sale_return_lines`, and `stock_counts`, with array-shape checks and GIN indexes. The live catalog also contains `purchase_lines_store_product_expiry_idx`.
- `foreign_key_supporting_indexes`: 25 indexes with the `fkidx_*` prefix are present, covering store/customer/supplier and document-line foreign-key paths (including payment allocations, purchases/returns, sales/returns, stock counts, memberships and suspended carts).
- `guard_ledger_managed_catalog_fields`: a trigger function is attached to `products`, `customers`, and `suppliers`; it blocks browser/API changes to ledger-managed stock and balances.
- `prevent_catalog_tenant_reassignment`: a trigger function is attached to `products`, `customers`, and `suppliers`; it prevents changing row identity or `store_id`.
- `protect_purchase_lots_after_inventory_adjustments`: live triggers protect purchase cancellation/returns after inventory adjustments and sold-lot consumption, using functions `prevent_cancel_purchase_after_inventory_adjustment`, `prevent_return_of_adjusted_purchase_lot`, and `prevent_reversal_of_sold_purchase_lot`.
- `inventory_adjustment_variant_product_integrity`: composite variant/product/store foreign keys exist for `damages` and `stock_counts`. Both are currently **NOT VALID**. Their related tables currently contain zero rows, so a future reviewed forward migration can validate them after all prerequisites are reconciled.
- `inventory_adjustment_lot_sync`: production exposes both legacy and lot-aware overloads of `apply_inventory_damage_sync_event`, plus `apply_inventory_damage_variant_sync_event`; exact overload definitions and grants still need comparison with tracked migration SQL.
- `revoke_trigger_function_public_execute`: all nine trigger-returning functions inventoried in the public schema report EXECUTE=false for PUBLIC, anon, and authenticated.
- `optimize_auth_rls_initplan_policies`: policy expressions on account access, activation redemptions, profiles, memberships, and stores use scalar subselects around `auth.uid()` in the inspected policies.
- `repair_purchase_expiry_and_lock_definer_grants`: the live catalog exposes purchase/expiry-related RPC overloads and helper functions. The exact function-body and per-overload grant comparison remains outstanding; do not infer equivalence from function names alone.

Relevant data-presence check: `stores`, `products`, `damages`, `stock_counts`, `sale_lines`, `sale_return_lines`, `purchase_lines`, and `purchase_return_lines` each returned **0 rows** during this read-only inspection. This confirms no current rows in those specific tables; it does not authorize deleting the 16 account/access/admin rows noted in the commercial audit.

### Remaining source-recovery work

The live catalog evidence above narrows the reconstruction work, but it does not establish byte-for-byte or semantic equivalence for every missing migration. Recover original source where possible; otherwise create reviewable forward migrations from the live definitions, with explicit grants, policies, trigger bindings, index definitions, constraint validation state, and local clean-install tests. Do not add no-op placeholder files or alter the migration ledger to make the counts appear aligned.


## Canonical product-variant foundation compatibility check

A read-only comparison of `202612080018_product_variants_canonical_foundation.sql` with production found that the `product_variants` table columns, named constraints, three RLS policies, core indexes, and authenticated grants match the file's expected state. The corresponding variant foreign keys on sale/purchase lines, stock movements/counts, damages, and returns are already present under the expected names. `authenticated` has SELECT/INSERT/UPDATE; `anon` has none.

This makes the file appear idempotent against the inspected production catalog. It has **not** been applied: it drops/recreates the three policies within its transaction and still needs to pass the full compatibility workflow and be included in the reviewed migration sequence. The extra live index `product_variants_store_product_id_uq` is present in addition to the foundation file's indexes.


## Recovery progress — 2026-12-10

The ten missing migration source files were located in the historical repository tree at commit `6a9b895933d96984f98a3f17fe5552f48b834f08` (branch `development/audit-remediation-2026-12-09`) and copied without editing into `docs/recovered-live-migrations/` on the active Phase 14 branch. This preserves the recovered source for review without making it executable by Supabase migration tooling.

Recovered files:
- `20261209122133_expiry_lot_sync.sql`
- `20261209122152_foreign_key_supporting_indexes.sql`
- `20261209122157_guard_ledger_managed_catalog_fields.sql`
- `20261209122200_prevent_catalog_tenant_reassignment.sql`
- `20261209122202_protect_purchase_lots_after_inventory_adjustments.sql`
- `20261209122204_inventory_adjustment_variant_product_integrity.sql`
- `20261209122206_inventory_adjustment_lot_sync.sql`
- `20261209122328_revoke_trigger_function_public_execute.sql`
- `20261209122444_optimize_auth_rls_initplan_policies.sql`
- `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`

**Important version discrepancy:** the production ledger records the final migration as version `20261209123050`, while the recovered historical filename is `20261209123000`. The source is preserved under its historical name; do not move it into `supabase/migrations` or run it until the SQL content is compared with the live function definitions and the ledger version discrepancy is resolved.

**Stage F17 status: source recovery located and archived; semantic review and migration-directory restoration remain open.** No production SQL or migration-ledger changes were made.


## Verification addendum — recovery integrity and Phase 15 syntax repair

- Compared Git blob IDs for all ten recovered SQL files against the historical source commit `6a9b895933d96984f98a3f17fe5552f48b834f08`: all ten are byte-identical. They remain archived outside `supabase/migrations` pending compatibility review.
- Read-only production catalog query confirms the ledger version/name pair for the final recovered source is `20261209123050 / repair_purchase_expiry_and_lock_definer_grants`, while the historical source filename is `20261209123000_...`. Do not rename based only on the timestamp; preserve the ledger mapping and investigate the source-history discrepancy before migration activation.
- Read-only production inspection confirms `post_purchase(uuid,date,bigint,bigint,bigint,text,jsonb,uuid)` is SECURITY DEFINER with `search_path=pg_catalog, public`, anon EXECUTE=false, authenticated EXECUTE=true. Its live `pg_get_functiondef` matches the recovered function body, including expiry_date support.
- The first Phase 14/15 run reached Phase 15 and failed on SQL parser syntax in CASE comparisons (not on a failed authorization assertion). Parentheses were added around the CASE expressions in `scripts/phase15/assert-runtime-identity.sql` in commit `cc30e78375c21c5ef72f8bfbcaeb83062cd6d256`. A new isolated verification run `48633365727` was automatically started for that commit; its result is pending.

**F17 remains open:** the ten files are safely recovered and byte-verified, but full semantic review of all ten and safe restoration to the migration directory have not been completed. No production writes were performed.

## Final isolated verification evidence — 2026-12-10

- Commit under verification: `7ea00056c6209990fe6c1281e9b649b3951371db`.
- Workflow run `48633827077`: **success**. The `validate` job passed unit tests, lint, and production bundle build. The `database-integration` job passed clean local Supabase startup, application of every tracked migration to an empty database, SECURITY DEFINER privilege reporting, database behavior and tenant-isolation tests, concurrent Phase 10 cloud-link retries, and Phase 14 product-variant creation/snapshot race tests.
- Workflow run `48633827076`: **success**. The isolated Phase 14 concurrency + Phase 15 identity/RLS workflow passed clean local Supabase startup, application of repository migrations, synthetic Auth identity setup, cloned isolated database, concurrency tests, activation-code single-use race, Phase 15 identity/RLS matrix, evidence upload, and teardown.
- Production catalog read-only checks: all 34 specifically inventoried supporting/guard indexes are present and report `indisvalid=true` and `indisready=true`; all nine specifically inventoried RLS policies are present. The 11 specifically inventoried trigger functions are present. Across all 66 public SECURITY DEFINER functions, anon EXECUTE count = 0 and PUBLIC EXECUTE count = 0.
- The live `post_purchase(uuid,date,bigint,bigint,bigint,text,jsonb,uuid)` definition was compared with the recovered historical function body and matches, including expiry-date parsing and persistence; anon and PUBLIC execute are false, authenticated execute is true.
- PR #14 deploy preview is ready at `https://deploy-preview-14--my-app-h6dk.netlify.app`. Vercel checks still fail because the Vercel account reports deployment rate limiting for 24 hours; this is not a code-test failure.
- PR #14 remains open and Draft. No merge, production migration, or production write was performed.

**Verification status:** application tests, clean migration application, database integration, Phase 14 concurrency, and Phase 15 identity/RLS gates have passed on the current commit. **F17 is not closed yet**: recovered historical SQL remains archived outside the active migration directory until the complete function-overload, trigger binding, constraint validation-state, and timestamp discrepancy review is reconciled. F18 must compare the 14 proposed migrations against production catalog state before any activation. Production backup/restore proof is also still required before release.

## F18 catalog compatibility review — same-name/version drift

The existing F14-54 authoritative ledger report was re-reviewed against the current release gate. Its 14 same-name/different-version pairs are the 11 variant-family migrations and three Phase 10 migrations listed in section 4 of `docs/PHASE-14-F14-54-MIGRATION-LEDGER-RECONCILIATION.md`. Their current Git source files must not be replayed or retimestamped to mimic the live ledger.

The previously recorded read-only catalog comparison for this candidate set found:
- 34 expected indexes and 10 policies present;
- expected triggers present and enabled;
- 17 of 18 function-definition occurrences match after whitespace normalization;
- the remaining occurrence is an earlier function definition superseded by the later inventory-adjustment lot-sync migration;
- the Phase 10 live ledger versions are present, but historical SQL-body checksums for those three deployments were not obtained.

Additional current read-only checks on the active project confirm:
- all 34 inventoried support/guard indexes exist and are valid/ready;
- all 9 policies in the explicit current verification set exist;
- all 11 inventoried trigger functions exist;
- all 66 public SECURITY DEFINER functions have zero anon EXECUTE grants and zero PUBLIC EXECUTE grants;
- the recovered `post_purchase` definition matches the live function body, and its ACL is authenticated-only.

**F18 disposition: RESULTING-CATALOG COMPATIBILITY SUBSTANTIALLY VERIFIED / HISTORICAL SOURCE PROVENANCE HOLD.** The available evidence supports that the expected resulting objects are present and selected function bodies match. It does not prove historical SQL-body checksums for all 14 timestamp-mismatched migrations. Do not reapply them, rename them, alter the production ledger, or infer that a clean replay is equivalent to production history.

## Release-gate update

- F19 (isolated Phase 15 identity/RLS matrix): **PASS** on run `48633827076`.
- Standard validation + database integration: **PASS** on run `48633827077`.
- F17: original source recovery is complete for the ten archived live-only files, but the final migration-version provenance and complete semantic reconciliation remain open.
- F18: catalog compatibility evidence recorded above; historical source provenance remains open.
- F20: backup plus actual restore proof has **not** been performed. The available connected Supabase actions do not provide a safe read-only way to retrieve a restorable backup artifact; do not invoke project restore as a substitute for a verified backup.
- F21: PR remains Draft/open. Netlify preview is ready; Vercel deployments are rate-limited. No merge or production deployment is authorized by this evidence.

## Supabase advisor review — 2026-12-10 (read-only)

- Project metadata: `ACTIVE_HEALTHY`, PostgreSQL `17.12.0.002`; live migration listing contains 62 applied records.
- Health advisors returned no findings.
- Security advisor reports 13 RLS-enabled tables without policies. These tables are private/internal or admin-only surfaces; absence of policies means direct client access is denied by RLS. Keep this fail-closed posture unless a documented client use case requires a narrowly scoped policy.
- Security advisor reports 55 authenticated-executable SECURITY DEFINER functions. This is a warning requiring per-RPC authorization review, not proof of exposure. The repository's Phase 15 RPC classification distinguishes app-admin-only, owner/manager, cashier, active-member, and internal functions. Runtime Phase 15 matrix passed. A separate production catalog check found zero anon EXECUTE and zero PUBLIC EXECUTE grants across all 66 public SECURITY DEFINER functions.
- The advisor emitted anonymous-access warnings for several membership-scoped policies. Direct `pg_policies` inspection found no policy whose role list includes `anon` or `public`; the inspected policies are `authenticated` only. Treat those advisor entries as false positives pending a platform-advisor clarification, not as a reason to loosen or rewrite RLS.
- Auth leaked-password protection is reported disabled. This is an Auth configuration hardening item for the project dashboard; it was not changed.
- Performance advisor reports 22 foreign keys without covering indexes and 26 indexes with zero recorded scans. Do not delete unused indexes: several are protective FK/tenant/lot indexes, and low/zero workload counters do not establish redundancy. Prioritize the missing FK indexes only after query-plan and write-cost review.
- No advisor remediation, SQL write, DDL, RLS change, index change, Auth setting change, or production data change was performed.
