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


## Follow-up: remaining remote branch and Git-history search (2026-12-10)

All 33 branch names returned by the repository branches endpoint were accounted for: the five refs documented above had already been checked, and the remaining 28 branch trees were inspected recursively. Two additional branch names use the compact spelling `feature/phase10-...` (without the hyphen after `phase`); these were checked separately and were not treated as aliases without inspecting their commit trees.

### Result: the 11 production-ledger migration sources are present in GitHub branches

The following five branches contain the candidate set of all 11 production-ledger migrations:
- `development/audit-remediation-2026-12-09`
- `design/phase-2-today-2026-12-09`
- `security/phase-1-hardening-2026-12-09`
- `preview/phase-2-plus-auth-2026-12-09`
- `fix/auth-login-inputs-2026-12-09`

Ten files use the exact versioned filenames recorded in the production ledger. The eleventh is a timestamp mismatch: Git contains `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`, while the production ledger records `20261209123050_repair_purchase_expiry_and_lock_definer_grants`. Do not rename or retimestamp either version based on this discovery.

The Git blob SHAs below were inspected in four of the five branches (development/audit-remediation, design/phase-2-today, security/phase-1-hardening, and preview/phase-2-plus-auth); each of those four refs has the same SHA for every corresponding file, proving byte-for-byte identity across those four refs. The fifth branch (fix/auth-login-inputs) has the same 11 paths, but its blob SHAs were not independently compared in this pass.

| Git file | Blob SHA (identical across the four verified refs) |
|---|---|
| `20261209084547_day_close_sync.sql` | `65ffe68523c573a200318c2a5c941c9d748dc90a` |
| `20261209122133_expiry_lot_sync.sql` | `afc587513f8062b5106b18259c10000eb0d062f8` |
| `20261209122152_foreign_key_supporting_indexes.sql` | `ee972f3ede1fe77948dae194bfad491114f7c713` |
| `20261209122157_guard_ledger_managed_catalog_fields.sql` | `674b527897d8aee7d6a7b31ecfbd4de2ca9d7129` |
| `20261209122200_prevent_catalog_tenant_reassignment.sql` | `8f428901a874538847ae0b83df50ce36b5de65d4` |
| `20261209122202_protect_purchase_lots_after_inventory_adjustments.sql` | `aaece7f723cf7d4ca3d9a499b77c9643f32a29f9` |
| `20261209122204_inventory_adjustment_variant_product_integrity.sql` | `34e8b659a3fa80660dfda597a84934ba4859d2b3` |
| `20261209122206_inventory_adjustment_lot_sync.sql` | `00ff6220be208bbfd4fdfaff19c145a8b70979be` |
| `20261209122328_revoke_trigger_function_public_execute.sql` | `944c17ca3cd3dd1683092896eef23c8e857a91a3` |
| `20261209122444_optimize_auth_rls_initplan_policies.sql` | `cd0df69fe365fd377decdda9ad5dc7c0908b88aa` |
| `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql` | `eb690cfa7803e6d704d272540013395d39653182` |

### Git history and tags

- The day-close file has a path-history commit `2e416e8ad6328f33c0a4e3148499f2134da93cb3` (2026-12-09 08:45:56 UTC), message: “Align day close migration filename with applied Supabase version”.
- The repair file with Git version `20261209123000` has commit `e7840e9f475861596e6d83af5c35a3a4f15ce1af` (2026-12-09 12:30:40 UTC), message: “Repair purchase expiry insert and harden definer grants”.
- A path-history query for the production version `20261209123050_repair_purchase_expiry_and_lock_definer_grants.sql` returned no commit on the inspected branch.
- The repository tags endpoint returned an empty list.

### Important boundary: source found is not production-body equivalence

The candidate SQL files are now recoverable from GitHub branch refs; therefore the earlier statement that all 11 sources were missing from the remote repository is superseded. However, the production migration ledger exposed version/name metadata only in the read-only inspection available for this review. No authoritative production SQL body or checksum was retrieved. Thus:
- Ten files have production-matching versioned filenames and were byte-identical across four Git refs.
- The repair file has a 50-second version mismatch and requires authoritative resolution.
- None of these facts alone proves that the Git SQL bodies are identical to the SQL actually applied to production.

The next safe step is to retrieve an authoritative production migration-body export or deployment backup, then compare each candidate body and resolve the repair timestamp discrepancy. Do not apply, rename, retimestamp, or rewrite any migration as part of that comparison.

No merge, PR, deployment, master modification, production database write, production migration application, or data deletion/reset was performed during this follow-up.


## Read-only production catalog comparison (2026-12-10)

Target project was confirmed as `yazhaltlreodwbyeclus`, status `ACTIVE_HEALTHY`, PostgreSQL 17.12. All database inspection below used SELECT/catalog reads only. No production writes, DDL, migration application, deletes, or resets were executed.

