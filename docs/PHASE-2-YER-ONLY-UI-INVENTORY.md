# YER-only UI migration inventory

- Status: Read-only inventory of legacy currency behavior.
- Reviewed file: src/DaftarAlMahallMobile.tsx on development/phase-1-data-integrity.
- Findings: 81 SAR literals, 46 Saudi labels, 44 exchange-rate references, and 77 currency-state references were found by source scan. Counts are search-hit counts, not counts of distinct features.
- No UI code or stored data was changed by this inventory.

## Confirmed areas requiring coordinated removal

1. Legacy types and persisted payload:
   - CurrencyCode includes YER and SAR.
   - Customer, supplier, expense, invoice and debt-movement records carry currency fields.
   - Customer records contain separate balanceYer and balanceSar.
   - Persisted payload contains debtCollectionsSar, internalTransfers and sarToYerRate.
2. Sale and price calculation:
   - Sale currency state and currency selector.
   - Conversion helpers between YER and SAR display values.
   - Discount, total and profit calculations depend on selected sale currency.
3. Customer debts:
   - Separate Saudi balance, opening-debt option, payment currency and Saudi collection counters.
   - Customer balance summaries and cashier visibility.
4. Supplier bills and expenses:
   - Currency selection and Saudi-specific totals in supplier and expense summaries.
5. Reports and cash:
   - Separate Saudi sales, expenses, liabilities, vault and liquidity calculations.
   - Internal transfer logic and exchange-rate settings.
6. UI labels:
   - Header, POS, debt screens, expense screens, supplier screens, reports and settings contain Saudi currency labels.
7. Import/export:
   - Backup validation explicitly accepts debtCollectionsSar and sarToYerRate.
   - Existing backups may contain SAR fields and must be preserved safely during migration.

## Safe removal order

1. Define a legacy backup compatibility reader that preserves SAR-only fields in a quarantined archive section and never adds them to YER totals.
2. Add tests proving new YER records cannot carry a SAR discriminator and legacy SAR records cannot be imported as YER.
3. Refactor calculations to YER-only using the current authoritative YER fields; remove all conversion arithmetic from new calculations.
4. Remove SAR controls and labels from the UI.
5. Update supplier, expense, customer debt, invoice, report and cash flows together.
6. Update backup export/import with explicit legacy archive behavior and round-trip tests.
7. Remove obsolete SAR state and persisted fields only after backup compatibility and migration tests pass.
8. Verify that every visible monetary value displays ر.ي and that all totals reconcile.

## Do not do

- Do not globally replace SAR with YER.
- Do not convert SAR balances using the default or current exchange rate.
- Do not add old SAR amounts to YER debt, cash, revenue, expenses or profit.
- Do not discard legacy fields during backup import/export.
- Do not remove the only copy of historical values before an archive/export path is tested.

## Next code task

Implement the legacy backup quarantine and YER-only domain boundary first, with regression tests. Then refactor the UI in focused commits and run CI after each coherent change.
