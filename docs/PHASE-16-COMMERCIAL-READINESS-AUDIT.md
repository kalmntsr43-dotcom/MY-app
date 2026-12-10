# Phase 16 — Final Commercial Readiness Audit

**F16-01 status: SOURCE-LEVEL COMMERCIAL JOURNEY AUDIT COMPLETE / SAFE UI REMEDIATION APPLIED / RELEASE NOT APPROVED.**

Baseline reviewed: `a084c11e494697b5176d4289bc9bb91f35dc7cf5` on `feature/phase-14-f14-79-employee-server-sync-2026-12-10`.

This is a source inspection and preparation record. It is not a live product acceptance, production database certification, or proof that the user journey works on a real device. No SQL, tests, build, lint, browser/device run, production database action, merge, or Vercel deployment was performed for F16-01.

## 1. Executive disposition

The application has the main merchant workflow surfaces in place: authentication, first-store setup, products, purchases, inventory, quick sale, returns, customer/supplier debts, cash/expenses/day close, reports, settings and an app-admin screen. Local-first persistence, an Outbox/sync worker, snapshot hydration, operation-intent recovery and two backup formats are also present in the source.

However, the app is **not yet commercially launch-ready**. The main blockers are not missing screen shells; they are unverified operational continuity and security boundaries:

1. Cold-start account access is cloud-verified. When offline, the app must not bypass the subscription/entitlement gate; the current user-facing failure message did not clearly explain this. F16-01 improves that message without weakening the gate.
2. Once the workspace is open, sync work is paused while offline and resumes on connectivity/visibility/periodic wake-up. This does not prove every operation is safe offline or that every operation family is supported by the sync worker.
3. A new device needs remote membership and snapshot access. Offline first-run draft persistence is not equivalent to a completed, cloud-linked shop.
4. Backup/restore code has substantial integrity protections, but real browser download/import behavior, large-file memory pressure, restore recovery and cross-device relink remain unverified.
5. The Reports screen has no dedicated CSV/export/download action identified in the reviewed screen source. The full-device and portable JSON backup are not substitutes for a merchant-friendly report export.
6. Phase 14 employee cloud sync and variant update/archive CAS remain intentionally incomplete and guarded. Phase 15 still requires catalog/RLS/storage and independent identity tests. Those are release blockers for the affected capabilities.

## 2. Merchant journey status

| Journey step | Source-level status | Readiness decision / remaining gate |
|---|---|---|
| Sign up / sign in | Implemented in `AuthScreen`: email/password, anonymous trial entry, input validation and Arabic common-error mapping. | Verify email-confirmation settings, anonymous-user conversion/ownership, rate limits, password recovery and duplicate account behavior in isolated auth tests. |
| Trial / subscription access | `App.tsx` checks authenticated session and calls `getAppAccess`; expired/blocked states and activation-code redemption are surfaced. | Keep fail-closed. Verify trial start/expiry, blocked accounts, code replay/limits, timezone edges and account conversion. Offline cold start remains unavailable until entitlement can be safely verified. |
| Create first shop | `FirstRunWizard` persists an idempotent setup draft, validates name/opening cash and calls `completeFirstRun`; initial inventory/debts are empty. | Verify interrupted creation, retry with same identity/key, pending cloud link, and no duplicate opening cash or store. UI copy must distinguish saved draft, local completion and cloud linkage. |
| Switch / add shops | Workspace selects among available local/remote memberships; Settings has a local add-shop path. | Audit whether locally added shops are intentionally local-only or must be linked to a cloud owner. Do not present a local-only shop as multi-device/cloud-ready until a secure linking flow exists. |
| Product catalog | Product screen and catalog sync/conflict flow exist; search/barcode lookup and product variants are present. | Verify create/edit/archive, barcode uniqueness, image/variant edge cases, role restrictions and outbox replay. Variant update/archive CAS remains guarded; do not release those actions as cross-device safe. |
| Purchases / suppliers | Purchase screen and supplier debt/payment paths exist. | Verify stock/cost/cash/debt reconciliation, supplier payment permissions, and replay/concurrent purchases on an isolated database. |
| Inventory / stock count | Inventory screen, damage and stock-count operations exist. | Verify negative-stock prevention, unit conversions, variant identity, concurrent stock adjustments and report parity. |
| Quick sale | POS screen, cart helpers, barcode lookup, suspended carts, cash/credit and receipt workflow exist. | Highest-priority device acceptance: rapid touch flow, duplicate taps, scanner input, suspended cart recovery, printer output, stock boundary, cash/debt atomicity and lost-response replay. |
| Returns / cancellations | Returns screen and sale/purchase cancellation paths exist. | Verify original-document linkage, quantity/value reversal, append-only ledgers, permissions and repeated request behavior. |
| Customer / supplier debts | Debt screen, payment allocations and pending-operation recovery are present. | Verify partial payments, allocation totals, customer-vs-supplier permission split, same-party/store references and concurrent payment rejection. |
| Cash / expenses / withdrawals | Cash screen uses local ledgers and durable operation intents for selected actions. | Verify no-negative-cash rules, duplicate submission, pending intent recovery and cash movement reconciliation. |
| Day close | Cash screen calls `closeDay` and displays the current-day close record. | Verify local date boundary for Yemen, repeated close, actual-vs-expected cash, correction policy and server replication. Server day-close RPC is membership-gated in source; cashier scope remains an explicit Phase 15 review item. |
| Reports | Reports screen builds period/custom-range report cards, product quantities and category profitability; unknown costs are warned. | Add/decide a user-facing report export/print path. Verify every figure against ledgers, returns, opening balances and day close. No dedicated CSV/download action was found in the reviewed screen source. |
| Backup / restore | Settings exposes same-device recovery JSON and portable offline JSON, with validation/preview/confirmation; portable restore intentionally leaves sync disabled. | See section 4. Must perform actual export/import/restore drills on representative Android and desktop browsers before launch. |
| App administration | Admin screen calls app-admin RPCs for account list, activation codes and block/unblock. | Verify direct RPC denial for non-admins and ensure app-admin does not imply store membership. No client-only admin check is security authority. |

