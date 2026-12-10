# Phase 10 — Migration history reconciliation (source-only audit)

Date: 2026-12-10  
Branch audited: `feature/phase-10-store-onboarding-2026-12-09`  
Current audited commit at preparation: `2e8fcb7e5da9f4f3f66fb11cce261079d0e60279`

Status: **repository-source reconciliation completed; live-ledger reconciliation remains intentionally open.**

This document records Git-source facts only. No linked Supabase project was queried, no SQL was executed against a live database, and no migration history was changed.

## 1. Current branch inventory

The branch contains 52 SQL files in `supabase/migrations/` at the audited commit. This count includes the separately added `202612100001_phase10_security_privilege_closure.sql`; the preceding inventory contained 51.

The three files below have no directly matching version entry in the previously recorded live-ledger snapshot:

- `202612090001_product_variants_foundation.sql`
- `202612090002_variant_transaction_links.sql`
- `202612090014_phase6_employee_payroll_ledger.sql`

The first two may have been incorporated into another applied migration or applied outside the recorded ledger; their effect cannot be inferred from version metadata. The payroll migration is explicitly branch-only in its own documentation and must remain unapplied unless separately reviewed and approved.

## 2. Variant migration source identity

The 11 branch migrations `202612090003` through `202612090013` were compared by Git blob SHA with `development/audit-remediation-2026-12-09`.

Result: all 11 feature-branch files have exact blob matches in that development branch under the same source filenames. This establishes repository-source identity between those Git refs. It does **not** establish that those bytes were the SQL bodies applied to the live database, especially where the recorded live ledger uses different version identifiers.

No filenames or historical migration contents were changed.

## 3. Recovered live-source archive

The archive contains 11 SQL source snapshots. All 11 have exact Git blob matches in `development/audit-remediation-2026-12-09/supabase/migrations/`.

Ten archived filenames match the version/name metadata recorded by the prior live audit. One discrepancy remains:

- Archived/source filename: `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`
- Previously recorded live-ledger entry: `20261209123050_repair_purchase_expiry_and_lock_definer_grants`

The archive's Git blob proves the provenance of the recovered repository file, not that it is byte-for-byte the body historically executed under ledger version `20261209123050`. Do not rename the archive to `23050`, move it into the official migration directory, or claim deployed-body equivalence without an independent authoritative source.

## 4. Previously recorded live metadata — not refreshed

A prior read-only audit recorded 59 applied live migrations and latest version `20261209123050`. That is historical audit evidence only; it was not refreshed for this task because the live Supabase project was deliberately not contacted.

The live ledger records version/name metadata, not original SQL bodies. Therefore a matching filename, version label, or Git blob in another branch cannot independently prove the exact SQL applied to production.

## 5. Required disposition

| Item | Current conclusion | Safe disposition |
|---|---|---|
| 11 recovered snapshots | Exact Git source provenance established | Keep in reference archive only |
| 10 matching live names | Metadata name match only | Do not claim applied-body identity |
| `23000` vs `23050` | Unresolved | Preserve both records; no rename |
| Variant migrations `090003`–`090013` | Exact source match in development branch; live applied identity unproven | Do not rewrite version history |
| `090001`, `090002` | No direct matching live version in prior audit; possible bundled/out-of-ledger effects | Keep unchanged pending evidence |
| `090014` payroll | Branch-only feature | Keep unapplied |
| New Phase 10 link RPC | Review draft only | Apply only to isolated local CI for tests; not an official migration |

## 6. What would close the remaining live-ledger question

A separate, explicitly authorized read-only export of the exact live migration ledger and, where available, the deployed SQL source/artifact mapping is required. This is a later evidence-gathering task, not part of this branch-only work. Do not run `db push`, `migration up`, `db reset`, repair commands, or any SQL against the live project to resolve this report.

No merge, pull request, or deployment is authorized by this audit.
