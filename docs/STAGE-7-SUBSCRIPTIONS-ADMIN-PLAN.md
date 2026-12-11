# Stage 7 — Subscriptions, trial, activation and administration
Status: OPEN — reuse audit complete; initial candidate and app fixes authored. Baseline fe3e9ad1504570b5619e96bdf5865751005d77c7, green 48862643606. Work on master and approved Supabase project only, no Vercel, live fixtures or deletion.

## Reuse audit
Original plan: 30-day trial, annual subscriptions, renewal, merchant account administration, administrative permissions, account suspension/reactivation, expiration notices and data preservation. Existing entitlement policy remains unchanged. Seven relevant branches compared against baseline; no missing account/auth/admin source paths found in their scoped inventories. Ancestor backup and integration refs have zero ahead commits; diverged auth, onboarding, audit and UX refs are not wholesale merged. This is a scoped inventory, not exhaustive behavior equivalence.

Confirmed existing: account_access, app_admins, activation_codes (bcrypt hash), activation_code_redemptions (unique user/code), Auth trial trigger, server account gate, code issue/redeem, admin list/status RPC, validated admin list and search/filter/7-day warning, 365-day default code, existing account tests 120/140/210/240, user renewal form and expiry notices. Existing policy extends from later of now/trial/subscription, block does not pause elapsed time; do not add pricing, automatic billing, admin self-promotion or staff entitlement delegation without policy approval.

## Initial gaps and fixes
- Hosted get_my_account_access returns SQL NULL for expired never-subscribed accounts (active AND (NULL OR false)); parser rejects it and hides renewal screen. Candidate coalesces to false, maintains existing shape.
- Fallback creation of missing account_access used now(), risking trial restart. Reconstruct only from existing Auth creation date; fail closed if absent. No change to historical account rows or original launch-trial dates.
- Redemption checked blocked state before locking account. Lock account row before code claim, preserving one redemption per account and existing extension/validation semantics. No new payment mechanism.
- Bind production login entitlement and redemption RPC/receipt to captured session identity. Reject contradictory allowed flag in client.
- Added isolated SQL regression for expired/absent entitlement, annual renewal and existing store preservation. CI generates candidate migration only in disposable database. Not applied live; CI pending.

## Remaining
Actual concurrent activation races (same code/last use/block), code management/revocation and audit, admin identity/last-admin recovery review, session expiry refresh, existing anonymous-trial conversion, real browser signup/expiry/renewal/admin acceptance, parity and hosted postchecks. Review existing controls before additions. Physical devices and release deferred.

## Monthly and annual policy — approved by owner
Monthly 30 days and annual 365 days use the existing duration_days code contract; no duplicate entitlement table or automatic charging. Preserve custom durations and legacy codes; renewals extend the later of trial expiry, current expiry and now. Admin preset buttons and user renewal descriptions are explicit. Actor-bound system-admin requests; monthly/annual SQL regression added. No prices assumed. CI pending.

- Candidate adds restricted admin list/disable RPCs using existing codes (no hashes or plaintext in results), atomic private audit for issuance/redemption/disable/status changes, blocked-admin denial on existing admin RPCs and serialized admin account status changes. No retroactive audit backfill or revocation of purchased time. 14 isolated assertions added; not live.

- Running online entitlement is rechecked every 30 seconds, on reconnect and visible-page return without remounting valid workspaces; explicit deny or online verification error locks the account, clears lease and preserves rows. Activation is serialized in UI and stale response ignored on identity change. Existing signed offline behavior retained. Known code errors now get safe actionable Arabic text. CI pending.

- Monthly/annual preset run 48864425860 passed all jobs, including 30-day renewal stacked onto 365-day entitlement. Added independent concurrent sessions for last code use, same-account duplicate use, and a committed block winning before redemption. No test writes to hosted data. New run pending.

- Added real browser acceptance for admin monthly/annual code issuance, disable unused code, expired merchant renewal, stacking an annual renewal on a monthly subscription, remote block/unblock, preserved shop and system audit. Uses local-only fixture; no live accounts, codes or merchant records. New result pending.

## Acceptance checkpoint and hosted promotion hold
Run 48865501351 at fc10842fc9ae1df1bce533083f26f395e5d9578b passed all three jobs, including actual browser acceptance for both paid durations, disabled-code refusal, renewal, block/unblock, data preservation, system audit, and previous suites. Concurrent code-use/block test also passed. Hosted read-only preflight: one existing system administrator, blocked, not anonymous, email not confirmed, within existing trial/subscription time, no Auth ban. Ready admin count zero. Do not apply security changes that would remove the only remaining administration path before the account owner explicitly authorizes a secure recovery. Do not auto-confirm email, reset password, unblock user, add admin, or delete any account. Recovery: verified account owner completes email confirmation and authorizes reinstatement or explicitly designates a verified alternative admin; then repeat aggregate preflight and isolated acceptance and apply exact tested candidate. Existing database has anonymous accounts; no identity merge or new trial authorized. Added test for existing self-block prevention and actual reciprocal-admin block serialization; final test run pending. See supabase/diagnostics/stage7_admin_promotion_preflight.sql.

- Run 48866254889 passed all jobs, including the reciprocal admin block test. Added guest conversion in the current account (email confirmation, then password); no signUp, account merge, trial reset, or store reassignment. Self-service Auth PUT /user bound to the original verified JWT, and continuation hint contains only account ID and pending flag. The panel is accessible during active trial and expiry, not blocked state. Isolated Auth/browser acceptance still required; no hosted Auth settings changed.

- Local CLI Auth config enables anonymous sign-in/manual linking/email confirmation and Mailpit for real disposable email confirmation. Added browser acceptance of guest signup, existing store, actual email confirmation, password setup, independent-device login, identical account UUID/trial dates/store. Hosted Auth provider configuration and email delivery remain separate, unmodified.

- Hosted aggregate audit also showed zero admins with an active store membership. Moved system administration to independent `/admin` after account gate and verified system-admin RPC, with offline/revocation lock; removed duplicate nested route. Existing shop navigation still links to it and onboarding offers the link only for verified admins. Browser acceptance now uses an administrator with no store and tests denial of the direct route for merchant. No commercial gate changes. Final CI pending.

- Run 48867440924 passed SQL, concurrency, subscription browser and earlier scenarios, but trial conversion timed out on the success notice after requesting email link. Added test-only Auth method/status/error-code and safe panel-alert diagnostics (no tokens, confirmation links, passwords or response bodies). No claim of successful conversion yet.
