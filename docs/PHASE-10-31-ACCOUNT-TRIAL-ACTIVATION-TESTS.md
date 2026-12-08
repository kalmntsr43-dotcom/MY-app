# Phase 10.31 — Account trial and activation integration tests

Date: 2026-12-08

## Coverage added

The isolated Supabase database suite now includes `supabase/tests/120_account_trial_activation.test.sql`.

It checks:

- A newly created Auth account receives one account-bound 30-day trial row.
- Trial status and access are reported by `get_my_account_access`.
- Ordinary users cannot create activation codes, list all account access, block another account, or directly edit access rows.
- Account-level RLS prevents one user from reading another user's access row.
- System administrators can create activation codes and list account access.
- A 90-day activation code can be redeemed by its configured number of distinct accounts.
- A user cannot redeem the same code twice.
- A fully redeemed code and an expired code are rejected.
- Successful redemption extends access beyond the trial.
- A blocked account is denied access and cannot redeem a code.
- A system administrator cannot block their own account.

## Validation status

Verified by GitHub Actions on commit `1febb3813096a218be7542e18819f8934cf9090e`:

- All migrations, including the append-only correction `202612080020_admin_account_access_email_cast.sql`, applied from an empty local Supabase database.
- Application tests and production build passed.
- Twelve database test files passed with 293 assertions total.
- Local Supabase stopped successfully.

The integration test exposed a real `admin_list_account_access` return-type mismatch (`auth.users.email` is varchar while the function promises text). Migration 020 now casts the email to text. The test also verifies that ordinary users cannot directly update account access and that code-table internals remain inaccessible to them.

## Limits

- This test exercises the migration's database functions, not the complete UI sign-up/login/subscription journey.
- No payment provider or automatic payment collection is integrated by this migration.
- The admin bootstrap remains a controlled operational step; no public endpoint can grant app-admin status.
- No production Supabase database has been changed; no merge or deployment has occurred.
