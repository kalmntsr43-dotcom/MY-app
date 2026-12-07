# Phase 2 — Active UI to canonical domain mapping

- Status: Audit draft; no application behavior changed.
- Source reviewed: `src/DaftarAlMahallMobile.tsx`, `src/domain/types.ts`, `src/domain/operations.ts`, Dexie schema and repository.
- Target: Replace the legacy UI's local state/localStorage persistence with typed services backed by the canonical server repository, then use Dexie for cache/outbox.

## 1. Active UI persistence facts

The active UI is a 6,861-line component. Its commercial data is held in React state and serialized to localStorage:

- `daftar_al_mahall_stage1_v5_data`
- `daftar_al_mahall_stage1_v5_session`

The persisted commercial payload currently contains:
- products
- customers
- supplierBills
- expenses
- invoices
- wallets
- debtCollectionsYer
- debtCollectionsSar
- internalTransfers
- sarToYerRate

The active UI directly updates React arrays for product stock, customer balances, invoices and expenses. This is not a transactional persistence boundary. A sale currently updates several state collections independently; a browser interruption or storage failure can leave records inconsistent.

When no saved payload exists, `loadInitialAppData()` returns the built-in initial/demo records. The migration and onboarding process must distinguish demonstration fixtures from real user-entered records and must never upload seeded demo records as a shop's real opening balances.

## 2. Current UI/domain mapping

| Active UI concept | Current UI shape | Existing domain target | Required migration work |
|---|---|---|---|
| Shop/session | store name, governorate, district, activity, close time, local role/PIN | `Store`, future `profiles` / `store_memberships` | Separate shop profile from authentication, permissions and device/trial state; never treat local PIN as server authorization |
| Product | `ProductItem` | `Product` | Map two barcodes, activity/extra fields, piece/carton conversion, weighted stock value and retail/wholesale prices; define canonical quantity precision |
| Cart | `CartLine` | `SuspendedCart` / sale command input | Cart remains a draft until server confirms sale; persist suspended carts separately if desired |
| Customer | `CustomerDebt` | `Customer`, `Debt`, payment ledger | Replace mutable dual-currency balances with YER debt entries and allocations; preserve movement history |
| Supplier bill | `SupplierBillRecord` | `Supplier`, `Purchase`, `Debt`, `CashMovement` | Current supplier bill does not contain purchase line items or product stock receipt; distinguish supplier opening balance from actual purchase |
| Invoice | `InvoiceRecord` | `Sale`, `SaleLine` | Preserve immutable invoice snapshot, item quantities/prices/costs, cash/credit split, customer linkage and date/time |
| Expense | `ExpenseEntry` | `Expense`, `CashMovement` | Map payment channel to cash account; represent void as a linked reversal, not deletion |
| Wallets | string labels | `CashAccount` | Decide whether wallet labels are separate cash accounts or payment methods; cash/bank/e-wallet balances must reconcile |
| Debt collections | currency totals | `Payment`, `PaymentAllocation`, `CashMovement` | Replace aggregate counters with individually traceable payments and allocations |
| Internal transfers | source/target currencies and rate | Not present in YER-only target | Remove from commercial accounting when YER-only scope is confirmed; do not silently discard historic records during any import |
| Daily reports | totals calculated from UI arrays | server-backed report queries/projections | Rebuild from posted sale, purchase, debt, expense, cash and stock ledgers; distinguish profit from cash flow |

## 3. High-risk semantic mismatches

### Currency

The active UI defines `CurrencyCode = "YER" | "SAR"`, stores SAR debt/expense/supplier/invoice values, performs exchange-rate conversions and includes internal transfers. The approved product decision is YER only (`ر.ي`); SAR is not supported in the target application.

The YER-only decision is final for all new product behavior. Before implementing the migration:
- remove SAR transaction entry points, conversion controls, exchange-rate settings and SAR report totals from the target application;
- preserve any legacy SAR values in a separately labeled archive/export for audit; do not import them into YER balances;
- never convert old SAR values using an assumed or current exchange rate;
- do not mix historic SAR amounts into YER reports;
- verify that no real shop data exists before removing old SAR-only UI flows.

### Product quantity

The UI supports piece, carton, kg, half-kg and quarter-kg sale modes. The legacy product model stores `stockUnits` and `unitsPerCarton`; the normalized domain model uses a quantity and unit plus a conversion factor. A precise base-unit conversion contract is required before mapping weight-based inventory.

### Supplier purchasing

The legacy `supplierBills` model stores supplier name, total taken, amount paid and debt, but no purchased products/quantities/cost per line. It cannot safely become a stock-in purchase without additional information. Keep supplier payable opening entries separate from inventory purchases.

### Sale posting

The legacy sale handler updates stock, customer balances and invoices through separate React state setters. The target must send one `post_sale` command and accept the server-confirmed result only after the atomic transaction succeeds.

### Permissions and identity

Legacy `ownerPin`, `cashierPin`, `role` and local session state are browser-managed. They may help control local UI flow but cannot establish authenticated identity, shop membership or server-side role authorization.

## 4. Migration rules

1. Export and snapshot the source localStorage payload before any transformation.
2. Classify each record as demo fixture, user-entered, or unknown. Unknown records require review; do not silently import them.
3. Generate stable IDs for imported records and retain original IDs in migration metadata.
4. Import opening stock, opening cash, opening customer debt and opening supplier balances as explicit opening events with source metadata.
5. Import actual invoices only when their line-level data and totals pass reconciliation.
6. Supplier summary bills without product lines must not create stock movements.
7. Import expenses as individual records and create matching cash movements only when their payment channel and cash effect are known.
8. Preserve voided records and reasons as reversal/audit history.
9. Reconcile record counts and totals before and after import.
10. Keep the old source snapshot and rollback build until acceptance tests pass.

## 5. Next implementation order

1. Implement and test the YER-only domain boundary, including rejection of SAR in legacy import paths, and define quantity precision separately from money precision.
2. Complete domain types for payment allocations, opening events, cash accounts, stock adjustments and reversal links.
3. Implement server migration SQL and atomic commands in an isolated Supabase project.
4. Implement a typed server repository/service adapter.
5. Connect POS sale workflow first; retain UI drafts locally but post final sale through one atomic command.
6. Connect purchases/stock, then customer/supplier payments and debts, expenses/cash, returns, reports and day close.
7. Add Dexie cache/outbox and offline conflict handling.
8. Run migration rehearsal, accounting reconciliation, tenant-isolation tests, backup/restore and end-to-end acceptance.

## 6. Approved currency decision

The product is YER-only. This is not a configurable currency preference. New sales, purchases, debts, payments, expenses, cash movements, reports, invoices and exports must use Yemeni rials only. Old SAR fields are legacy data requiring a separate archive/export decision; they must never be auto-converted or silently discarded. The UI cleanup must be performed as a controlled migration after inventorying all SAR references and their effects on totals.

## 7. Explicit non-changes

This audit has not changed the active UI, localStorage data, Supabase schema/policies, production deployment or PR merge state. It is a mapping document only.
