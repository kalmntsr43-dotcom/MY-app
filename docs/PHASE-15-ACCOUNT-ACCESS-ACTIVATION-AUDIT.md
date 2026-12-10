# Phase 15 — account access, trial, activation, and authorization audit

**Status: INITIAL REPOSITORY REVIEW COMPLETE / IMPLEMENTATION CHANGES NOT YET AUTHORIZED BY EVIDENCE.**

This is a repository-only review of the existing account lifecycle. It does not change
application code, SQL, Supabase, account/store data, `master`, or deployment.

## Existing flow observed

1. `src/features/auth/AuthScreen.tsx` supports email/password sign-up and sign-in,
   plus anonymous sign-in for the free-trial entry point.
2. `src/App.tsx` first resolves the Supabase Auth session, then calls
   `getAppAccess()` for authenticated sessions. The shop workspace is gated behind
   that access response. Activation redemption calls `redeemActivationCode()` and
   refreshes access state afterwards.
3. `src/accessGuard.ts` reads `get_my_account_access` and validates the returned
   shape before the app trusts it. Activation uses the server RPC
   `redeem_activation_code`; the client does not calculate or extend entitlement.
4. `supabase/migrations/202612080001_account_bound_trial_and_activation_codes.sql`
   defines account-bound 30-day trials, account status, hashed activation codes,
   redemption records, admin-only code issuance, admin account listing/status RPCs,
   and row locking of a code during redemption.
5. `supabase/migrations/202612080023_enforce_account_access_at_database_boundary.sql`
   adds the account-entitlement check to store membership/role helpers and store
   creation, so hiding the workspace in React is not the only access boundary.
6. `src/features/admin/AdminScreen.tsx` uses server RPCs to issue codes, list
   account access, and block/reactivate accounts. The UI validates code duration
   and redemption count before submitting, while the SQL RPC repeats server-side
   validation.

## Positive controls already present

- Trial start is tied to the Auth user creation timestamp by the database trigger,
  rather than a browser clock or local storage.
- Entitlement state is returned by a server RPC and is not locally extendable.
- Activation code plaintext is returned only at creation; the database stores a
  bcrypt hash, and redemption serializes use of a code with `FOR UPDATE`.
- A unique constraint prevents the same account from redeeming the same code twice.
- Admin operations check membership in `app_admins` in SECURITY DEFINER functions.
- Store membership and store creation check current account entitlement at the
  database boundary.
- Expiry/blocking does not intentionally delete local shop data.

## Gaps to resolve before changing behavior

### A. Client response validation
- `parseAccessState()` validates basic enums, dates, and nonnegative integer day
  counts, but does not fully enforce cross-field consistency (for example, a
  `subscription` mode should require a future `subscription_until`; a `trial`
  mode should require no active subscription and a positive server-derived
  remaining period).
- It accepts a future `trial_started_at` and does not bound `remaining_days` to a
  documented maximum. Decide whether these are invalid contract states and add
  focused parser tests before tightening validation.
- `AdminScreen.reload()` casts RPC data to `AccountRow[]` without validating each
  row. Add a runtime parser and malformed-row tests before relying on this payload
  for administrative actions.

### B. Entitlement boundary coverage
- The migration updates selected store membership helpers and store insert/update
  policies. Audit every SECURITY DEFINER RPC, direct table policy, storage policy,
  and employee/payroll path for a bypass or an accidental block.
- Confirm that a blocked/expired account cannot read or mutate protected business
  records through direct PostgREST calls, while backup/export and account recovery
  remain intentionally available.
- Verify role separation (owner/manager/cashier) independently from account-level
  entitlement. An active account must not imply owner privileges in a store.
- Check whether anonymous Auth users are intentionally supported for commercial
  trials, how they can be converted to durable email accounts, and whether
  duplicate anonymous accounts can be created without friction controls.

### C. Activation-code lifecycle
- Add concurrent redemption tests using independent sessions: last available use,
  same account racing the same code, distinct accounts racing a single-use code,
  expiry boundary, disabled code, and replay after a committed response is lost.
- Confirm the intended rule for a multi-use code: the same account is currently
  prevented from redeeming one code more than once by the unique redemption
  constraint. Document this as intentional or revise only after product approval.
- Review admin bootstrap and recovery: no new Auth signup should become an admin
  automatically; loss of the final admin must have a controlled recovery path.
- Confirm the admin panel does not expose full code hashes or permit non-admin
  enumeration via direct RPC calls.

### D. Product lifecycle / commercial policy
- Confirm the intended trial start point for anonymous sign-in versus email signup.
- Define whether activation extends from the later of now, current subscription end,
  or trial end (the current SQL uses that later point).