## 3. Offline and connectivity behavior

### What the source currently supports
- Local data is stored in Dexie; the workspace's sync loop checks `navigator.onLine` and skips push/pull while offline.
- When connectivity returns, the worker is triggered by the `online` event; it also runs on visible-tab wake-up and a periodic interval.
- The sync flow pushes local Outbox events before pulling remote changes and keeps local data/outbox intact when sync errors occur.
- First-run form values are persisted as a local draft with stable store/event identity so the user can retry after interruption.
- Pending operation intents are surfaced in the sale/debt/cash workflows for recovery.

### Boundaries that must remain explicit
- `App.tsx` performs account entitlement verification before mounting the merchant workspace. A cold start without network can therefore stop before the local workspace is reached. This is intentional fail-closed behavior until a secure cached-entitlement design is reviewed; do not bypass it as a quick offline fix.
- An open workspace may continue local work, but that does not prove every business event has an implemented cloud handler. Unsupported events must remain visibly pending/blocked, never silently treated as synchronized.
- A new device cannot safely infer membership from a local backup. Portable restore explicitly suspends synchronization pending a separate secure relink flow.
- The browser's online flag is only a connectivity hint, not proof that Supabase is reachable or that an event was accepted.
- UI must distinguish: **محفوظ على هذا الجهاز**, **بانتظار المزامنة**, **متزامن**, and **تعارض يحتاج مراجعة**. Never use a generic success message for a locally committed but cloud-pending event.

## 4. Backup, export and restore audit

### Existing mechanisms
1. **Same-device recovery backup**: captures all device shops and recovery/sync state; validation occurs before restore; restore is designed as a transaction and the UI warns that data for every local shop on the device will be replaced.
2. **Portable offline backup**: intended for moving shop data to another device; excludes device identity and sync markers; portable restore leaves sync disabled until an independent secure cloud relink is completed.
3. The Settings screen requests persistent browser storage when supported and shows a backup reminder based on the last same-device backup timestamp.
4. Earlier backup integrity work documents cross-store ownership checks, reference validation, payment-allocation reconciliation, pre-clear validation and transactional restore. That work still needs final verification against the current branch and real browsers.

