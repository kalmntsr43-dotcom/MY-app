# Architecture audit — verified repository findings

- Date: 2026-12-07
- Branch: development/phase-1-data-integrity
- Status: repository-only audit; no live Supabase project access was available.

## Executive result

The application is not yet a verified multi-tenant SaaS accounting system. The active shop interface still stores its principal shop state in browser localStorage. The separate Dexie/domain transaction layer is local-only and is not wired into the active UI. Supabase is used by the entry/access gate, but this repository does not contain a `supabase/` migrations directory or schema/policy definitions from which the live database can be audited.

## Confirmed findings

1. `src/App.tsx` calls `getAppAccess()` before rendering the shop interface. An access-check network failure blocks the UI and offers retry.
2. `src/accessGuard.ts` creates a device identifier in browser localStorage and queries `app_access` using that identifier. Trial elapsed time is calculated in the browser. This is a device-registration gate, not a substitute for authenticated user identity, shop membership, or tenant authorization.
3. `src/supabaseClient.ts` reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`. Any VITE-prefixed value shipped to the browser is public to users. The configured key must therefore be a publishable/anon key protected by strict database policies; a service-role or privileged secret must never be supplied here.
4. `src/data/db.ts` defines a Dexie database with stores for products, customers, sales, purchases, debts, cash, expenses, returns, stock movements and day closes.
5. `src/domain/operations.ts` executes domain operations using Dexie transactions. This gives browser-local atomicity only; it does not provide server-side concurrency control, central multi-device consistency, or tenant security.
6. `src/data/repositories.ts` defines a repository interface and `src/data/dexieRepository.ts` implements it using Dexie. No Supabase-backed implementation was found in the inspected paths.
7. The root repository listing contains no `supabase/` directory. Attempts to read `supabase/config.toml` and a migration file returned not found. This does not prove that the hosted project has no tables; it means the schema and policies are not version-controlled here and cannot be verified from this repository snapshot.

## Required decisions before implementation

- Obtain a read-only view/export of the hosted database schema, constraints, indexes, triggers, functions and RLS policies, without sharing credentials or secret keys.
- Bring the approved schema and policy migrations under version control.
- Define authenticated users and explicit store memberships. Never treat a browser-generated device ID or client-supplied store ID as proof of authorization.
- Define a server-authoritative transaction API for sales, purchases, receipts, returns, payments, expenses, stock adjustments and day close.
- Enforce tenant isolation in database policies and trusted server operations; add automated cross-tenant denial tests.
- Add idempotency and concurrency protection for duplicate taps, retry storms and two cashiers selling the same stock concurrently.
- Keep Dexie as cache/outbox only after defining offline action rules and conflict resolution.

## Implementation order

1. Audit and version the actual Supabase schema and RLS.
2. Design normalized tenant-aware tables and server transaction functions.
3. Test the database in an isolated development project.
4. Add a Supabase-backed repository behind a typed interface.
5. Integrate the active UI one workflow at a time, beginning with POS sales.
6. Add Dexie cache/outbox and reconnect reconciliation.
7. Run end-to-end accounting, tenant-isolation, concurrency, backup/restore and offline acceptance tests.

## Explicit non-claims

- No live Supabase schema or RLS policy has been inspected.
- No production database has been changed, reset or migrated.
- No production deployment has been made.
- CI success proves the checked-in tests and build pass; it does not prove hosted database security, real-device backup/restore, or full business correctness.
