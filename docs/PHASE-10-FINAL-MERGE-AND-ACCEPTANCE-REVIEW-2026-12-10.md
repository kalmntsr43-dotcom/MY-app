# Phase 10 — Final merge and acceptance review plan

Date: 2026-12-10
Target branch: `feature/phase-10-store-onboarding-2026-12-09`
Verified commit: `5d67d9b8542c790ffc6739de598feef688cb8c2e`
CI run: [48505301675](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/48505301675)

Status: **application and isolated-local-database CI passed; production-readiness gates remain open. This document is a review plan, not merge/deployment approval.**

## 1. CI verification for the snapshot-finish assertion

The workflow was found by querying the push run for the target commit. Both jobs completed successfully:

- `validate`: 42 test files, 357 application tests passed; lint and production build passed.
- `database-integration`: all migrations applied to an empty isolated local Supabase database; the Phase 10 cloud-link review draft applied; SECURITY DEFINER privilege report completed; all database tests passed.
- Database test output: 22 files, 392 tests, `All tests successful`, `Result: PASS`.
- Concurrent cloud-link retry test: same-key requests returned one `created` and one `replayed`; persisted counts were one store, one owner membership, and one idempotency record.
- The checked-out Git commit in the workflow log is exactly `5d67d9b8542c790ffc6739de598feef688cb8c2e`.
- `src/data/syncWorker.test.ts` asserts that the successful first-link flow calls `finish_store_snapshot` with `p_snapshot_id: 'snapshot-link-1'`.
- `src/data/syncWorker.ts` persists `syncStatus: 'linked'` before best-effort cleanup; RPC errors and thrown exceptions are logged without rolling back the durable linked state.

Acceptance: **passed for the successful finish-RPC invocation path on the target commit.** This CI result applies only to isolated local Supabase, not the live project.

## 2. Migration-history reconciliation: 23000 / 23050 and local-only migrations

The source-only reconciliation report establishes:

- The recovered archive file is named `20261209123000_repair_purchase_expiry_and_lock_definer_grants.sql`.
- The previously recorded live-ledger metadata names version `20261209123050_repair_purchase_expiry_and_lock_definer_grants`.
- Matching source provenance in another Git branch does not prove that the archived SQL body was the body applied under live version `23050`.
- Preserve both records as-is. Do not rename `23000` to `23050`, move the archive into the official migrations directory, rewrite migration history, or run repair commands.
- `202612090001_product_variants_foundation.sql` and `202612090002_variant_transaction_links.sql` have no direct matching version in the previously recorded live-ledger snapshot; their possible bundled/out-of-ledger effects are unknown.
- `202612090014_phase6_employee_payroll_ledger.sql` is branch-only and must remain unapplied absent a separate approval.
- The previously recorded live snapshot (59 migrations; latest `20261209123050`) is historical evidence only and was not refreshed.

Acceptance: **open**. Close only with an independently authorized read-only export of the current live migration ledger and authoritative deployed SQL/source mapping where available. No production SQL or migration-history mutation is part of that evidence collection.

## 3. Schema exposure and ownership: `private` / `phase10_private`

Repository-local evidence:

- `supabase/config.toml` exposes only `public` and `graphql_public` through the local Supabase Data API configuration.
- The cloud-link RPC review draft creates a `private` schema, revokes client schema privileges, and grants `USAGE` to `authenticated` for the public invoker wrapper to call its SECURITY DEFINER implementation. It explicitly preflights and fails if `private` already exists.
- Migration `202612100002_phase10_snapshot_request_idempotency.sql` creates `phase10_private`, revokes schema/table access from `PUBLIC`, `anon`, and `authenticated`, enables and forces RLS on its request ledger, and keeps the schema out of the local exposed-schema list.
- Neither local configuration nor local CI proves the remote Supabase Dashboard's exposed-schema setting, remote schema ownership, ACLs, existing objects, or default privileges.

Acceptance: **local configuration passed; production configuration remains unverified.** Before any production migration or release:
1. Perform a separately authorized read-only inspection of Dashboard → Settings → API → Data API → Exposed schemas; confirm neither `private` nor `phase10_private` is exposed.
2. Inspect existence, owner, ACLs, objects, and default privileges for both schemas on the intended target before applying anything.
3. Do not expose either private schema to PostgREST to make the wrapper work. Keep the public invoker wrapper as the API boundary.
4. If either schema exists unexpectedly or has incompatible ownership/ACLs, stop and design a reviewed forward migration; do not drop, replace, or take ownership blindly.

