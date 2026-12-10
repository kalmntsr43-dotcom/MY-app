# F14-64 — Recover applied migration SQL from Supabase ledger

**Status: READ-ONLY BODY RECONCILIATION EVIDENCE / CANONICALIZATION NOT YET APPLIED**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `93c9bf276bd28829f7bd998803ea0309aab434e9`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Live project:** `daftar-al-mahall` (`yazhaltlreodwbyeclus`)

## 1. New evidence source

Read-only inspection of `supabase_migrations.schema_migrations` confirmed that the live ledger contains columns:
- `version`;
- `name`;
- `statements text[]`;
- `created_by`;
- `idempotency_key`;
- `rollback text[]`.

For 51 of the 62 live migration records, `statements[1]` contains the SQL body recorded at migration application time. The oldest 11 foundation records have empty statement arrays; their exact version/name identities match the first 11 current-branch migration files, but their historical SQL body cannot be recovered from this ledger field.

This is stronger evidence than the version/name listing alone: it exposes the actual recorded migration statement body for the populated rows.

## 2. Fourteen same-name / different-version files

Fetched the stored SQL body for each of the 14 version-mismatched records and compared it to the corresponding current Phase 14 Git file.

Result:
- all 14 bodies are equal after whitespace normalization;
- 12 are byte-for-byte equal;
- the two non-byte-identical pairs are formatting-only differences (the product-variant snapshot body and product-variant maintenance body);
- no semantic SQL difference was detected in these 14 pairs.

This resolves the earlier uncertainty about the 14 timestamp mismatches: the current source bodies represent the same SQL statements as the recorded applied bodies, notwithstanding filenames using different version timestamps.

## 3. Eleven production-ledger sources absent from current Phase 14 tree

Fetched each recorded SQL body from the live migration ledger and compared it to the candidate source file on `development/audit-remediation-2026-12-09`.

| Live version | Candidate source | Result |
|---|---|---|
| `20261209084547` | `day_close_sync` | Whitespace-only difference |
| `20261209122133` | `expiry_lot_sync` | **Semantic source difference** |
| `20261209122152` | `foreign_key_supporting_indexes` | Exact |
| `20261209122157` | `guard_ledger_managed_catalog_fields` | Exact |
| `20261209122200` | `prevent_catalog_tenant_reassignment` | Exact |
| `20261209122202` | `protect_purchase_lots_after_inventory_adjustments` | Exact |
| `20261209122204` | `inventory_adjustment_variant_product_integrity` | Exact |
| `20261209122206` | `inventory_adjustment_lot_sync` | Exact |
| `20261209122328` | `revoke_trigger_function_public_execute` | Whitespace-only difference |
| `20261209122444` | `optimize_auth_rls_initplan_policies` | Whitespace-only difference |
| `20261209123050` | `repair_purchase_expiry_and_lock_definer_grants` | Exact |

### 3.1 Important historical difference: expiry lot migration

The recorded live body for `20261209122133_expiry_lot_sync` omits `expiry_date` from the historical `post_purchase` purchase-line insertion. The candidate Git file on the development branch includes that value at the corresponding insertion.

This is a genuine SQL body difference, not whitespace. The later recorded migration `20261209123050_repair_purchase_expiry_and_lock_definer_grants` is byte-for-byte equal to the candidate repair source and replaces the affected `post_purchase` implementation with the expiry-aware version.

Therefore the canonical historical source for version `20261209122133` must be the exact SQL body recovered from the live ledger, not the later-edited candidate file. The later repair migration must remain a separate ordered migration. Do not replace the historical body with the candidate version.

## 4. Remaining historical evidence limitation

The first 11 ledger records (Phase 9 foundation and early security/RPC migrations) have `statements = '{}'` in the live migration ledger. Their version/name pairs match the first 11 files in the current Phase 14 tree, but their historical SQL bodies cannot be proven from `schema_migrations.statements`.

The current Phase 14 and master trees have identical migration files for those entries. This is repository-source evidence, not an independent historical body checksum.

## 5. Canonical source reconstruction plan

The exact applied migration history can now be reconstructed without changing the live ledger:

1. Preserve the first 11 matching foundation files as the current source candidates, with the explicit limitation above.
2. Rename the 14 same-name/different-version source files to their exact live ledger version prefixes. Keep their SQL bodies unchanged; formatting differences need not be normalized.
3. Restore the 11 production-only migrations at their exact live version prefixes using the exact SQL bodies from `schema_migrations.statements`, especially the historical `expiry_lot_sync` body.
4. Retain the later repair migration at live version `20261209123050`; its body is confirmed exact.
5. Investigate the two local-only variant files (`202612090001` and `202612090002`) before removing them from the active migration directory. Their resulting schema effects exist in the live catalog, but those two version IDs are absent from the live ledger. Do not silently include them in the canonical applied chain.
6. Keep the already-applied Phase 14 repair migration `20261210145621` at its exact live version and body.
7. Rebuild the canonical chain in GitHub Actions from an empty PostgreSQL 17 database and rerun all SQL behavior, RLS, idempotency, and two-session concurrency tests.
8. Compare the resulting isolated schema/function definitions against the live catalog before declaring migration parity.

No live migration rows should be updated, inserted, deleted, repaired, or retimestamped.

## 6. Scope and safety

This audit performed only SELECT queries against the live migration ledger and GitHub file reads. It did not:
- execute any recovered SQL;
- alter the live migration ledger;
- apply, repair, rename, or remove any migration;
- modify business records, accounts, or stores;
- create a Supabase branch;
- merge `master` or deploy Vercel.

**Disposition: F14-64 HISTORICAL SQL BODY RECONCILIATION EVIDENCE RECOVERED / CANONICAL MIGRATION RECONSTRUCTION NEXT.**