- Decide whether account block pauses subscription time (current behavior does not
  pause it) and whether reactivation restores remaining time or continues wall-clock
  expiry.
- Define account conversion, account deletion, data export, and retention behavior
  before public launch. Expiry must not silently delete store data.

## Recommended implementation sequence

1. Add focused unit tests for the access-state parser and an admin-account response
   parser; do not alter the server contract in the same change.
2. Audit all database access paths and RLS policies against the account and store
   role matrix; record exact RPC/table coverage.
3. Add isolated database tests for activation-code concurrency and entitlement
   bypass attempts.
4. Decide and document anonymous-trial conversion and admin recovery policy.
5. Only then implement the smallest code/SQL changes, each with focused tests and
   a separate review. Production SQL and account data remain untouched until a
   separately authorized release process.

## Explicit non-actions

No application code or SQL was modified for this initial review. No database was
connected to, no account/store rows were read or changed, and no tests/build/lint,
browser/device trial, merge, or deployment was run.


## First focused implementation — entitlement response consistency

Updated `src/accessGuard.ts` and `src/accessGuard.test.ts` on the working branch:

- Reject a trial start timestamp in the future.
- Require a positive server-reported remaining-day count for an allowed trial/subscription.
- Require subscription mode to include a future `subscription_until`.
- Reject trial mode when a future subscription end is also present.
- Require expired mode to report zero remaining days.
- Added focused tests for future trial start, missing subscription end, and inconsistent expired state; corrected the expired fixture to use a genuinely past trial start.

These checks validate the server response contract; they do not calculate or grant access locally. They do not replace database-boundary authorization or the still-required independent-session activation-code tests.

**Not yet addressed:** runtime parsing for `admin_list_account_access` rows, full RPC/RLS/storage policy inventory, anonymous-account conversion policy, admin bootstrap/recovery, and activation-code concurrency schedules. No tests or build were run.


## Focused implementation — admin account-list contract

Added `src/features/admin/accountAccessParser.ts` and its focused test file, then wired the parser into `AdminScreen.reload()`.

- The UI no longer trusts `admin_list_account_access` via a TypeScript cast. It validates the complete response before rendering.
- Validates array shape, UUID format and uniqueness, email type, status/access-mode enums, timestamps, non-future trial start, integer trial/remaining days, and cross-field consistency for trial/subscription/expired/blocked modes.
- Invalid or malformed rows fail closed and surface an error rather than rendering a partial or misleading account list.
- Added tests for valid trial/subscription/blocked rows, malformed payload, invalid/duplicate IDs, invalid/future dates, and inconsistent access states.

## Activation-code independent-session scenario authored

Added:
- `scripts/phase14/schedules/activation-redemption-session-a.sql`
- `scripts/phase14/schedules/activation-redemption-session-b.sql`
- `scripts/phase14/run-activation-redemption-race.sh`

The two SQL files use separate pre-created eligible Auth users and the same pre-created active single-use code. They set each session's authenticated subject and call the existing `public.redeem_activation_code(text)` RPC. The wrapper requires exactly one success and one expected rejection, then checks the durable code counter and redemption-row count.

This is an authored independent-session race scenario; it has **not** been executed. It requires a disposable local database with the existing migrations applied, two distinct eligible account users, and a fresh single-use activation code. It does not create or seed any fixture itself.

## Remaining phase 15 security gates

- Full RLS, SECURITY DEFINER, storage-policy, and direct-table/RPC inventory remains incomplete. The existing account-boundary migration protects the shared `is_store_member`, `current_store_role`, and `create_store_for_current_user` paths, but this is not proof that every privileged business RPC is gated.
- The role model remains separate from account entitlement: owner/manager/cashier permissions must be checked per operation and per store membership. No client-side role broadening was added.
- Admin bootstrap/final-admin recovery, anonymous-trial conversion, and account lifecycle/deletion/export policy remain product/security decisions, not inferred defaults.
- Activation race SQL is prepared but not run; no claim of concurrency proof is made.


## Role matrix and last-admin recovery review

Added `docs/PHASE-15-ROLE-AND-ADMIN-RECOVERY-SECURITY.md`.

Confirmed current facts:
- Client roles are `owner | manager | cashier`; the app-admin flag is obtained through `is_current_user_app_admin()` and only controls visibility of the admin navigation.
- Admin RPCs independently check `app_admins`, use SECURITY DEFINER with a pinned search_path, and have authenticated-only EXECUTE grants.
- The account status RPC prevents an administrator from blocking their own account.
- There is no supported admin add/remove RPC or last-admin recovery path in the reviewed migration.
- The account-boundary migration checks entitlement and active membership, but does not prove every business RPC/table/storage path enforces a role-specific policy.

