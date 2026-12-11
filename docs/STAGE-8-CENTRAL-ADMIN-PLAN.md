# Stage 8 — Central platform administration
Status: ENGINEERING CLOSED — canonical migration applied and verified on production; operational release gates documented below.
Baseline 3f826855501179bcaa40f02e4d3fcd6adb4750bf. Stage 7 engineering scope closed with both canonical migrations; hosted admin recovery, Google and SMTP release gates remain open. No Vercel deployment or live fixtures.
## Reuse audit
Eight scoped old refs (backup, auth/onboarding, audit remediation, navigation, notifications, UX, master integration) compared by admin-related path and blob inventories. No missing admin source/migration path in those inventories. Existing AdminRoute/AdminScreen, entitlement states/search, monthly/annual codes, disable, audit, account block/unblock and actor-bound RPC checks reused. No duplicate admin page or entitlement table.
## Scope and acceptance
1. Authoritative platform overview: all stores, new in last 30 days, completed setup, counts by owner entitlement and activity; account totals; issued/available codes and redemption counts by duration. Do not infer current subscription plan from cumulative code usage. No financial totals or individual merchant data in aggregate. Read-only RPC guarded by system-admin permission, deny non-admin and anon, strict client parser, responsive view and error states. Candidate and 9 pgTAP assertions and unit tests authored. CI pending.
2. Paginated store directory and account administration at scale; search/filter; no cross-tenant business ledger access. Reuse existing mutation RPCs.
3. Platform operational health: scoped non-sensitive error metrics, diagnose existing logs before new telemetry; no secret payloads.
4. Administrative permissions, regression and browser acceptance; reconcile aggregates with authoritative database counts; only apply exact green candidate after parity checks. Do not modify admin account state or assume new prices, quotas or roles.

## Initial CI result and extended backend scope
The initial Stage 8 overview candidate passed all jobs in run 48871171472, including isolated migration, nine pgTAP assertions, existing database regressions, build/type checks and browser regression. Expanded the same candidate (no duplicate migration) with bounded server-side account/store directories and non-sensitive PostgreSQL health counters. Added 19 pgTAP assertions covering admin-only access, filters, search, pagination, no PII/financial aggregates, anon denial, blocked-admin denial and read-only behavior. Next run pending.

## Stage 8 — Directory and health UI
Added strict page contracts and server-side loaders for platform stores and accounts; account list no longer fetches the entire account_access table. Added 25-row navigation, search by owner email/name/id, activity and entitlement filters, active membership count, onboarding state, and owner access mode. No merchant ledger, sales, customer, supplier or employee data is exposed. Overview now includes safe PostgreSQL health counters; cache-hit decimal parsing permits finite 0..100 values. Added responsive directory and database health sections. CI pending.

## Regression hardening
Removed duplicate pgTAP execution: all 20 SQL acceptance assertions are consolidated in `platform-overview.test.sql`; account page requests now ignore stale responses when filters/search/page changes; one status change causes one refreshed page rather than two overlapping reads. Store-directory SQL tests explicitly reject ledger/customer fields in returned store summaries. CI pending.

## SQL syntax correction
CI run 48873345583 caught one missing closing parenthesis in each paginated directory PL/pgSQL RETURN expression before any live migration. Corrected both in the candidate source; no production database change. The next isolated run is the acceptance gate.

## pgTAP type correction
CI run 48873705531 applied the complete Stage 8 migration successfully, then exposed pgTAP expected-value type mismatches (bigint actual vs integer literal) in three directory assertions. Corrected the expected literals to bigint; no production migration was applied.

## Test fixture alignment
Aligned Stage 8 directory acceptance fixtures with the live activity taxonomy (grocery/restaurant) and changed the store-name search to a common token present in both fixture names. No application logic change.

## Pagination performance indexes
Added deterministic descending page indexes for account_access and stores plus a partial active-membership index used by the store directory. Added three pgTAP index-presence assertions (23 total). All three jobs passed for the previous candidate in run 48874338704; this index-enhanced candidate requires a fresh full run before live promotion.