No remote Dashboard setting or live schema was read or changed for this review.

## 4. Legacy RPC compatibility and previously shipped clients

Current branch-source audit:

- No production source call to `create_store_for_current_user` and no direct `stores` table API access were found in the audited source tree.
- This does not inventory older deployed bundles, cached PWAs, APKs, or third-party integrations.
- The existing historical migration still contains the old SECURITY DEFINER RPC behavior. Revoking direct authenticated INSERT on `public.stores` does not disable that RPC.
- The un-applied cloud-link review draft replaces the legacy function while preserving its signature `create_store_for_current_user(text,text,boolean)` and UUID return type. It serializes the legacy and new RPC paths on the authenticated user's row; exact active-owner/settings replay returns the existing store, while ambiguous, inactive, multiple-membership, or changed-settings cases fail for manual review.
- The draft is not an official migration and has not been applied to production.

Acceptance: **designed but not closed**. Before release, inventory externally shipped clients and integrations, decide the compatibility window, and review/test the legacy RPC replacement on isolated local Supabase. Keep the old signature and return type until a deliberate compatibility sunset is approved. Do not assume old clients are absent because current source no longer calls the RPC.

## 5. Final acceptance sequence before a separate merge decision

1. Complete read-only migration-ledger/source reconciliation for `23000/23050`, `090001/090002`, and the current live ledger.
2. Complete read-only production Data API/schema ownership/ACL/default-privilege inspection for `private` and `phase10_private`.
3. Complete deployed-client and integration inventory; approve the legacy RPC compatibility behavior and rollback/recovery plan.
4. Convert the cloud-link review draft into a separately reviewed forward migration only after the preceding evidence is available. Do not rewrite historical migrations.
5. Run a fresh CI workflow on the final reviewed branch head, including application tests, lint, production build, all local migrations, database tests, SECURITY DEFINER audit, and concurrency tests.
6. Conduct human review of the final diff and the release/rollback checklist. Only then request explicit approval for a merge. Production migration and deployment require their own separate approval.

## 6. Explicit non-actions and boundaries

For this review:
- No connection to or query against the live Supabase project.
- No `db push`, `migration up`, `db reset`, migration repair, or live SQL.
- No merge, pull request, or deployment.
- No deletion/reset of user data or accounts.
- The isolated local CI database was created and shut down by the workflow.

**Decision:** Phase 10's current app/local-database test gate is green on the verified commit. Phase 10 is **not yet cleared for production merge/release** because the live migration history, remote schema exposure/ACLs, and legacy-client inventory remain unresolved.


## 7. Addendum — updated production evidence and branch migration (2026-12-10)

This addendum supersedes earlier statements in sections 2 and 3 that the live ledger and remote Data API exposure had not yet been checked.

### Production read-only findings now confirmed

- Project `yazhaltlreodwbyeclus` is `ACTIVE_HEALTHY`.
- The live ledger contains 59 migrations and ends at `20261209123050_repair_purchase_expiry_and_lock_definer_grants`.
- `202612100001` and `202612100002` are not applied in production. The direct live-ledger entries for `090001`, `090002`, `090003`–`090013`, and `090014` are also absent. Historical source/body equivalence remains unresolved where only version metadata or archived source is available.
- Neither `private` nor `phase10_private` exists in production PostgreSQL.
- The Dashboard confirms only `graphql_public` and `public` are exposed. Automatic exposure of new tables is disabled; Extra search path is `public` and `extensions`.
- The live legacy RPC is owned by `postgres`, is `SECURITY DEFINER`, returns `uuid`, retains signature `create_store_for_current_user(text,text,boolean)`, and is executable by `authenticated` but not `anon`, `service_role`, or `PUBLIC`. Its deployed body remains the old direct-store-insert implementation.

No production data, schema, function, privilege, setting, or migration ledger was modified.

### Branch-only forward migration