### Required final drills
- Export a full same-device backup containing multiple shops, pending outbox events, pending operation intents, suspended carts, stock/cash/debt ledgers and settings.
- Re-import into a disposable browser profile and reconcile record counts, balances, identity keys and event states.
- Test malformed, truncated, empty, oversized, wrong-version and cross-store-corrupt JSON; prove no live data is cleared before full validation.
- Test browser download behavior and file picker behavior on Android Chrome and desktop browsers; verify that object URLs are released and that files are actually saved.
- Portable restore on a second device must remain sync-disabled until cloud identity and store ownership are re-established. Verify that relink cannot duplicate sales, purchases, stock, debts or cash movements.
- Document backup frequency, off-device storage, retention, confidentiality and the merchant's restore responsibility in plain Arabic.

**Important:** a downloaded JSON file may contain commercially sensitive shop and customer information. The UI/help text should warn users to store it privately and not share it in messaging groups.

## 5. Safe application-level remediation applied in F16-01

Updated `src/App.tsx` error presentation for account/session/activation verification:
- Network/offline failures now explain that the app cannot verify entitlement while disconnected, direct the merchant to reconnect and retry, and explicitly warn not to clear browser storage.
- Other verification failures now use a stable Arabic support message rather than exposing raw backend error text.
- No entitlement condition was relaxed; no offline bypass or cached subscription grant was introduced.

This is a presentation-layer clarification only. It does not make cold-start offline access available.

## 6. Phase 14 and Phase 15 release dependencies

### Phase 14 — NOT VERIFIED / RELEASE HOLD
- Employee/payroll cloud sync remains design-only. Server tables/RPCs, mapping allow-list, durable receipts, Outbox dispatch, snapshot/feed hydration and role-filtered payloads must ship as one coordinated slice.
- Product-variant update/archive CAS remains design-only. Expected revision, server receipt/hash, stale-write conflict and replay handling are not implemented; client zero-RPC guard remains mandatory.
- Two-session financial concurrency harness and interruption/recovery tests remain authored but unexecuted.
- Final relink/snapshot/outbox recovery must prove no duplicated financial, stock or debt movements across devices.

### Phase 15 — NOT VERIFIED / RELEASE HOLD
- Source-level RPC classification and catalog preflight are prepared.
- Final-schema inspection still needs to enumerate every callable overload, effective grants, SECURITY DEFINER owner/search_path, RLS/FORCE RLS, policies, storage buckets/policies, views and default privileges.
- Direct tests are still required for owner, manager, cashier, non-member, suspended, blocked, expired, app-admin and non-app-admin identities.
- Explicitly decide and test cashier access to day-close and snapshot/feed projections; app-admin must not imply store membership.
- Last-admin recovery remains operator-controlled and needs a rehearsed, audited recovery record.

## 7. F16-02 — final deferred launch checklist

### Product and merchant journey
- [ ] Complete one end-to-end merchant day on a clean account with real empty data: sign-up → shop setup → products → purchase → sale → credit sale → partial collection → return → expense → day close → reports.
- [ ] Repeat with cashier and manager roles; prove each action is visible/hidden appropriately and server authorization independently agrees.
- [ ] Test a real Yemeni Android phone, low-end performance, intermittent 2G/3G/Wi-Fi, screen rotation, browser refresh and storage pressure.
- [ ] Test Bluetooth barcode scanner, phone camera barcode flow and receipt printer if those are launch claims.
- [ ] Verify all money remains integer YER and report profit/cash/debt/stock totals reconcile with underlying ledgers.
- [ ] Decide and implement report export/print if required for the commercial offer.
- [ ] Review all Arabic copy, empty states, validation errors, confirmation dialogs, pending-sync indicators and support instructions.

### Data safety and synchronization
- [ ] Run all code tests, lint, TypeScript and production build on the release candidate.
- [ ] Run backup/restore drills and corruption/no-partial-restore tests.
- [ ] Run isolated database migration replay, catalog/RLS/storage/role tests for Phase 15.
- [ ] Run Phase 14 concurrency, idempotency, interruption, snapshot, feed, multi-device and relink tests.
- [ ] Verify employee and variant capabilities are either fully implemented and tested or explicitly excluded/disabled in the commercial product.
- [ ] Verify no unsupported outbox event is silently acknowledged and no failed event is rewritten under a new identity.