### Production migration ledger

The read-only migration listing confirms all 11 production versions are recorded, including the final repair entry:
`20261209123050 / repair_purchase_expiry_and_lock_definer_grants`.
This confirms the production ledger identity, but the listing exposes version/name metadata, not the historical SQL text or checksum.

### Catalog state corresponding to the 11 candidate files

- All **34 of 34** expected indexes named by the candidate migration set are present in `public`.
- All **10 of 10** policies introduced/rewritten by the candidate set are present, with the expected table, command, authenticated role, and policy predicates from the source SQL.
- The expected expiry/lot-allocation columns are present: `purchase_lines.expiry_date`, and `lot_allocations` on `sale_lines`, `sale_return_lines`, `damages`, and `stock_counts`; the expected JSON array check constraints are present on sale and sale-return lines.
- The expected trigger set is present and enabled on the relevant tables, including catalog ledger-field guards, tenant-reassignment guards, sale-lot validation, and purchase-return/cancellation guards.
- The four trigger-only functions named in `20261209122328_revoke_trigger_function_public_execute.sql` have ACL `{postgres=X/postgres}`; catalog privilege checks report `anon=false`, `authenticated=false`, and `PUBLIC=false` for each.
- A catalog-wide check found no public-schema SECURITY DEFINER function executable by `anon` or `PUBLIC`, consistent with the privilege-hardening intent of the repair migration.

### Function-body comparison

The function bodies in the Git candidates were compared with live `pg_get_functiondef` output. Whitespace/formatting was normalized for comparison; this is a semantic body comparison, not a byte-for-byte historical migration-file checksum.

- **17 of 18 function-definition occurrences match** the current live function bodies after whitespace normalization.
- The one non-match is the earlier definition of `prevent_cancel_purchase_after_inventory_adjustment()` in `20261209122202_protect_purchase_lots_after_inventory_adjustments.sql`. The later migration `20261209122206_inventory_adjustment_lot_sync.sql` replaces it with a refined definition; the current live body matches that later definition. This is an expected migration sequence, not evidence of drift.
- The live `post_purchase(uuid,date,bigint,bigint,bigint,text,jsonb,uuid)` body matches the Git candidate body in `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`. It also matches the corresponding body introduced in the earlier expiry migration.
- The day-close function body differs only in formatting/whitespace after normalization; its behavior/body tokens match. PostgreSQL's deparser omits an explicit `SECURITY INVOKER` clause because that is the default, while the live function is not SECURITY DEFINER and has the expected `public` search path.

### What this proves—and what it does not

The live catalog is strongly consistent with the schema, routines, policies, triggers, indexes, and privilege effects described by the 11 Git candidate migrations. In particular, the key repaired `post_purchase` implementation and current privilege state agree with the Git source named `09123000`, while the production ledger records the migration under `09123050`.

However, PostgreSQL catalogs represent the **current resulting state**, not a preserved copy of every historical migration file. Later migrations can replace function bodies or alter objects. The migration listing does not expose the exact SQL text/checksum that was executed for `09123050`. Therefore it is not possible from these read-only catalog queries alone to certify byte-for-byte equality between each historical Git migration file and the SQL text originally applied to production, or to prove why the repair migration's recorded timestamp differs by 50 seconds.

**Merge decision remains HOLD.** The production catalog comparison substantially reduces uncertainty and supports the candidate sources, but exact historical SQL equivalence for all 11 migrations—and authoritative resolution of the `09123000` versus `09123050` identity—remains unproven. Do not rename/retimestamp the Git file or alter the production ledger. An authoritative migration artifact/export or deployment record containing the executed SQL/checksum is still required for that final proof.

No merge, PR, deployment, master modification, production write, migration application, data deletion, or reset was performed.


## Deployment evidence and legacy-client compatibility gate (2026-12-10)

### GitHub Actions / repository deployment evidence

Read-only inspection of the repository's first 100 Actions runs found 2,022 total workflow runs. Relevant recent isolated-branch runs:
- Run `48517733886` on `eb2635e9b44b1b8744a88a09f1d3a23486f0367b`: completed successfully; both `validate` and `database-integration` jobs and all listed steps succeeded.
- Run `48516305215` on `568149e12084dacdcb6eabe658093dfeb71949b9`: completed successfully; both jobs and all listed steps succeeded.
- Run `48518386522` on current report commit `ddc365c417058b4258158bf98a700a6c027fb99b`: at the time of inspection, `validate` had succeeded, while `database-integration` was still in progress at the isolated local Supabase startup step. This run must not be represented as fully successful until it completes.

