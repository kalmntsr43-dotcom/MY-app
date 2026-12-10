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


## 7. Addendum — live read-only ledger evidence and forward migration (2026-12-10)

A separately authorized read-only inspection of production project `yazhaltlreodwbyeclus` was completed after this source-only report was drafted. No SQL writes, migration application, repair, reset, or data mutation occurred.

Confirmed production metadata:

- Project status: `ACTIVE_HEALTHY`.
- Live migration ledger: 59 entries; latest version is `20261209123050_repair_purchase_expiry_and_lock_definer_grants`.
- No exact live ledger versions were found for `202612090001`, `202612090002`, `202612090003`–`202612090013`, `202612090014`, `202612100001`, or `202612100002`. Some variant-related changes exist under other historical versions; that is not proof of SQL-body identity.
- Live ledger contains `20261209123050`; it does not contain `20261209123000`. The recovered archive filename remains `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`. The ledger proves the version/name metadata only; the exact deployed SQL body for version `23050` remains unverified.
- Neither `private` nor `phase10_private` exists in the live PostgreSQL catalog. Consequently there are currently no owners, objects, ACLs, or default-privilege rows for either schema to inspect.
- The Supabase Dashboard Data API image was visually verified: exactly `graphql_public` and `public` are exposed; `private` and `phase10_private` are not exposed. Automatically expose new tables is disabled; Extra search path shows `public` and `extensions`.

### Disposition after the live read-only check

The historical discrepancies are now accurately classified, not erased:

| Item | Production evidence | Branch disposition |
|---|---|---|
| `23000` vs `23050` | Only `23050` is in the live ledger; deployed body identity is unknown | Preserve archive filename and ledger version; no rename or repair |
| `090001` / `090002` | No direct version entries | Preserve files; possible bundled/out-of-ledger effects remain unproven |
| `090003`–`090013` | No direct version entries; exact Git blobs match the named development-branch sources | Do not infer deployed SQL-body identity |
| `090014` payroll | No live version entry | Keep branch-only and unapplied |
| `100001` / `100002` | No live version entries | Branch-only forward migrations; never apply without separate approval |

The cloud-link draft has been copied, unchanged in SQL body, into the new forward migration:
`supabase/migrations/20261210084721_phase10_cloud_link_rpc.sql`.
This is a branch-only migration file. The historical files and live ledger remain untouched. The workflow now validates the official migration through the ordinary clean local migration reset instead of applying the draft as a separate SQL file.

**Important:** The file was added using the repository's standard timestamped migration naming convention. The Supabase CLI command itself was not executed in a local project workspace in this session; do not describe it as a verified CLI-generated artifact. The exact file content is the reviewed draft content. The branch CI run is required to validate the new migration chain.

Production deployment remains blocked pending exact historical source mapping where available, deployed-client inventory, final CI, and separate approval.