No role policy was changed because the repository evidence does not yet provide a complete operation-to-RPC/RLS map or approved product permission matrix. The document records a proposed minimum role contract and requires direct PostgREST/RPC tests for owner, manager, cashier, non-member, suspended member, blocked, and expired identities. It also records an operator-controlled break-glass recovery procedure; no self-promotion endpoint is introduced.

**Phase 15 is not closed.** The role/RLS inventory, isolated authorization tests, and an approved platform-level admin recovery mechanism remain open. No SQL, `src/domain/`, production account, or membership data changed.


## Authorization inventory tooling

Added read-only `scripts/phase15/inspect-authorization-surface.sql` to enumerate public/storage RLS policies, function definitions, SECURITY DEFINER configuration, owners, EXECUTE grants, storage object policies, and store membership constraints. Added `scripts/phase15/role-matrix-assertions.sql` as a preflight and test-case contract for owner, manager, cashier, non-member, suspended membership, blocked/expired account, and app-admin/non-admin identities.

These scripts have not been executed. They do not claim that every current business operation is role-gated; that conclusion requires running the inventory on the complete isolated schema and executing each case through separate authenticated sessions. The operator-only final-admin recovery design is documented in `docs/PHASE-15-ROLE-AND-ADMIN-RECOVERY-SECURITY.md`.


## Financial RPC role evidence cross-reference

The Phase 14 source inventory in `scripts/phase14/FINANCIAL-RPC-CONTRACT-INVENTORY.md` now records the verified sale, purchase, and payment sync RPC signatures and their delegated atomic business RPCs. It also records the known role distinction in `post_payment`: supplier settlement is owner/manager-only, while customer payment permits owner/manager/cashier. This narrows the role review but does not close it; the full SECURITY DEFINER/RLS/storage inventory and real-identity authorization matrix remain unexecuted and open.


## F14-88 cross-phase security reconciliation

The store-role and system-admin review is now cross-referenced with the Phase 14 employee/variant sync gates in docs/PHASE-14-CONCURRENCY-AUDIT-PLAN.md section 53 and docs/PHASE-15-ROLE-AND-ADMIN-RECOVERY-SECURITY.md.

Important separation:
- Account entitlement (active/trial/subscription/blocked/expired) does not grant a store role.
- Store membership role (owner/manager/cashier) does not grant app-admin powers.
- App-admin status only authorizes the system RPCs that independently check app_admins.
- Employee/payroll cloud synchronization remains disabled/unimplemented at the server-sync boundary; local employee integrity is not cloud-sync acceptance.
- Product variant update/archive remains fail-closed until compare-and-swap plus durable idempotent replay is implemented server-side.

Phase 15 remains open: full RLS/SECURITY DEFINER/storage/direct-table coverage, isolated identity-based role tests, and operator-controlled last-admin recovery evidence remain required. No production account, membership, entitlement, or database data was inspected or changed in F14-88. No tests, SQL, build, or deployment were run.


## F14-89 — Expanded static catalog coverage and role-test contract

Added `scripts/phase15/inspect-authorization-surface.sql` catalog sections for effective anon/authenticated table privileges, sequences, storage buckets, views/materialized views and default ACLs. Added function-signature discovery to `scripts/phase15/role-matrix-assertions.sql` so the review does not assume overloaded RPC signatures.

Added `docs/PHASE-15-STATIC-AUTHORIZATION-SURFACE-INVENTORY.md` to classify source-reviewed authorization layers and list the final evidence needed for each surface. This remains static repository review: it cannot prove the live/final database catalog or runtime identity behavior. The scripts have not been executed. Phase 15 remains open until catalog output and independent-session direct table/RPC/storage tests are reviewed.


## F14-90 — RPC authorization classification cross-reference

Added `docs/PHASE-15-RPC-AUTHORIZATION-CLASSIFICATION.md` with the source-level classification of the repository-defined public RPC families, including the separate app-admin scope and delegated sync-wrapper rules. Updated `scripts/phase15/role-matrix-assertions.sql` to join that classification to the final catalog's actual function overloads and surface any executable public function without a source classification.

The source inventory records the customer-collection/supplier-settlement distinction in `post_payment`, the cashier sale allowance, owner/manager-only purchase and management operations, and the separate `app_admins` checks. Membership-only day-close and snapshot/feed paths remain explicit review items; cashier payload projection and independent identity tests are still required.

**Phase 15 remains open.** No catalog query or identity test was executed; this is not runtime authorization certification.
