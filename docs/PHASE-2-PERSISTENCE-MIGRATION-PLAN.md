# Phase 2 — Persistence and migration assessment

## Verified current architecture

1. The active application is loaded from `src/App.tsx` into `src/DaftarAlMahallMobile.tsx`.
2. The active legacy UI persists shop data under localStorage key `daftar_al_mahall_stage1_v5_data` and session data under `daftar_al_mahall_stage1_v5_session`.
3. The current backup export is a JSON bundle with app marker `daftar-al-mahall` and schema version `1`.
4. A separate Dexie database named `daftar-al-mahall` is defined in `src/data/db.ts`. It has stores for products, customers, suppliers, sales, purchases, debts, cash accounts and movements, returns, damages, audit records, stock movements/counts, suspended carts and day closes.
5. The Dexie repository and domain operations are not yet the persistence path used by the active legacy screen.
6. Supabase is currently called by the access gate through the `app_access` table. This repository inspection does not establish that shop transactions are stored in Supabase or that its RLS policies are secure.
7. The active app's root access gate performs a Supabase request before rendering the shop UI. Therefore offline launch behavior is currently dependent on successful access-check connectivity.

## Migration rule

Do not switch the active app to Dexie or Supabase in one step. Do not delete, overwrite, or rename the existing localStorage keys as part of an initial migration.

## Safe migration sequence

### A. Inventory and snapshot
- Capture a real backup from a test shop and retain the original JSON unchanged.
- Record counts for products, customers, supplier bills, expenses, invoices, wallets and transfer records.
- Calculate reconciliation totals for stock quantity, customer balances, supplier balances, invoice totals, paid amounts, outstanding debts and expenses.
- Test malformed, empty, older and partially populated backups.

### B. Mapping and validation
- Define explicit mappings from legacy ProductItem, CustomerDebt, SupplierBillRecord, ExpenseEntry, InvoiceRecord and wallet/transfer fields to the normalized domain records.
- Resolve currency conversion and cost-basis rules before importing historical records.
- Do not fabricate supplier IDs, cash movements, product-level purchase lines or historical dates when the legacy record does not contain them.
- Preserve legacy record IDs as external references and record source schema/version.

### C. Idempotent import
- Build a pure migration function first and unit-test it against fixtures.
- Use a migration ledger and deterministic IDs so repeating the import cannot duplicate transactions.
- Validate every mapped record before writing.
- Import into a separate test database first, then compare counts and reconciliation totals against the source backup.

### D. Controlled activation
- Keep the legacy store intact and read-only as a rollback source.
- Enable the new repository for one test account/device only after the reconciliation report passes.
- Avoid dual-writing both stores unless a tested conflict-resolution protocol exists; dual-write without one can create two different accounting histories.
- Provide an explicit rollback path before expanding to additional shops.

### E. Offline and access gate
- Treat app-access authorization separately from local transaction availability.
- Design a secure, time-bounded offline authorization policy before changing the current network-first access gate.
- Do not trust a client-editable localStorage flag as proof of approval or subscription.
- Test cold launch, airplane mode, reconnect, expired approval and blocked-device behavior.

## Exit criteria before enabling the migration

- Backup export and restore verified on a real device.
- Migration tested repeatedly without duplicate records.
- Every financial total reconciles exactly, or differences are explained and explicitly approved.
- No source records are deleted during migration.
- Offline behavior and access-control behavior are tested separately.
- Database schema, indexes, authorization and RLS policies have been reviewed using a safe, non-secret inspection path.

## Current decision

Phase 2 is assessment/planning only. No live database has been migrated, no localStorage data has been altered, and no production access policy has been changed.
