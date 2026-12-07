# Phase 2 — Persistence and migration plan (greenfield decision)

## Corrected project assumption

The owner has explicitly confirmed that the application is still under construction and has no subscribers or customer-owned production records. Therefore, this is a greenfield rebuild, not a migration of an established customer base.

We may replace the active persistence architecture decisively when evidence supports doing so. We do not need to preserve the legacy localStorage model as a permanent compatibility requirement. However, retain a source-code rollback point and test fixtures until the replacement passes acceptance. Do not delete the legacy implementation or change production deployment until the new path is verified.

## Verified current architecture

1. The active application is loaded from `src/App.tsx` into `src/DaftarAlMahallMobile.tsx`.
2. The active UI currently persists shop data in localStorage under the clean YER-only key `daftar_al_mahall_yer_v2_data`; session state uses `daftar_al_mahall_stage1_v5_session`.
3. A separate Dexie database named `daftar-al-mahall` is defined in `src/data/db.ts`, with normalized stores for business entities and transaction records.
4. The Dexie repository and domain operations are not yet the persistence path used by the active legacy screen.
5. Supabase is currently used by the access gate through `app_access`. Repository inspection does not prove that shop transactions are stored in Supabase or that RLS policies are secure.
6. The root access gate performs a Supabase request before rendering the shop UI; cold launch currently depends on that request succeeding.
7. The application therefore currently has multiple persistence concepts, but no verified single source of truth for shop transactions.

## Target architecture decision

Adopt a **server-authoritative, offline-capable architecture** for the commercial multi-shop SaaS:

- Supabase/Postgres is the canonical source of truth for accounts, shops, users, products, inventory movements, sales, purchases, debts, expenses, cash movements, returns, audit history and day closes.
- All financial/stock-changing operations execute atomically on the server through reviewed Postgres transactions/RPC or an equivalent trusted server layer. Never trust client-calculated balances or client-supplied store ownership.
- RLS is mandatory on every tenant-owned table. Policies must derive tenant membership from authenticated identity and verified membership records, not from a client-provided store ID alone.
- Dexie/IndexedDB is a local cache and offline work queue, not a second independent accounting authority. Queue operations with stable IDs/idempotency keys; reconcile server acknowledgements and conflicts explicitly.
- A shared domain layer defines validation and business rules. Server-side enforcement is authoritative; client validation improves usability but is not a security boundary.
- Authentication, subscription/device access and transaction data authorization are separate concerns. An access-gate approval must never itself grant cross-shop data access.
- Backups include server-side database backup/restore strategy plus user-exportable shop data. A Git branch is not a customer-data backup.

This decision is a target, not a claim that Supabase tables, policies, RPCs or offline synchronization already exist. First inspect the existing Supabase schema and access-control setup through a safe read-only path. Do not request or expose secret keys.

## Why not make Dexie the only database?

Dexie is useful for fast local interaction and offline operation, but a browser-local database alone cannot provide dependable multi-device synchronization, central subscription administration, cross-device recovery or SaaS tenant isolation. It is therefore the local cache/offline layer rather than the canonical SaaS database.

## Implementation sequence

### 1. Establish a clean baseline
- Keep the current development branch and source-control rollback branch.
- Treat previous localStorage demo data as disposable; the active UI now uses a new versioned YER-only data key.
- The owner has confirmed there are no subscribers or customer-owned records, so no customer-data migration or legacy-currency archive is required.
- Create realistic synthetic test fixtures for products, customers, sales, partial payments, purchases, returns, expenses and cash movements.

### 2. Inspect and design the canonical database
- Inspect current Supabase tables, constraints, indexes, triggers, functions and RLS policies.
- Produce an entity relationship model and a table-by-table tenant ownership matrix.
- Define integer YER amounts, quantity precision, cost basis, stock movement rules, debt settlement, cash reconciliation and reversal semantics.
- Define server-side transaction boundaries and idempotency rules.
- Do not expose or store service-role credentials in the browser.

### 3. Build and test server transaction operations
- Implement migrations for the approved schema in a dedicated development Supabase project or isolated schema.
- Add atomic operations for sale, purchase, payment, expense, return, damage, stock count, stock adjustment and day close.
- Add authorization tests proving users cannot read or mutate another shop's records.
- Add duplicate-request, concurrent-sale, insufficient-stock, partial-payment, refund and rollback tests.
- Test exact accounting invariants, not just successful HTTP responses.

### 4. Connect the active UI through one repository contract
- Replace direct localStorage transaction mutations with a typed repository/service boundary.
- Connect one workflow at a time, beginning with sale/POS, then purchases/stock, then debts/payments, expenses/cash, returns and reports.
- Do not dual-write two authoritative stores. During development, use isolated fixtures and explicit adapters.
- Keep the user interface functional while services are replaced; do not disable core functions without a tested replacement.

### 5. Add offline cache and synchronization
- Use Dexie as a local cache and durable pending-operation queue.
- Persist stable operation IDs, client timestamps, server acknowledgements and conflict states.
- Define which actions are allowed offline and how stock availability is represented when stale.
- Reconcile on reconnect; never silently overwrite a server-confirmed financial transaction.
- Test browser restart, device restart, airplane mode, reconnect, duplicate retries and interrupted synchronization.

### 6. Acceptance and controlled cutover
- Run full tests and production build in CI.
- Run end-to-end workflows against an isolated test database.
- Reconcile opening balances, stock, cash, debt, profit and reports from synthetic scenarios.
- Verify backup and restore, account isolation, offline behavior and recovery.
- Only after acceptance, switch the production app to the new path. Since there are no subscribing shops yet, a clean cutover may be preferable to maintaining permanent legacy compatibility.
- Keep the previous release and database snapshot available for rollback until post-release verification completes.

## Exit criteria

- One clearly documented canonical source of truth for every entity.
- All stock and money mutations are atomic, validated and idempotent.
- Tenant isolation is proven by automated RLS/authorization tests.
- Sales, purchases, debts, expenses, returns and cash reconcile exactly in end-to-end tests.
- Offline queue and reconnect behavior are tested, including duplicate and interrupted requests.
- Backup and restore have been exercised, not merely documented.
- No critical test, type check, lint or production build failures.
- Production deployment remains a separate approval step.

## Current status

- The active legacy screen has been changed to YER-only: SAR balances, currency selectors, exchange rates, internal currency transfers and currency-dependent report totals were removed.
- The active local data contract now uses a new versioned YER-only storage key; previous local demo data is not loaded by the new key.
- Backup export/import now uses explicit YER-only schema version 2. Old backup formats are intentionally unsupported; no customer-data migration is needed.
- The unused legacy SAR archive module and its tests were deleted.
- The active screen still persists to localStorage. Dexie is not yet the active repository, and shop transactions are not yet proven to be server-backed in Supabase. The Dexie domain layer now includes an idempotent stock-count reconciliation operation; its UI adapter and server-side equivalent remain pending.
- No production database has been reset or migrated. No production deployment or access-policy change has been made.