## Full Stage 8 candidate acceptance — 2026-12-11
Full run 48874971492 passed all three jobs: `validate`, `browser-stage3`, and `database-integration`. The database job successfully applied all migrations from an empty Supabase instance, passed all 23 Stage 8 pgTAP assertions (admin-only overview/directories, pagination, search/filter, database health, no financial/tenant records, anon denial, blocked-admin denial, read-only behavior and all three supporting indexes), all existing database/concurrency tests, and Stage 5 offline/two-device and signed cold-start browser tests. Static build/lint/unit tests passed; existing Stage 3 browser regressions passed. Canonical migration is stored at supabase/migrations/20261211210730_stage8_platform_overview.sql and CI now byte-compares it to the tested script before local reset. Production still unchanged; next step is exact hosted migration with before/after data and ACL verification. No Vercel deployment.

## Production promotion completed — 2026-12-11
Applied the exact canonical file `supabase/migrations/20261211210730_stage8_platform_overview.sql` to production project `yazhaltlreodwbyeclus`; Supabase records migration version `20261211210730` (tool-generated version). Preflight confirmed no prior Stage 8 migration/functions, ACTIVE_HEALTHY project, and baseline 17 accounts / 3 blocked / 1 app admin / 0 admin sessions / 6 stores / 6 memberships / 0 activation codes / 0 redemptions. Postflight confirms all three public RPCs exist; anon execute is false for all; authenticated execute is true; helper guards require app-admin; all three page indexes exist; counts and audit history remain unchanged. No account or store data changed. Full prior CI run 48874971492 passed all jobs with the exact same SQL candidate and 23 Stage 8 pgTAP assertions; canonical-file/CI byte-compare run 48875680109 is still in progress at the time of this note.

## Operational readiness / limitations
- The only app-admin remains blocked and has zero active sessions; no identity was confirmed or restored. Therefore the real hosted admin screen cannot yet be opened by a verified operator. The local isolated tests created and used a synthetic administrator, and then rolled back all fixture data.
- Supabase advisors still report pre-existing warnings: 42 anonymous-role RLS policies, leaked-password protection disabled, one RLS initplan performance warning, and 76 authenticated-callable SECURITY DEFINER functions. Stage 8 added no new advisor findings. These are separate hardening/release tasks; do not blanket-change existing policies or auth settings without scoped review.
- Supabase unified log query returned a backend error, so no application error-rate/edge-log panel was added. Current database health panel exposes only safe PostgreSQL counters (version, size, active connections, cumulative rollback/deadlock counts, cache-hit ratio); these are not real-time alerts.
- Google OAuth and hosted SMTP remain Stage 7 release gates. No Vercel deployment or production browser login was performed.

## Migration-version reconciliation
The hosted migration registry assigned version `20261211210730` at apply time. Renamed the canonical repository migration to exactly `20261211210730_stage8_platform_overview.sql` and updated CI's byte-compare path so local/remote migration history cannot drift or replay the live migration. No SQL or live data changes in this reconciliation.


## Final reconciliation after reconnection — 2026-12-12
This section supersedes earlier interim "CI pending", "production unchanged", and log-query-unavailable notes above.

- Canonical branch head checked: `9ec96dc3c3ef203b19d84e020cd34301a6e1aef2`. Full GitHub Actions run `48876182485` completed successfully across `validate`, `browser-stage3`, and `database-integration`. The database job applied all migrations from an empty isolated Supabase instance; Stage 8 has 23 pgTAP assertions. The current workflow byte-compares the canonical migration against the tested SQL source.
- Production project is `ACTIVE_HEALTHY`, PostgreSQL 17.12. Hosted migration registry contains `20261211210730 / stage8_platform_overview`. Verified 3 public RPCs and 3 supporting indexes. All 3 RPCs deny `anon` execute and grant `authenticated` execute; their private implementation functions retain the explicit app-admin guard.
- Live baseline remains 17 account-access rows, 3 blocked accounts, 1 app-admin, 6 stores, 6 memberships, 0 activation codes, and 0 redemptions. There are 0 active sessions for an unblocked app-admin. No Stage 8 operation changed account/store business data.
- Re-ran the activity constraint inspection against `public.stores`: supported values are grocery, electronics, clothing, perfume, household, wholesale, mixed, and restaurant. The first store-directory UI only offered grocery/restaurant and the overview omitted several Arabic labels. Corrected both displays, made the client parser enforce the exact database activity set, and added tests for all eight accepted values plus rejection of an unsupported value. Header count now correctly says "accounts on this page", not total accounts.
- Read-only unified-log review for the last 24 hours found 584 edge requests: 579 HTTP 200, 3 HTTP 204, 2 HTTP 403, and no 5xx responses. The `read_store_changes` 403 aligns with the database's `store_access_denied` tenant boundary; the other 403 is a stale logout session from the local development origin. One Auth warning was `session_not_found` for that logout. PostgreSQL error-severity rows were predominantly management-API diagnostic SQL probes; the one PostgREST error was the same tenant access denial. No application 5xx spike was found.
- Current Supabase issue checks still report 42 anonymous-role RLS policy warnings, leaked-password protection disabled, one RLS initplan performance warning, and 76 authenticated-callable SECURITY DEFINER functions. These require a separate policy-by-policy review; do not blanket-revoke or rewrite them during Stage 8. Stage 8 public RPCs are SECURITY INVOKER wrappers with admin-guarded private implementations.
- No edge-log viewer was added to the browser: Supabase management-log access is privileged and must not expose management credentials to clients. The admin overview retains safe database counters only; unified logs were reviewed through the privileged management channel.
- Remaining external/operational gates: the only app-admin is blocked and there is no active admin session, so a real hosted admin login/UI acceptance cannot be performed until the owner confirms the correct admin identity and authorizes recovery. Google OAuth and hosted SMTP remain Stage 7 gates. No Vercel deployment was made, preserving the no-deploy instruction.