### Release and operations
- [ ] Confirm production environment variables, auth redirect URLs, email confirmation/password recovery, rate limits and admin recovery process.
- [ ] Confirm backup/restore and incident-response runbooks, monitoring, support contact and release rollback procedure.
- [ ] Review subscription terms, trial wording, price, renewal/expiry behavior and activation-code handling.
- [ ] Review privacy notice and handling of shop/customer backup files.
- [ ] Obtain explicit approval before merge to master and Vercel deployment; preserve a known-good rollback commit.

## 8. F16-01 completion statement

F16-01 is complete as a **source-level readiness audit and safe UI messaging improvement**. It is not a declaration of commercial readiness. The main workflow screens and local backup facilities exist, but offline cold-start, real-device acceptance, report export decision, backup drills, Phase 14 sync/concurrency gates and Phase 15 authorization tests remain open.

No SQL or tests were executed, no build/lint was run, no database or migration was modified, no Phase 14 safety guard was lifted, and no merge or deployment occurred.


## 9. F16-02 — authoritative final verification and release runbook

This section supersedes the earlier short checklist in section 7 and is the single ordered execution contract for the final validation phase. It is a runbook, not evidence that any check has run.

### 9.1 Current development disposition

- F16-02 implementation scope: report CSV export and the final verification runbook are implemented/documented in this branch.
- Phase 16 development preparation: closed after the CSV code and its focused unit test are reviewed. The unit test is authored but has not been executed.
- Phases 1–13: retain their previously recorded implementation status; this document does not retroactively certify their runtime behavior.
- Phase 14: NOT CLOSED FOR RELEASE. The isolated harness is authored but unexecuted. Employee cloud synchronization remains a design/implementation gap; product-variant update/archive compare-and-swap and durable replay receipt remain guarded and must not be enabled.
- Phase 15: NOT CLOSED FOR RELEASE. Catalog/RLS/storage final-schema checks and direct identity-based authorization tests remain unexecuted. The read-only role matrix is not an identity test.
- Commercial launch: HOLD until every mandatory gate below is passed and recorded. Development preparation complete is not commercially ready.

### 9.2 Gate 0 — freeze and safety preflight

1. Confirm the release candidate branch and exact HEAD; record the master baseline separately.
2. Confirm the working tree/PR diff contains no unreviewed files and no secrets, real merchant data, or test credentials.
3. Confirm master remains unchanged until written merge approval.
4. Confirm no test command, SQL connection, migration, or deployment points to production.
5. Provision a fresh, disposable local PostgreSQL/Supabase database whose database name starts exactly with phase14_test_. Use two distinct synthetic Auth identities. Do not reuse production or shared development accounts.
6. Keep all Phase 14 client guards active. Do not enable employee sync, variant update/archive RPC calls, or offline entitlement bypass merely to make a test pass.

### 9.3 Gate 1 — code-level verification (run only at final validation)

Run from the repository root on the release candidate:

~~~bash
npm test
npm run lint
npm run build
~~~

The focused CSV test can be isolated during diagnosis:

~~~bash
npx vitest run src/features/reports/reportCsv.test.ts
~~~

Required code-level review:
- CSV starts with UTF-8 BOM, uses CRLF rows, quotes/escapes fields, preserves Arabic, dates, negative profit and integer YER values, exports all report sections, and neutralizes spreadsheet-formula prefixes in untrusted text.
- Report export uses the already-built report object; it must not recalculate or mutate accounting values.
- Review all Phase 14 tests, including src/domain/financialConcurrency.test.ts, src/domain/reports.test.ts, sync worker/dependency/entity-map/snapshot/hydration tests, operation-intent tests, and end-to-end acceptance tests.
- Review all Phase 15 source and authorization tests; add direct identity tests where no executable test exists. A passing unit suite alone does not close database authorization.
- Review backup/restore, onboarding, barcode/POS, and responsive-layout tests.
- Save the exact command, commit SHA, exit status, and CI/test artifact for each run. Do not mark a skipped or failed command as passed.

### 9.4 Gate 2 — isolated database schema and authorization preflight

Use only the local disposable database URL. The two-session runner independently refuses a database not named phase14_test_* or a non-local PostgreSQL server. Never echo or commit the URL.

First apply the repository migrations to the disposable database using the repository-approved local migration workflow. Then inspect the final schema and run the read-only preflights:

~~~bash
psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/phase14/inspect-financial-rpc-contracts.sql
psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/phase15/inspect-authorization-surface.sql
psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/phase15/role-matrix-assertions.sql
~~~

