# Recovered migration source snapshots — Phase 10 reconciliation

Status: reference archive only. These files are **not** official pending migrations and have not been applied.

## Provenance and confidence

The 11 SQL files in this directory were recovered from the existing repository branch
`development/audit-remediation-2026-12-09`, commit
`6a9b895933d96984f98a3f17fe5552f48b834f08`.

The live Supabase migration ledger exposes migration version/name metadata, not the original SQL body.
Therefore these are repository source snapshots associated with the live-only ledger entries, not
cryptographic proof of the exact bytes that were applied to Supabase.

Ten filenames match the live ledger version and name. One does not:
- Repository source: `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`
- Live ledger: `20261209123050_repair_purchase_expiry_and_lock_definer_grants`

The timestamp discrepancy is intentionally preserved. Do not rename this file to 20261209123050
or move it into `supabase/migrations` until the exact deployed SQL is independently confirmed.

## Recovered snapshots

| Source filename | Live ledger entry | Review note |
|---|---|---|
| `20261209084547_day_close_sync.sql` | 20261209084547 | SECURITY INVOKER RPC; checks authenticated user and store membership; insert policy and idempotency checks. |
| `20261209122133_expiry_lot_sync.sql` | 20261209122133 | Large migration replacing sale/purchase/return RPCs and adding lot allocation validation. Contains SECURITY DEFINER functions; keep later trigger-function privilege hardening in sequence. |
| `20261209122152_foreign_key_supporting_indexes.sql` | 20261209122152 | Additive supporting indexes only. |
| `20261209122157_guard_ledger_managed_catalog_fields.sql` | 20261209122157 | Trigger prevents direct changes to ledger-managed stock/balance fields; trigger function execution is revoked from public/anon/authenticated. |
| `20261209122200_prevent_catalog_tenant_reassignment.sql` | 20261209122200 | Trigger makes catalog id/store_id immutable; trigger function execution is revoked. |
| `20261209122202_protect_purchase_lots_after_inventory_adjustments.sql` | 20261209122202 | SECURITY DEFINER trigger blocks purchase cancellation when later inventory adjustments make lot provenance ambiguous; later privilege revocation is required. |
| `20261209122204_inventory_adjustment_variant_product_integrity.sql` | 20261209122204 | Adds product-variant uniqueness/integrity support for damage and stock-count references. |
| `20261209122206_inventory_adjustment_lot_sync.sql` | 20261209122206 | Adds lot allocation metadata and inventory damage/stock-count sync RPCs; SECURITY DEFINER functions and trigger helpers require the subsequent privilege-hardening migrations. |
| `20261209122328_revoke_trigger_function_public_execute.sql` | 20261209122328 | Revokes EXECUTE from public, anon and authenticated for trigger-only helper functions. |
| `20261209122444_optimize_auth_rls_initplan_policies.sql` | 20261209122444 | Recreates selected RLS policies using scalar subqueries for auth.uid(); preserves stores_owner_insert policy, which is separate from table INSERT grants. |
| `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql` | 20261209123050 | Replaces post_purchase to persist expiry_date and performs global SECURITY DEFINER EXECUTE hardening. Timestamp does not match; source-to-live identity remains unresolved. |

## The 11 variant migration filename differences

The feature branch has local files `202612090003` through `202612090013` for the 11 variant-related migrations.
Their Git blob SHAs are identical to the corresponding files in the audit-remediation branch. This proves
the two repository branches contain identical source files; it does **not** prove those bytes are identical
to the SQL body historically applied under the differently numbered live ledger entries.

Do not rewrite the local filenames or claim exact live-body equivalence based on matching names alone.

## Three local-only files

1. `202612090001_product_variants_foundation.sql` creates `public.product_variants`, its indexes, RLS policies and grants.
2. `202612090002_variant_transaction_links.sql` adds `variant_id` links, composite foreign keys and indexes to transaction/stock/return tables.
3. `202612090014_phase6_employee_payroll_ledger.sql` creates employee, pay-term, work-entry and append-only payroll-ledger tables. Its own header states it is branch-only and not applied.

The first two are structural prerequisites assumed by later variant SQL, but their versions are absent from the live ledger. Their effects may have been included in another migration or applied outside the recorded migration history; this cannot be decided from the ledger metadata alone. The payroll migration is a separate local-only feature and must remain unapplied.

## Test 140_account_access_store_gate

In `supabase/tests/140_account_access_store_gate.test.sql`, the direct INSERT assertion currently expects:

`new row violates row-level security policy for table "stores"`

After removing the effective INSERT privilege from authenticated, PostgreSQL rejects the statement at the table privilege layer before RLS evaluation. The expected message should become:

`permission denied for table stores`

Keep SQLSTATE `42501` and the test description. This is a recommendation only; the test file was not modified in this archive step.

## Safety boundary

- No SQL was executed against Supabase.
- No migration was applied or pushed.
- No file was added to `supabase/migrations`; this archive is outside the CLI migration directory.
- No merge or deployment was performed.
- Stage 9 and Stage 11 remain stopped.
- Do not create the official Phase 10 migration until exact live-source reconciliation, CLI availability, and the full `stores` consumer inventory are closed.