The eight-activity filter/parser correction passed full CI run `48878007904` on code commit `071ec58229649cd824a7d53cb94dfea127d608a2`. Engineering/database scope is closed; hosted operator acceptance remains blocked by admin identity recovery.


## Final code acceptance — 2026-12-12
Code commit `071ec58229649cd824a7d53cb94dfea127d608a2` passed full GitHub Actions run `48878007904`: `validate`, `browser-stage3`, and `database-integration` all succeeded. This includes the new all-eight-activities parser tests, lint/unit/build validation, all 23 Stage 8 pgTAP assertions, all-migrations-from-empty-database application, existing concurrency/tenant-isolation tests, Stage 5 offline persistence/two-device verification, and signed offline cold-start verification. No failure remains in the Stage 8 engineering candidate. No Vercel deployment.


## Owner instruction — admin suspension remains in force (2026-12-12)
- **Explicit owner decision:** do not lift, reverse, bypass, or otherwise change the suspension on the system administrator account at this time. Preserve the current blocked state exactly as-is.
- Do not unblock the account, reset/replace its identity, grant or alter roles, create a substitute administrator to work around the suspension, or change authentication/security/database controls to regain access.
- Record this as an **open operational blocker**, not an engineering defect: hosted administrator sign-in and real-operator UI acceptance remain unavailable while the only app-admin is blocked and has no active session.
- The blocker may be reconsidered only after the owner gives a separate, explicit authorization for the account-recovery action. Until then, keep the account state unchanged and continue only work that does not require administrator access.
- This instruction does not authorize a Vercel deployment or any unrelated production change.


## Owner clarification and Stage 8 engineering closure — 2026-12-12
- **Owner clarification supersedes earlier wording that implied an existing real administrator identity must be recovered:** all accounts currently present are test accounts only. The owner will personally create the intended system-administrator account later. No existing test account is to be treated as the owner's real administrator identity.
- Preserve the currently blocked/suspended test administrator exactly as it is. Do not unblock it, recover it, promote another test account, reset credentials, create a substitute admin, or change auth/ACL/database state to simulate owner setup. The owner will perform their own administrator creation later.
- **Stage 8 engineering/programming scope is CLOSED.** The final application candidate is commit `071ec58229649cd824a7d53cb94dfea127d608a2`; GitHub Actions run `48878007904` completed successfully with `validate`, `browser-stage3`, and `database-integration` all green. The run includes lint/unit/build validation, the eight-activity directory parser coverage, all 23 Stage 8 pgTAP assertions, all-migrations-from-empty isolated database application, existing database/concurrency/tenant-isolation regressions, and Stage 5 offline persistence/two-device/cold-start browser coverage.
- The Stage 8 code closure does **not** depend on signing into the hosted admin UI with a test account. Owner-created administrator onboarding and real operator acceptance are deferred until the owner performs that setup. This is a deferred operational/user-setup step, not an outstanding Stage 8 programming defect.
- No Vercel deployment was performed. No live business/account records were modified by Stage 8 acceptance work. This documentation-only clarification makes no application, migration, Supabase, authentication, or account-state changes.