The cloud-link review SQL was copied into:
`supabase/migrations/20261210084721_phase10_cloud_link_rpc.sql`.

The quality-check workflow was changed to stop applying the draft as a separate post-reset SQL file. A clean local `supabase db reset --local` will now apply the forward migration in normal migration order, and the existing Phase 10 DB behavior and concurrency tests will exercise the official migration. The source draft remains under `docs/drafts` as review provenance and is no longer a separate CI application step.

The timestamped file follows Supabase migration filename format. The Supabase CLI command `supabase migration new phase10_cloud_link_rpc` itself was not run in a local project workspace during this session; the migration was created as a repository file using the same naming convention. CI must validate it before any merge consideration.

### Updated acceptance gates

| Gate | Current result |
|---|---|
| Remote Data API exposure of private schemas | **Passed** — only `graphql_public` and `public` exposed |
| Existence/ownership/ACL inspection for private schemas | **Passed for current state** — both schemas absent, therefore no current objects or ACLs |
| Live migration ledger metadata | **Read-only snapshot confirmed** — 59 entries, latest `20261209123050` |
| Exact deployed SQL body mapping for `23000/23050` and unmatched local versions | **Open** — metadata cannot prove body identity |
| Legacy RPC signature and UUID compatibility design | **Preserved and covered by local SQL tests**; deployed old-client inventory remains open |
| Official cloud-link forward migration on branch | **Created** — awaiting fresh branch-head CI |
| Application tests, lint, build, migration reset, DB tests, SECURITY DEFINER report, concurrency | **Awaiting fresh CI on the new branch head** |
| Merge / production migration / deployment | **Not authorized** |

No PR, merge, deployment, live migration, or data deletion/reset was performed. The old test/demo accounts and rows were deliberately left untouched.

## 8. Final branch-head CI and release decision update (2026-12-10)

### 8.1 Exact CI result for the reviewed branch commit

GitHub Actions run [48508306516](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/48508306516) was queried by exact commit SHA `93923026628862a15b1c9d07122283b280c8ad7c`. GitHub returned this run for that commit, and both jobs are now completed with conclusion `success`.

- `validate`: application tests, lint, and production build all completed successfully.
- `database-integration`: isolated local Supabase startup, application of every migration from an empty database, SECURITY DEFINER privilege report, database behavior/tenant-isolation tests, concurrent Phase 10 cloud-link retry verification, and local Supabase shutdown all completed successfully.
- This is branch CI against an isolated local database. It is not a production migration, production smoke test, or proof of deployed-client compatibility.

Acceptance: **branch-head CI passed** on `93923026628862a15b1c9d07122283b280c8ad7c`.

### 8.2 Historical migration disposition — preserve, do not rewrite

The live production ledger snapshot and branch evidence are reconciled as follows:

| Migration/version family | Confirmed evidence | Final disposition |
|---|---|---|
| Archive `20261209123000_...` vs live `20261209123050_...` | Live ledger contains version `23050`; archive filename is `23000`. Exact deployed SQL body equivalence is not established. | Preserve archive and live ledger exactly. No rename, repair, re-baseline, or historical migration edit. |
| `202612090001` and `202612090002` | No direct matching version in live ledger. Possible historical bundled/out-of-ledger effects remain unproven. | Keep as branch artifacts; do not infer production application or reapply them. |
| `202612090003`–`202612090013` | No direct matching live version entries. Their Git blobs match sources in the named development branch, which does not establish deployed-body identity. | Preserve history; do not rename, rewrite, or claim production equivalence. |
| `202612090014` payroll | No live ledger entry. | Branch-only/unapplied; excluded from Phase 10 release scope. |
| `202612100001` and `202612100002` | No live ledger entries. | Branch-only forward migrations; production application requires separate migration review and explicit approval. |
| `20261210084721_phase10_cloud_link_rpc.sql` | Present on this feature branch and applied successfully by exact-commit isolated CI. | Forward migration candidate only; not applied to production. |

The live ledger snapshot had 59 entries and latest version `20261209123050`. Do not alter production's migration ledger to make local filenames appear aligned. If authoritative deployed SQL bodies cannot be recovered, record the residual uncertainty and require an explicit release risk decision rather than inventing equivalence.

### 8.3 Previously shipped clients and legacy RPC compatibility

