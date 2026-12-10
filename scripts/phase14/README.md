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