The preflight must account for every callable overload and effective grant, function owner, SECURITY DEFINER/search_path, RLS and FORCE RLS, policies, default privileges, views, storage buckets and object policies. Resolve every unclassified executable RPC before proceeding.

Install the Phase 14 test-only adapter and seed only synthetic fixtures:

~~~bash
psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/phase14/install-test-adapter.sql
psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -v PHASE14_USER_A_ID="$PHASE14_USER_A_ID" \
  -v PHASE14_USER_B_ID="$PHASE14_USER_B_ID" \
  -f scripts/phase14/prepare-fixtures.sql
~~~

Preconditions: both user IDs must be distinct pre-created local test identities. Use a fresh disposable database for each complete fixture lifecycle. The fixture scripts create PHASE14-labelled records and do not clean or rewrite merchant data. If the final schema differs from the scripts' assumptions, stop and repair the test package in a separate reviewed change; do not improvise SQL against production.

### 9.5 Gate 3 — Phase 14 two-session concurrency and replay

Run each financial race separately; each command launches two independent psql sessions and then reconciles durable ledger rows:

~~~bash
bash scripts/phase14/run-financial-two-session.sh last_unit_sale
bash scripts/phase14/run-financial-two-session.sh concurrent_debt_payments
bash scripts/phase14/run-financial-two-session.sh sale_vs_purchase_settlement
~~~

Then run the single-use activation redemption race with two different eligible synthetic account IDs and one synthetic active code with max_redemptions = 1:

~~~bash
PHASE14_SESSION_A_USER_ID="$PHASE14_USER_A_ID" \
PHASE14_SESSION_B_USER_ID="$PHASE14_USER_B_ID" \
PHASE14_ACTIVATION_CODE="$PHASE14_ACTIVATION_CODE" \
bash scripts/phase14/run-activation-redemption-race.sh
~~~

Required reconciliations include exactly one winner/one rejection where expected; no duplicate sale, purchase, payment, allocation, stock, cash, debt or operation receipt; correct identity mappings; final balances; stable idempotency after retry; and no cursor advancement on failed feed application.

Also run the documented F14 lock-order/deadlock, interruption/recovery, snapshot/feed parity, offline Outbox replay, two-device relink and operation-intent recovery cases. The existing three financial schedules plus activation race are not a substitute for these other scenarios. Any missing fixture or executable scenario must be added to the isolated harness before claiming full Phase 14 verification.

Known Phase 14 release blockers: employee cloud sync must be implemented end-to-end (server schema/RPC, authorization, idempotency receipt, entity mapping, Outbox dispatch, snapshot/feed hydration and role-filtered payload) or explicitly excluded from the commercial feature set. Variant update/archive must remain blocked until server-side expected-revision CAS, durable request receipt, stale-write conflict and replay tests are implemented. Do not remove client zero-RPC guards.

### 9.6 Gate 4 — Phase 15 identity, RLS and storage authorization

On the same disposable final schema, execute direct calls as independently authenticated synthetic identities. The catalog scripts are read-only inventories and do not impersonate users; passing them is not sufficient.

Required identities:
- owner and manager of the target store;
- cashier of the target store;
- active non-member;
- suspended member;
- blocked account;
- expired account;
- app-admin who is not a store member;
- ordinary non-app-admin.

For every exposed RPC overload, assert the positive and negative matrix. In particular:
- cashier may perform only the approved sale and customer-collection operations; deny supplier settlement and owner/manager-only purchase, expense, cash adjustment, returns, cancellation, inventory adjustment, catalog, payroll and security mutation;
- app-admin RPCs reject non-admins; app-admin status grants no implicit store membership;
- non-member/suspended/blocked/expired identities cannot read or mutate tenant data;
- day-close and snapshot/feed projections receive an explicit cashier decision and payload review;
- test every storage bucket and object path for read, insert, update and delete as each relevant identity;
- test direct table access, views, RPC overloads, default privileges and anonymous/PUBLIC grants, not only UI visibility.

Record identity, role, function signature, expected result, actual result and evidence. Any unexpected grant, row visibility or mutation is a release blocker.

### 9.7 Gate 5 — merchant, device, offline and recovery acceptance

Use clean synthetic merchant accounts and a disposable test environment, never the demo shops as evidence of merchant data. Complete and record:

1. Owner journey: signup/sign-in, trial/activation, first shop, catalog, opening stock, purchase, cash sale, credit sale, partial collection, return, expense, cash movement, day close, reports and CSV download.
2. Manager and cashier journeys with direct server authorization verified alongside UI behavior.
3. Multi-shop switching and new-device membership/snapshot behavior.
4. Two-device concurrent sales, debt collection, stock updates, reconnect, duplicate request, lost response and interrupted sync recovery.
5. Offline open-workspace behavior and cold-start entitlement behavior. Confirm the gate remains fail-closed when cloud entitlement cannot be verified; do not clear browser storage to troubleshoot.
6. Backup drills: full same-device export/import; portable backup on a second device; malformed, truncated, oversized, wrong-version and cross-store-corrupt files; prove invalid restore never partially clears live data; prove portable restore stays sync-disabled until secure relink.
7. Real Android Chrome and desktop browser download/import; check CSV opens with readable Arabic and correct numeric cells in supported spreadsheet software.
8. Barcode scanner/camera and receipt printer only if included in launch claims; otherwise explicitly mark them out of scope.
9. Verify YER is integer-only and reconcile cash, debt, stock, returns, profit and day-close totals against source ledgers. Unknown costs must remain visibly marked as estimates.

### 9.8 Gate 6 — release review, merge and Vercel deployment

Only after Gates 0–5 pass:
1. Produce one signed-off release report listing all test evidence, known limitations, schema version, candidate SHA and rollback SHA.
2. Confirm no unresolved P0/P1 security, data integrity, sync, backup or accounting issue. Explicitly decide whether employee sync and variant update/archive are excluded or completed.
3. Review environment variables, Supabase URL/keys, auth redirect URLs, email confirmation/password recovery, rate limits, subscription/trial rules, admin recovery, privacy notice, support process, monitoring and backup retention. Never put secrets in GitHub or chat.
4. Obtain the user's explicit approval to merge. Merge the reviewed release branch into master only then; do not rewrite the protected baseline.
5. Obtain separate explicit deployment approval. Deploy the merged, verified SHA to Vercel, verify the deployment SHA and production smoke checks, and retain the previous known-good deployment for rollback.
6. If any post-deploy smoke check fails, roll back using the recorded procedure; do not run emergency production SQL without a separately reviewed and authorized migration plan.

### 9.9 Evidence ledger

For every gate, record: gate number, date/time, environment/database identity (never credentials), commit SHA, exact command or manual scenario, operator, expected result, actual result, evidence link, defect reference and pass/fail/blocked status. A gate is PASS only when its required evidence exists. Authored, reviewed, not run, blocked and passed are distinct states.

## 10. F16-02 completion boundary

F16-02 is complete as a code-and-documentation change once the CSV export and focused test are committed and the authoritative runbook is committed. The test is authored, not executed. No SQL, test suite, lint, TypeScript build, browser/device acceptance, database action, merge, or Vercel deployment is performed in this development-preparation batch.

The stage-16 preparation milestone may be marked complete; this does not certify that every implementation detail in Phases 1–16 is complete or that Phases 14/15 are release-closed. The commercial release remains HOLD until Gates 0–5 pass, the remaining Phase 14/15 implementation gaps are resolved or explicitly excluded, and the separate merge/deployment approvals are obtained.


## 11. F16-03 — isolated Phase 14/15 verification workflow preparation

**Implementation status: WORKFLOW AND TEST HARNESS COMMITTED / FIRST EXECUTION PENDING. This is not a test pass.**

Added the separate workflow:
- .github/workflows/phase14-15-isolated-verification.yml
- scripts/phase14/prepare-activation-fixture.sql
- scripts/phase15/prepare-runtime-fixtures.sql
- scripts/phase15/assert-runtime-identity.sql
- scripts/phase15/run-runtime-identity-matrix.sh
- scripts/phase15/README.md

The workflow starts a clean local Supabase stack, applies the tracked migrations to an empty local database, creates seven synthetic Auth users using only the local Auth admin endpoint, and clones that migrated database into a separate phase14_test_ci database. All Phase 14 runners still enforce the phase14_test_ prefix and loopback-only PostgreSQL host. The test adapter remains under scripts/ and is not a production migration.

