# Phase 2 — Progress checkpoint

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Overall status: IN PROGRESS — inspection pass 1 and pass 2 documented.
- Database rebuild: deferred to Phase 9 by explicit owner decision.

## Completed in this checkpoint

1. Reconfirmed the active application entry path: `src/App.tsx` loads `src/DaftarAlMahallMobile.tsx`.
2. Inventoried the active navigation areas: POS, debts, stock, expenses, invoices, reports and settings.
3. Confirmed active commercial state is localStorage-backed and has seeded sample products, customers, supplier bills and invoices.
4. Confirmed a separate Dexie domain model and transaction layer exist but are not the active UI persistence path.
5. Inspected POS cart models, package pricing and fractional weight stock behavior.
6. Identified direct quick-sell stock mutation in the active UI as a separate path from domain transaction operations.
7. Inspected local owner/cashier PIN and role state; documented that browser-local values are not trusted authorization.
8. Inspected backup export/import; documented gaps in nested invoice and cross-record validation.
9. Confirmed device access/trial gate is not authenticated user identity or shop-level authorization.
10. Recorded findings and a prioritized remediation backlog in:
   - `docs/PHASE-2-ACTIVE-WORKFLOW-INVENTORY.md`
   - `docs/PHASE-2-POS-ONBOARDING-BACKUP-FINDINGS.md`

## Current priority order

P0:
- Choose one canonical business-rule path for all POS and inventory changes.
- Route quick-sell through the same tested operation path as checkout.
- Decide clean first-run vs explicitly labelled demo mode.
- Define and test the bridge between active kg-based UI quantities and integer gram domain quantities.

P1:
- Strengthen backup schema validation and round-trip tests.
- Reconcile totals, discounts, payments, debt, cost and profit across all sale modes.
- Trace supplier/customer balance movements and return/cancellation effects.
- Define reliable error/recovery behavior for interrupted writes.

Later:
- Trusted identity, server roles, tenant isolation, multi-device and offline sync.
- All new database schema, SQL and Supabase implementation remain in Phase 9.

## Not done / not claimed

- No source-code behavior has been changed in this checkpoint; only engineering documentation was added.
- No new test suite was run for these documentation-only commits.
- No live Supabase schema or RLS review was performed.
- No database reset, SQL migration, production deployment or merge to master occurred.

## Exit criteria still outstanding

Phase 2 cannot be marked complete until the active POS, purchase, debt/payment, stock, expense, return/cancellation, reporting and backup workflows have been traced, their rules reconciled with the domain layer, and acceptance tests have been added and passed.
