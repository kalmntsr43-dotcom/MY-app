# YER-Only UI and Data Removal Inventory

- Status: Implementation pass 1 completed on the isolated greenfield branch; broader domain/UI integration review remains open.
- Governing decision: `docs/PHASE-2-YER-ONLY-REBUILD-DECISION.md`.
- Product rule: all commercial amounts are integer Yemeni rials (YER), displayed as ر.ي.

## Completed in implementation pass 1

1. Removed the legacy SAR currency archive/quarantine implementation and its tests.
2. Replaced the legacy app data key with `daftar_al_mahall_yer_v2_data`, intentionally isolating the new development data contract from prior local demo/test data.
3. Reduced the active legacy app persistence model to YER-only fields: products, customers, supplier bills, expenses, invoices, wallets, and YER debt collections.
4. Removed currency selection/conversion from the active point-of-sale flow.
5. Removed SAR balances, selectors, and currency-dependent handling from the active customer-debt flow.
6. Removed SAR fields and currency discriminators from the new domain type model.
7. Updated backup export/import to require the explicit YER-only schema version 2.
8. Removed SAR references from the reviewed active screens and new domain feature screens (POS, debt, cash, purchases, reports, products).
9. Updated the greenfield rebuild and domain audit documents to reflect that customer-data migration is not required.

## Still required before calling YER-only complete

1. Scan all remaining application screens, dialogs, print views, reports, sample data, and backup paths for old currency concepts.
2. Add dedicated tests for backup schema v2, invalid/unsupported currency metadata, and a complete export/import round trip.
3. Verify all UI inputs reject negative, fractional, unsafe, and overflowing monetary values before state changes.
4. Review every weight-product sale, purchase, return, stock count, damage, and cost calculation against the gram-stock / per-kilogram-cost contract.
5. Confirm all amounts use one shared YER formatter and never apply an exchange rate.
6. Review current localStorage persistence and demo-data behavior; the legacy screen remains the active screen.
7. Decide and implement the migration from the active legacy screen/localStorage to the typed domain services before creating the final database schema.

## Architecture finding

- `src/App.tsx` still loads `DaftarAlMahallMobile` as the active application.
- The newer `src/features/*` screens and `src/domain/operations.ts` use the Dexie domain model, but the current active legacy screen still persists its main business data in localStorage.
- Therefore the new database must not be generated merely by copying the Dexie model or the legacy UI model. First settle the canonical domain contract and connect the active user workflows to domain services/repositories.
- Supabase currently serves the device access gate through `app_access`; it is not yet the authoritative store for active sales, purchases, inventory, debts, cash, or reports.

## Acceptance checks

- No user-facing Saudi currency labels, selectors, conversion rate, or internal currency transfer remain.
- Every monetary path (POS, credit sales, debt settlement, expenses, supplier accounts, returns, cash, reports, and receipts) uses integer YER.
- No active data type or persistence contract stores SAR balance/rate/transfer properties.
- Tests cover integer-only money, no cross-currency operations, backup schema validation, and all financial calculations.
- Production build and full test suite pass.

## Sequencing

1. Finish the YER-only scan and acceptance tests.
2. Complete entity relationships, quantity/cost bases, and accounting invariants.
3. Connect active workflows to typed domain services/repositories and remove duplicate localStorage business logic.
4. Design and review PostgreSQL schema, RLS, and atomic server commands.
5. Create a clean Supabase schema only after the domain contract is approved.
