# YER-Only UI and Data Removal Inventory

- Status: Replacement decision accepted for a pre-launch application; no customer-data migration is required.
- Governing decision: `docs/PHASE-2-YER-ONLY-REBUILD-DECISION.md`.
- Product rule: all commercial amounts are integer Yemeni rials (YER), displayed as ر.ي.

## Remove from the active application

1. SAR as a currency type and all currency fields used only to distinguish YER/SAR.
2. Customer SAR balances and SAR debt movements.
3. SAR invoice, supplier bill, and expense selectors/records.
4. Sale currency selector and YER/SAR conversion helpers.
5. Debt opening-balance and debt-action currency selectors.
6. Expense and supplier currency selectors and currency filters.
7. Exchange-rate settings, internal currency transfer state, forms, and report rows.
8. SAR totals, SAR labels, and exchange-rate conversions in reports and invoice previews.
9. Legacy currency quarantine/archive code, archive localStorage key, and archive import/export behavior.
10. Currency compatibility logic that only exists to preserve the abandoned SAR model.

## New development storage contract

- Use a new versioned local development data key so old demo/test payloads are not loaded into the new contract.
- Start from clearly labeled demo fixtures or an empty store; never mix the two silently.
- Backup export/import supports only the current YER-only schema version.
- Reject unsupported currency metadata; never reinterpret an unknown amount as YER.
- Do not implement migration of old local demo data or SAR records.

## Acceptance checks

- No user-facing Saudi currency labels, selectors, conversion rate, or internal currency transfer remain.
- Every monetary path (POS, credit sales, debt settlement, expenses, supplier accounts, returns, cash, reports, and receipts) uses integer YER.
- No active data type or persistence contract stores SAR balance/rate/transfer properties.
- Tests cover integer-only money, no cross-currency operations, backup schema validation, and all financial calculations.
- Production build and full test suite pass.

## Sequencing

1. Remove legacy currency behavior from the active UI and data model.
2. Align local persistence and backup contracts with the YER-only schema.
3. Complete entity relationships, quantity/cost bases, and accounting invariants.
4. Design and review PostgreSQL schema, RLS, and atomic server commands.
5. Create a clean Supabase schema only after the domain contract is approved.