Artifact checks:
- Repository-wide Actions artifacts endpoint: `total_count=0`.
- Per-run artifacts for runs `48517733886` and `48516305215`: none.
- GitHub Releases endpoint: zero releases.
- The isolated branch contains only `.github/workflows/quality-checks.yml`; it runs tests, lint, build, local Supabase migration reset/tests, and concurrency validation. It is not a deployment workflow.
- The GitHub API wrapper rejected the repository deployments endpoint as unsupported; therefore this review does not assert that the repository has no GitHub deployment records.

### Vercel evidence

No Vercel connector is connected in this session. Plugin discovery found a Vercel integration available but not installed/connected; it had already been suggested recently, so it was not suggested again. No Vercel deployment/build logs, deployment metadata, build cache, or project configuration could therefore be inspected here. The repository branch itself contains no Vercel deployment workflow among its GitHub Actions workflows. This is an access limitation, not evidence that Vercel has no deployment history.

### Legacy client compatibility

The current isolated-branch source was inspected:
- `src/data/cloudStore.ts` calls `link_pending_store_for_current_user`.
- `src/data/syncWorker.ts` gates the pending-link flow and marks a local store linked only after the synchronization path completes.
- The current branch source search found no direct `.from('stores')` / `.from("stores")` insert path in the inspected cloud-store file; previous repository-wide production-source inspection likewise found no direct stores-table inserts in the 64 inspected application files.

This only establishes behavior of the source currently in the repository. There is no verified inventory of deployed Vercel build SHAs, installed PWA/service-worker versions, cached clients, packaged APKs, or external integrations still calling the old direct INSERT path. Preserving the legacy `create_store_for_current_user(text,text,boolean)` RPC is helpful but does not by itself guarantee compatibility for clients that directly INSERT into `public.stores`.

### Final gate decision

**Decision remains HOLD — not merge-ready.**

Two independent release gates remain open:
1. The exact historical SQL/checksum executed as production migration `20261209123050` has not been obtained. Current catalog compatibility does not preserve the historical migration source text.
2. Deployed-client inventory and Vercel deployment evidence are unavailable in the connected sources. The current Git source does not prove that all older deployed clients have stopped using direct INSERT into `public.stores`.

To close these gates, obtain Vercel project/deployment access and enumerate production deployments/build SHAs; inventory any PWA/service-worker/APK or external clients; and obtain an authoritative deployment artifact or migration export/checksum for `20261209123050`. Until then, do not merge the isolated branch or apply production migrations.

No merge, PR, deployment, master modification, production write, migration application, data deletion, or reset was performed during this review.


## Final-commit CI, Vercel access, and deployed-client inventory (2026-12-10)

### CI for report commit

Commit: `7255889a3d0863f1b1957080e783bf2a96a85514`
Workflow run: `48518675208` (push event).

At the time of this report update:
- `validate`: completed successfully; test, lint, and production-build steps all succeeded.
- `database-integration`: still in progress. Local Supabase startup, applying all migrations from an empty local database, and SECURITY DEFINER privilege report had succeeded; database behavior and tenant-isolation tests were running. Concurrency retry verification and cleanup had not yet completed.
- Therefore this commit's CI is **not yet certified fully green** at this observation point. Recheck run `48518675208` before any merge-readiness decision.

### Vercel connector and available deployment evidence

The Vercel integration was checked and reports `not_installed`; no Vercel project, deployment list, build logs, environment-variable metadata, build outputs, or deployment aliases could be read in this session. The previously shared public app URL is not sufficient to identify the exact deployment commit or enumerate older active deployments. No claim is made that Vercel has no such records.

To complete this check, the owner must connect the Vercel integration or provide read-only access to the project's deployment history and build logs. Do not request or expose secret environment-variable values; metadata and redacted names are sufficient.

### Deployed-client inventory

No authoritative inventory of active browser sessions, installed PWAs/service workers, APKs, or external clients was available. The repository source audit covers current checked-in source only; it cannot establish which older client builds remain in use or whether they attempt direct INSERT into `public.stores`.

Required evidence: enumerate active production deployment URLs/build SHAs and any installed PWA/APK versions used by testers; then map each build to the source revision and verify its store-onboarding path. If that cannot be established, keep the compatibility gate open.

### Decision

**HOLD remains.** In addition to the historical `20261209123050` SQL/checksum gap, Vercel access is not connected, the final-commit database-integration CI run was still running at inspection time, and deployed-client versions remain unverified.

No merge, PR, deployment, master modification, production database write, migration application, deletion, or reset was performed.


### CI completion addendum (verified after the observation above)

A subsequent read-only recheck of workflow run `48518675208` confirms it completed with conclusion `success`. Both jobs (`validate` and `database-integration`) and every listed step succeeded, including database behavior/tenant-isolation tests, concurrent Phase 10 cloud-link retry verification, and local Supabase cleanup. This supersedes the earlier in-progress observation above. The result remains isolated local CI, not production migration approval.
