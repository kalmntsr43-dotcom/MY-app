# Phase 14 — isolated PostgreSQL two-session harness

This is an execution scaffold, not a passing concurrency suite. It launches two
independent `psql` processes against the same local disposable database so
session schedules can overlap.

## Safety boundary

- Requires `PHASE14_TEST_DATABASE_URL`; never reads the app's Supabase URL or
  application secrets.
- Refuses databases whose name does not start with `phase14_test_`.
- Refuses connection URLs whose hostname is not loopback (`localhost`, `127.0.0.0/8`, or `::1`). The check is performed on the client URL because Docker port-forwarding can make `inet_server_addr()` report a private container address.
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


## Financial concurrency adapter and fixture lifecycle

Three A/B pairs are present:
- `schedules/last_unit_sale-session-{a,b}.sql`
- `schedules/concurrent_debt_payments-session-{a,b}.sql`
- `schedules/sale_vs_purchase_settlement-session-{a,b}.sql`

The test-only adapter is now authored in `install-test-adapter.sql`; it creates `public.phase14_test_run_session(text,text)`, a committed arrival barrier, and post-run ledger assertions. It calls the verified production RPC wrappers only; it does not reproduce financial logic. The helper is not a production migration and must never be installed outside a disposable local `phase14_test_*` database.

### Disposable fixture preparation

1. Create a fresh local PostgreSQL/Supabase test database named `phase14_test_*` and apply the repository migrations to it.
2. Ensure two separate local Auth test identities already exist. Their UUIDs are passed as psql variables; the seeder refuses identical or missing users.
3. Install the harness: `psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/phase14/install-test-adapter.sql`.
4. Seed three independent stores and the product/customer/supplier/debt/cash fixtures:
   `psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -v PHASE14_USER_A_ID="$PHASE14_USER_A_ID" -v PHASE14_USER_B_ID="$PHASE14_USER_B_ID" -f scripts/phase14/prepare-fixtures.sql`.
5. Run each scenario with `bash scripts/phase14/run-financial-two-session.sh <scenario>`. The launcher runs the two independent sessions and then invokes `assert-financial-scenario.sql` to reconcile results.

The fixture seeder uses only generated PHASE14-labelled stores and records. It does not delete existing data. Use a fresh disposable database for each complete fixture lifecycle. The test adapter uses two committed arrival rows (one per distinct backend PID) before either session invokes a financial RPC; the barrier has a 30-second bound.

### What the assertions reconcile

- Last-unit sale: one commit and one rejection, zero remaining stock, one sale/stock movement/cash movement/operation receipt, and sale + line identity mappings.
- Concurrent debt payments: one commit and one rejection, remaining debt 30 from an opening 100, one payment/allocation/cash movement/operation receipt, and payment + allocation mappings.
- Sale versus purchase: sale and purchase start concurrently against the same product; after purchase returns its mapped supplier debt, session B performs the supplier payment sequentially. The post-run assertion checks final stock 6, one sale, one purchase, one supplier payment, zero remaining supplier debt, three operation receipts, seven identity mappings, two stock movements, three cash movements, audit entries, and cash balance 950.

`inspect-financial-rpc-contracts.sql` remains a read-only catalog inspector and has not been run. All adapter/fixture scripts are authored but unexecuted; no concurrency claim is made until the isolated runs pass.


## Automated GitHub Actions execution path

The repository now includes
`.github/workflows/phase14-15-isolated-verification.yml` as a
separate workflow. It starts a clean local Supabase stack, applies all tracked
migrations, creates seven synthetic Auth users through the local Auth admin
endpoint, and clones the migrated local database into a new database named
phase14_test_ci. The test runners connect only to that cloned loopback database.

The workflow then installs this test-only adapter, seeds PHASE14-labelled
fixtures, runs the three financial A/B schedules, prepares a one-use synthetic
activation code and runs its two-session redemption race. It also runs the
Phase 15 read-only catalog inventories and the runtime identity matrix.

The test database is a disposable clone of the freshly migrated local Supabase
database with the internal Realtime and Vault schemas excluded (neither is used
by these scenarios). It is not a production branch, shared development database, or
merchant-data copy. The workflow uses no repository secrets or production
Supabase credentials. The test adapter remains outside supabase/migrations.

Results are uploaded as a 30-day GitHub Actions artifact. Any failed command
fails the job and preserves the log artifact. A green workflow run is evidence
only for the scenarios actually executed by this workflow; it does not certify
employee cloud sync, variant update/archive CAS, multi-device relink, or the
complete merchant/device acceptance gate.