It then orchestrates:
- last_unit_sale;
- concurrent_debt_payments;
- sale_vs_purchase_settlement;
- the single-use activation-code redemption race;
- read-only Phase 15 authorization/RLS inventories;
- runtime database identity contexts for owner, manager, cashier, app_admin, suspended member, blocked member and non-member;
- tenant visibility, catalog/member write rules, purchase RPC role gate, app-admin RPC restrictions and private Storage access denial.

The Phase 15 runtime script uses independently created Auth user IDs, SET ROLE authenticated and per-session request.jwt.claim.sub/request.jwt.claims values to exercise auth.uid(), RLS and RPC authorization inside PostgreSQL. This is a database authorization-context test, not an end-to-end signed bearer-token/API-gateway login test. Do not overstate its coverage.

**Storage finding:** the tracked application migrations do not currently define an app-specific storage.objects policy or provision a product bucket. The test harness checks deny-by-default behavior for a private synthetic object. It does not claim that a merchant upload/download feature is ready. If storage is a launch feature, tenant-scoped bucket policies and positive/negative object-path tests remain required.

No new production migration was added because the current migration set already contains the schema prerequisites for these tests. The added fixtures and adapter are test-only and refuse a non-local or non-phase14_test database.

First push-triggered workflow run: 48618293792 on commit 3cd24a7c5891754edc49217814cd298eb7aa5e73. At the time this section was written, GitHub reported the run as pending and had not yet exposed its job result. Its result must be recorded separately after completion; authored scripts and a pending run are not evidence of passing scenarios.

Employee cloud sync and product-variant update/archive CAS remain guarded and are not implemented by this workflow. No merge, production SQL, production database connection or Vercel deployment is authorized by this preparation work.


## Production migration reconciliation gate — 2026-12-10

A read-only comparison of the intended production project's migration ledger against the tracked branch migration directory found 64 applied ledger rows versus 55 tracked SQL files: 40 exact version/name matches, 14 same-name migrations with different version prefixes, 10 production migration names without matching source files, and one branch-only `product_variants_canonical_foundation` migration. This prevents safe direct application of the branch migration directory to production. The complete mapping and safe reconciliation procedure are recorded in `docs/PRODUCTION-MIGRATION-RECONCILIATION-2026-12-10.md`.

No production DDL, migration-ledger repair, or data mutation was performed. PR #14 remains unmerged. The migration reconciliation gate is blocking until all ten missing source migrations are recovered/reconstructed, the fourteen timestamp pairs are proven equivalent, and the branch-only canonical foundation file is classified.

The isolated Phase 14/15 harness now successfully starts local Supabase, applies all tracked migrations, creates synthetic Auth users, and clones the local database into the reserved test database after excluding privileged extension ACL/default-ACL entries. The next observed failure was a false-positive locality guard: PostgreSQL inside Docker reports its container-private server address although the connection URL uses loopback. The test launcher and SQL adapter were changed to validate the supplied client URL host (`localhost`, `127.*`, or `::1`) and the `phase14_test_*` database name. A fresh CI run is required to validate the corrected harness; the previous Phase 14/15 scenario run did not pass because it stopped at that guard.

The Phase 15 identity runner now independently validates the loopback connection URL and reserved database name before executing its SQL matrix. This remains database authorization-context testing, not end-to-end bearer-token/API-gateway testing.


## Phase 14 financial runtime evidence — 2026-12-10

Run `48628323772` on commit `0cb8064f9186a060d393022d1951da81ec01e3a8` completed local Supabase startup, clean migration application, synthetic Auth provisioning and the isolated database clone successfully. Its three independent financial two-session scenarios all emitted durable passing assertions:

- `last_unit_sale`: one committed sale, one rejected competing sale; ledger/stock/cash assertions passed.
- `concurrent_debt_payments`: one committed payment, one rejected competing payment; debt/payment/allocation/cash assertions passed.
- `sale_vs_purchase_settlement`: both sessions committed; purchase payable, supplier settlement, stock, cash and identity-mapping assertions passed.

The same run stopped before activation redemption because its wrapper pointed to the wrong schedule directory. That path was corrected in commit `40c7ef628104f31813650f9835aeb584b7344d0c`. The new run `48629202116` is pending; activation race and the Phase 15 identity/RLS matrix remain unverified until that run completes. These three financial scenario passes do not replace the missing production-schema compatibility test.
