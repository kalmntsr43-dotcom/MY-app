# F14-54 — Authoritative migration ledger and Git source reconciliation

**Status: READ-ONLY LIVE METADATA + CATALOG AUDIT — NO DATABASE WRITES.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `dcfab784cc91bac854c748213a25bb4140bc1e4d`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Supabase project:** `yazhaltlreodwbyeclus` (`daftar-al-mahall`)  
**Database:** PostgreSQL 17.12, project status `ACTIVE_HEALTHY`.

## 1. Executive result

The current live Supabase migration listing returns **62 applied migration records**, not 59. The earlier 59-count in the Phase 10 report was a historical observation before the three Phase 10 migration records appeared in the current listing. Those three records account exactly for the count increase from 59 to 62, but their live version timestamps differ from the filenames in the current Git branch.

The current Phase 14 branch contains **53 migration files**. Its complete migration tree is byte-for-byte identical to `master` for all 53 files. Comparing those 53 files against the live 62-record migration listing by migration name produces:

| Classification | Count | Meaning |
|---|---:|---|
| Exact version + name match | 37 | Git filename version and live ledger version/name match |
| Same name, different version | 14 | Name matches; timestamp/version does not |
| Live ledger entry with no same-name file in Phase 14 | 11 | Source is present on another Git branch |
| Phase 14 file with no same-name live ledger entry | 2 | Local-only migration identities |
| **Total** | **62 live / 53 local** | No duplicate versions or names in the live list |

This is a concrete source/ledger mismatch. It is not safe to reset, rename, retimestamp, mark-applied, replay, or apply migrations to make the counts match.

## 2. Evidence and read-only boundary

F14-54 performed:
- Git branch and recursive tree reads for `master`, current Phase 14, Phase 6 employee-ledger, and development audit-remediation refs;
- exact Git blob SHA comparison for every migration file in current Phase 14 versus `master`;
- current Supabase project metadata read;
- current Supabase migration-list read;
- current public table inventory and verbose column/foreign-key inventory for the product-variant family.

No raw SQL was executed. No DDL, migration application, write, delete, reset, branch creation, or project setting change occurred. No secrets or environment-variable values were requested or read.

The current live listing contained 62 unique version values and 62 unique migration names. The live project reported `ACTIVE_HEALTHY` and PostgreSQL `17.12.0.002`.

## 3. Git branch inventory

| Ref | Migration files | Key difference from Phase 14 |
|---|---:|---|
| `master` | 53 | Exact same 53 paths and blob SHAs as Phase 14 |
| `feature/phase-14-financial-stock-concurrency-2026-12-10` | 53 | Current working branch |
| `development/audit-remediation-2026-12-09` | 61 | Contains 11 live-ledger source candidates; lacks the 3 Phase 10 files |
| `feature/phase-6-employee-ledger-2026-12-09` | 51 | Contains payroll migration; lacks the 3 Phase 10 files |

### 3.1 Phase 14 versus master

Recursive Git tree comparison confirms:
- 53 migration paths on each ref;
- zero missing paths;
- zero extra paths;
- zero differing migration blob SHAs.

Therefore F14-54 found no SQL-file divergence between the current Phase 14 branch and the master baseline. All new work in this branch remains documentation-only.

### 3.2 Phase 6 payroll source

The Phase 6 branch contains:
- `202612090014_phase6_employee_payroll_ledger.sql`
- blob SHA: `c3204247213d53601a525cfb9a0089fd3dd3aab7`.

This file is absent from Phase 14, master, and the inspected development audit-remediation branch. The live 62-record migration listing contains no payroll/employee migration name. The live public table inventory contains none of:
- `employees`;
- `employee_pay_terms`;
- `employee_work_entries`;
- `employee_ledger_entries`.

**Conclusion:** the employee-payroll schema is not present in the current live public schema inventory and the payroll migration is not recorded in the current migration ledger. Keep employee cloud synchronization disabled until a complete, separately reviewed migration/RPC/feed/snapshot path is designed and implemented. The existence of the Phase 6 source file does not authorize applying it.

## 4. Fourteen same-name, different-version pairs

The live ledger and current Phase 14 tree share the following names but not the migration version:

| Live version | Git filename version | Migration name |
|---|---|---|
| `20261208233630` | `202612090003` | `add_product_variant_sync_capture_and_snapshots` |
| `20261208234537` | `202612090004` | `variant_aware_sale_purchase` |
| `20261208234800` | `202612090005` | `product_variant_sync_create` |
| `20261208235223` | `202612090006` | `variant_aware_returns` |
| `20261208235243` | `202612090007` | `variant_aware_credit_returns` |
| `20261208235524` | `202612090008` | `variant_aware_cancellations` |
| `20261208235720` | `202612090009` | `variant_aware_damage_and_counts` |
| `20261209000058` | `202612090010` | `limit_variants_to_piece_units` |
| `20261209001401` | `202612090011` | `shared_product_attributes` |
| `20261209003151` | `202612090012` | `product_variant_maintenance` |
| `20261209004342` | `202612090013` | `category_profitability_snapshots` |
| `20261210100136` | `202612100001` | `phase10_security_privilege_closure` |
| `20261210100140` | `202612100002` | `phase10_snapshot_request_idempotency` |
| `20261210100145` | `20261210084721` | `phase10_cloud_link_rpc` |

The live Phase 10 entries explain the increase from the earlier 59-record observation to the current 62-record listing. They do **not** prove that the current Git SQL files are byte-for-byte the exact historical files applied under the live timestamps.

For the 11 variant-family Git sources, prior repository evidence records stable Git blob SHAs across multiple source refs. That proves Git-to-Git identity, not historical production migration-body identity.

For the three Phase 10 migrations, the current live ledger now confirms the applied version/name metadata. The current Git filenames use different timestamps. No historical SQL-body checksum or deployment artifact was obtained in F14-54 to prove exact body equality.

## 5. Eleven live ledger entries missing from the Phase 14 tree

All 11 live entries below have corresponding SQL source files in `development/audit-remediation-2026-12-09`. F14-54 fetched each file and recorded its current Git blob SHA.

| Live version | Source file on development branch | Blob SHA |
|---|---|---|
| `20261209084547` | `20261209084547_day_close_sync.sql` | `65ffe68523c573a200318c2a5c941c9d748dc90a` |
| `20261209122133` | `20261209122133_expiry_lot_sync.sql` | `afc587513f8062b5106b18259c10000eb0d062f8` |
| `20261209122152` | `20261209122152_foreign_key_supporting_indexes.sql` | `ee972f3ede1fe77948dae194bfad491114f7c713` |
| `20261209122157` | `20261209122157_guard_ledger_managed_catalog_fields.sql` | `674b527897d8aee7d6a7b31ecfbd4de2ca9d7129` |
| `20261209122200` | `20261209122200_prevent_catalog_tenant_reassignment.sql` | `8f428901a874538847ae0b83df50ce36b5de65d4` |
| `20261209122202` | `20261209122202_protect_purchase_lots_after_inventory_adjustments.sql` | `aaece7f723cf7d4ca3d9a499b77c9643f32a29f9` |
| `20261209122204` | `20261209122204_inventory_adjustment_variant_product_integrity.sql` | `34e8b659a3fa80660dfda597a84934ba4859d2b3` |
| `20261209122206` | `20261209122206_inventory_adjustment_lot_sync.sql` | `00ff6220be208bbfd4fdfaff19c145a8b70979be` |
| `20261209122328` | `20261209122328_revoke_trigger_function_public_execute.sql` | `944c17ca3cd3dd1683092896eef23c8e857a91a3` |
| `20261209122444` | `20261209122444_optimize_auth_rls_initplan_policies.sql` | `cd0df69fe365fd377decdda9ad5dc7c0908b88aa` |
| `20261209123050` | `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql` | `eb690cfa7803e6d704d272540013395d39653182` |

The first ten source filenames use the same version numbers as the live ledger. The repair migration is the exception: Git uses `20261209123000`, while the live ledger records `20261209123050`.

Prior read-only catalog comparison recorded:
- all 34 expected indexes and 10 policies from the candidate set present;
- expected triggers present and enabled;
- 17 of 18 function-definition occurrences match after whitespace normalization;
- the one expected non-match is an earlier function definition replaced by the later inventory-adjustment lot-sync migration;
- live `post_purchase` matches the Git candidate implementation named `09123000`;
- live day-close function behavior matches the Git candidate after whitespace normalization.

