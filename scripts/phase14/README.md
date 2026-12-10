# Phase 14 — isolated PostgreSQL two-session harness

This is an execution scaffold, not a passing concurrency suite. It launches two
independent `psql` processes against the same local disposable database so
session schedules can overlap.

## Safety boundary

- Requires `PHASE14_TEST_DATABASE_URL`; never reads the app's Supabase URL or
  application secrets.
- Refuses databases whose name does not start with `phase14_test_`.
- Refuses non-local PostgreSQL server addresses.
- Does not create, migrate, truncate, or drop a database.
- The caller is responsible for provisioning a disposable database and
  cleaning it up after the run.
- Never point this runner at production or a shared development database.

## Invocation

```bash
PHASE14_TEST_DATABASE_URL='postgresql://.../phase14_test_local' \
  bash scripts/phase14/run-two-session.sh \
  scripts/phase14/schedules/session-a.sql \
  scripts/phase14/schedules/session-b.sql
```

Each SQL file runs in its own `psql` process and therefore its own independent
connection. Use explicit database-side barriers (for example, test-only
advisory locks and bounded `lock_timeout` / `statement_timeout`) to prove
overlap deterministically. Do not use sleeps as the only synchronization
mechanism.

## Current implementation boundary

The launcher and safety checks are present. The scenario SQL files, fixture
lifecycle, authenticated JWT/session setup, assertion collection, and
machine-readable reconciliation report are not yet implemented. A successful
launcher exit alone is not proof of any business invariant. The financial
schedules listed in
`docs/PHASE-14-F14-80-VARIANT-CONCURRENCY-RECOVERY-ACCEPTANCE.md` remain open.


## Activation-code single-use race scenario

A parameterized scenario is available:
- `schedules/activation-redemption-session-a.sql`
- `schedules/activation-redemption-session-b.sql`
- `run-activation-redemption-race.sh`

Pre-provision, in the disposable local test database only:
1. Two distinct Auth users with active, eligible `account_access` rows.
2. One active activation code with `max_redemptions = 1`, not expired, and its plaintext value available to the test operator.
3. Existing migrations applied to this disposable database.

Set `PHASE14_SESSION_A_USER_ID`, `PHASE14_SESSION_B_USER_ID`, and `PHASE14_ACTIVATION_CODE`, then run the wrapper. It launches both independent sessions through the safety-checked two-session runner, asserts one successful RPC and one expected rejection, and reconciles one counter increment and one redemption row. The code is not printed by the wrapper. Do not use production or shared development credentials/data.

This schedule is authored but unexecuted. It covers activation redemption only; it is not evidence for financial concurrency or employee/variant synchronization.


## Financial concurrency schedule contracts

Three A/B pairs are present:
- `schedules/last_unit_sale-session-{a,b}.sql`
- `schedules/concurrent_debt_payments-session-{a,b}.sql`
- `schedules/sale_vs_purchase_settlement-session-{a,b}.sql`

These are deliberately fail-closed contracts. Each checks for the test-only adapter function `public.phase14_test_run_session(text,text)`; if absent, it exits with status 78 before attempting a business write. The adapter is not implemented yet. See `FINANCIAL-TWO-SESSION-SCENARIOS.md` for fixture, barrier, real-RPC adapter, and reconciliation requirements. Do not call these runnable or passing tests until the adapter and isolated fixtures exist.


## Verified financial RPC contract inventory

See `FINANCIAL-RPC-CONTRACT-INVENTORY.md` for migration-backed signatures and the client sync dispatch mapping. `inspect-financial-rpc-contracts.sql` is a read-only catalog/column/constraint inspector; it is authored but has not been run. The three financial schedules still fail closed because `public.phase14_test_run_session(text,text)` and its fixture/barrier protocol are not implemented. Do not install a test helper in production migrations or interpret a launcher exit as a concurrency pass.