The migration preserves the existing `public.create_store_for_current_user(text,text,boolean)` signature and UUID return contract while changing the implementation to use the idempotent onboarding behavior. Local SQL tests cover new calls, identical retries, changed-setting rejection, and blocked-account rejection. The new link RPC and legacy creation RPC serialize on the authenticated-user row.

However, current repository source search cannot discover every already-shipped APK, installed PWA, browser cache/service worker, old static bundle, or external integration. Before production rollout:

1. Inventory any independently distributed APK/PWA/bundles and third-party integrations that may call the legacy RPC or directly write `public.stores`.
2. Keep the legacy RPC signature and UUID return type throughout the compatibility window; do not revoke/disable it as part of this phase.
3. Ensure old cached clients receive a compatible application update and document a support/rollback window. Do not rely on cache expiry alone as proof all clients upgraded.
4. If an external consumer cannot be identified, explicitly record that as residual rollout risk and obtain acceptance before production application.

No APK/PWA cache was cleared and no user account or test data was deleted.

### 8.4 Proposed merge and production approval sequence — not executed

This is the review plan only. No merge, PR, deployment, production SQL, or live migration has been performed.

**Gate A — human review of branch diff**
- Review the complete feature-branch diff against `master`, especially the Phase 10 RPC migration, sync/onboarding code, tests, and CI workflow.
- Confirm the exact target base and ensure unrelated phase work or unapproved migrations are not accidentally included.
- Confirm no secrets, generated local state, or production credentials are committed.

**Gate B — accept documented residual risks**
- Acknowledge the unresolved deployed SQL-body mapping for `23000/23050` and unmatched historical local migration versions.
- Review the old-client/integration inventory and compatibility window. If inventory is incomplete, explicitly accept or defer that risk.
- Review a production backup/recovery and rollback plan. A forward migration that replaces an RPC body must have a reviewed recovery path; do not assume rollback is a simple reverse migration.

**Gate C — separate explicit merge authorization**
- Only after Gates A and B are accepted, request explicit authorization to merge the named feature branch into `master`.
- Merging is a separate action and is not authorized by this document or by CI success.

**Gate D — separate production migration authorization**
- After merge, independently inspect the exact migration set that would be applied to project `yazhaltlreodwbyeclus`, compare it with the live ledger, and verify the deployment target.
- Obtain a separate explicit authorization for production migration. Do not run `db push`, `migration up`, or SQL writes before that authorization.
- Apply only the specifically approved forward migrations, then verify RPC privileges, function definitions, idempotent retry behavior, store ownership, and snapshot/sync behavior using an approved production smoke-test plan.

**Gate E — separate application deployment authorization**
- Deploy the approved application commit only after the production database state is verified compatible.
- Confirm rollback strategy and monitor onboarding/sync errors. Deployment is a separate approval from merge and database migration.

### 8.5 Current final decision

| Gate | Result |
|---|---|
| Exposed schemas image | **Passed** — only `graphql_public` and `public` exposed |
| Production existence of `private` / `phase10_private` | **Passed for current catalog state** — neither exists |
| Production ledger metadata | **Read-only evidence recorded** — 59 entries, latest `20261209123050` |
| Exact deployed SQL body mapping for historical discrepancies | **Unresolved; preserve history and record residual risk** |
| Legacy RPC signature/UUID contract and local behavior tests | **Passed in isolated CI** |
| Complete inventory of previously shipped clients/external integrations | **Not established; pre-release gate** |
| Exact branch-head CI on `93923026628862a15b1c9d07122283b280c8ad7c` | **Passed — run 48508306516, both jobs success** |
| Merge into `master` | **Not authorized / not performed** |
| Production migration | **Not authorized / not performed** |
| Application deployment | **Not authorized / not performed** |
| Deletion/reset of demo accounts or data | **Not authorized / not performed** |

**Recommendation for review:** the Phase 10 branch implementation and isolated CI gate are green. The branch is ready for a human review of its diff and the explicitly listed residual risks; it is not yet unconditionally cleared for production. The historical migration-body uncertainty and incomplete shipped-client inventory must remain visible in the decision. Phases 11–16 should not start until the merge and production rollout decisions for Phase 10 are completed separately.
