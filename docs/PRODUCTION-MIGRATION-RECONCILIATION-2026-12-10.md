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

The discrepancy is not simply "nine missing migrations": timestamp drift, ten absent source files, and one additional baseline file all need separate treatment.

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

These are name matches, **not yet proof of SQL byte/semantic equivalence**. Do not rename or re-version them until the file contents are compared with the live definitions and the original migration artifacts are recovered.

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

These ten applied production changes are not represented by matching files in the current branch or master migration directory. Their live objects must be inventoried and their original SQL recovered from the actual source of truth before the repository can be declared reproducible.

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