This is strong evidence that the candidate source set describes much of the current resulting catalog. It is not a byte-for-byte historical migration export. PostgreSQL's current catalog cannot reconstruct every earlier migration body, and it does not explain why the repair ledger timestamp differs by 50 seconds.

Do not rename the Git repair file, retimestamp it, mark it applied, or create a replacement migration. Obtain a trusted historical migration artifact/checksum or deployment record before claiming exact historical source equivalence.

## 6. Two Phase 14 migration files absent by name from the live ledger

| Git version | Git file | Blob SHA |
|---|---|---|
| `202612090001` | `202612090001_product_variants_foundation.sql` | `b7582de36809ceab849678d9a8b6c84ab3fd0e10` |
| `202612090002` | `202612090002_variant_transaction_links.sql` | `4f09ac08d2d41477e23fdd819f317a4a9a5bad7c` |

The live public catalog currently contains:
- `product_variants` with the expected product/store relation and variant columns;
- `variant_id` on sale lines, purchase lines, stock movements, stock counts, damages, sale-return lines, and purchase-return lines;
- the corresponding store-scoped foreign keys on the inspected relations.

Thus the resulting variant schema effects are present in the live catalog, but neither of these two Git migration identities appears in the live migration list. Their exact historical origin is unresolved. Later migrations may have introduced equivalent effects; do not infer that these exact files were applied.

## 7. Payroll and employee status

The live migration ledger has no employee/payroll migration entry. The current public table inventory has no employee table family. The Phase 6 payroll source exists only on its separate Git branch and was explicitly excluded from the Phase 10 isolated chain.

This means the prior F14-51 finding remains valid with a stronger boundary: there is no employee-payroll schema in the inspected current public catalog. Employee sync, payroll RPCs, employee snapshot entities, and employee backup/relink support remain out of scope and disabled.

## 8. Corrected historical statements

This section supersedes stale count/source statements in earlier notes:
1. The previous report's 59 applied migration count is historical. The current live listing is 62; three Phase 10 records now appear.
2. The 11 production-ledger source files are not absent from GitHub. They are present on the development audit-remediation branch and their blobs were fetched in F14-54. They are absent from current Phase 14/master.
3. Day-close is present in the current live ledger and public schema; its source is on the development branch, not the Phase 14 branch.
4. Payroll is a separate matter: the source exists on the Phase 6 branch, but no payroll migration entry or employee tables appear in the current live listing/catalog.
5. Git-to-Git blob equality and current catalog compatibility do not prove byte-for-byte equality with every historical SQL body applied to production.

## 9. Required decisions before any migration change

1. Preserve the current 62-entry live ledger as the authoritative applied-version list; do not modify it.
2. Obtain trusted deployment artifacts or a historical SQL/checksum export for the 14 same-name/different-version pairs, especially the repair migration `09123050` and the three Phase 10 entries.
3. Determine the intended canonical Git source set. It must account for the 11 production-only sources and the two local-only variant migration identities without rewriting history.
4. Decide whether the two local-only variant files are obsolete/superseded source artifacts or should remain as branch-only history. Their live schema effects already exist; do not replay them.
5. Keep payroll excluded until a complete employee schema/RPC/RLS/feed/snapshot/apply/backup plan is approved and tested on an isolated database.
6. Build a clean isolated database only from a reviewed, explicitly reconciled source set; compare its schema and function bodies to the live catalog.
7. Repeat RLS, privilege, operation idempotency, concurrency, feed/snapshot parity, and migration-reset tests against that exact isolated chain.
8. Reopen merge/release gates only after deployed-client compatibility and Vercel deployment evidence are also established.

## 10. Explicit non-claims and scope

F14-54 confirms the current live migration ledger metadata and selected public catalog structure. It does not recover the exact SQL text/checksum of historical migrations. No raw SQL, DDL, migration application, data mutation, reset, or project setting change was performed. No source code, `src/domain/`, `src/data/db.ts`, SQL migration file, store/account data, `master`, or Vercel was changed. No tests, lint, typecheck, build, browser, IndexedDB, or device execution was performed.

F14-04 remains unchanged. Portable relink remains disabled. Phase 14 remains **NOT VERIFIED / HOLD**.

**Disposition: F14-54 LIVE LEDGER / GIT SOURCE RECONCILIATION RECORDED — MIGRATION BODY PROVENANCE HOLD.**
