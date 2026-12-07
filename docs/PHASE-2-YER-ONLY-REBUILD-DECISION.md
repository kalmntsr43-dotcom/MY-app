# YER-Only Rebuild Decision

- Status: Accepted product and engineering decision.
- Scope: The application is still pre-launch. There are no subscriber-owned production records to migrate.
- Currency: Yemeni rial only (YER), displayed as ر.ي.
- Monetary precision: Integer YER only; no fractional currency values.
- No SAR support: Remove SAR balances, currency selectors, exchange rates, conversion workflows, SAR reporting, and currency-dependent calculations from the active product.
- No legacy currency archive: Do not build or retain a SAR quarantine/archive/import compatibility subsystem for this pre-launch application.
- No old customer-data migration: The new development storage contract may start clean under a new versioned key. Existing local test/demo data may be discarded. Keep source-control backup branches as engineering rollback, not as customer-data protection.
- Backups: Export/import only the current YER-only schema, with explicit schema version validation. Do not silently reinterpret unsupported currency records as YER.
- Database: Design the final PostgreSQL/Supabase schema from the approved YER-only domain model. Money columns use integer/bigint with non-negative / domain validation where appropriate. Currency columns are omitted for YER-only monetary entities unless a future multi-currency product decision is explicitly approved.
- Quantities: Stock quantities must use explicit base units; piece stock uses integer pieces and weight stock uses integer grams. Unit prices/costs must state their basis (per piece, per kilogram, per carton), not infer it from a generic number.
- Accounting: Cash, sales, purchases, supplier balances, customer receivables, expenses, returns, and reports all use the same YER unit. No exchange-rate calculations or internal currency transfers.
- Safety gates before database creation:
  1. Complete domain entity and relationship inventory.
  2. Define authoritative transaction flows and invariants.
  3. Define RLS tenancy/auth model and server-side atomic operations.
  4. Generate schema and migrations from the reviewed contract.
  5. Run clean-database integration tests, including tenant isolation and concurrent/idempotent posting.
- Deployment: Development branch only until the owner explicitly approves release. No production database SQL or master merge is part of this decision.
