# Phase 2 — Active workflow inventory (inspection pass 1)

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Status: PARTIAL INVENTORY — further workflow-by-workflow inspection and tests required.
- Database work remains explicitly deferred to Phase 9 by owner decision.

## 1. Actual application entry path

- `src/App.tsx` performs a device access check through `getAppAccess()`.
- If allowed, it lazy-loads `src/DaftarAlMahallMobile.tsx`.
- Therefore `DaftarAlMahallMobile.tsx` is the active shop interface to review first. The existence of newer domain/features code does not mean those screens are active.

## 2. Active navigation areas confirmed from source

The active screen defines these tabs:
- `pos`: sales / point of sale.
- `debts`: customer debt handling.
- `stock`: products and stock.
- `expenses`: expenses and withdrawals.
- `invoices`: invoice history.
- `reports`: reports.
- `settings`: shop/session/settings.

The active model also includes customers, supplier bills, wallets/payment channels, cashier permissions, barcode fields, carton pricing and weight pricing.

## 3. Active persistence and sample-data behavior

The active screen defines:
- Session key: `daftar_al_mahall_stage1_v5_session`.
- Commercial data key: `daftar_al_mahall_yer_v2_data`.
- Commercial state is loaded from `localStorage`.
- When no stored data exists, `loadInitialAppData()` returns `createDefaultData()`, which includes sample products, sample customers, a supplier bill and a sample invoice.
- Invalid/unreadable JSON also falls back to these defaults.

This is a material onboarding/product risk: a first-time shop owner can see sample/demo records unless the interface clearly labels and separates demo data. Before launch, decide whether first-run should show an empty shop setup, an explicitly labelled demo mode, or a guided sample that can be safely discarded. Do not silently mix fixtures with real shop records.

## 4. Domain layer currently present but separate

The repository contains:
- Dexie stores for shops, products, customers, suppliers, sales, purchases, debts, payments, payment allocations, cash accounts/movements, expenses, operations, returns, damages, audits, suspended carts, stock movements, stock counts and day closes.
- Domain operations for cash opening, sales, purchases, payments, expenses, returns, cancellations, damage and stock counts.
- Domain operations use Dexie transactions, not server-side transactions.
- A repository interface and Dexie implementation exist, but inspection of the active entry path confirms the legacy screen is still the active interface and the main commercial state remains localStorage-backed.

## 5. Confirmed mismatches / risks requiring resolution

### A. Two business-state models
The active UI's `PersistedStoreData` model and the newer domain/Dexie model represent the same business areas separately. This creates a risk that screen calculations and domain calculations diverge. Phase 2 must designate one canonical application/domain contract before integrating workflows.

### B. Weight quantity representation
The active UI represents weight stock through `weightEnabled` and kilogram-like `stockUnits`, with explicit kg/half-kg/quarter-kg prices. The domain model uses integer grams as canonical stock quantity. The conversion and cost-basis bridge must be specified and regression-tested before connecting the active screens.

### C. Access gate is not shop authentication
`accessGuard.ts` uses a browser-generated device identifier and the `app_access` table. It calculates elapsed trial days in the browser. This gate does not establish authenticated user identity, shop membership, or cashier/owner authorization. Keep device/trial access separate from business authorization.

### D. Client-side session permissions
The active session model includes owner/cashier role, PIN values and cashier permissions. These are UI/session concepts in the browser and must not be treated as secure authorization for sensitive operations. A trusted authorization model is a later security/database deliverable.

### E. Backup and first-run behavior
The active UI has export/import controls (confirmed by imports and UI inventory), while the domain model has a different shape. The two formats must not be treated as interchangeable. Define a versioned backup contract and test complete round trips before replacing the active persistence path.

## 6. Workflow inventory and next inspection

| Workflow | Active UI evidence | Domain operation evidence | Phase 2 status |
|---|---|---|---|
| Product setup / stock | Stock tab, product model, barcode and unit fields | Product records and stock movements | Needs end-to-end mapping |
| Cash sale | POS tab, invoice/cart models, cash/credit settlement | `createSale` | Needs calculation and state-path comparison |
| Credit sale / debt | Customer and debt models | Sale debt and payment allocation operations | Needs full balance reconciliation |
| Purchase / supplier | Supplier bill model and supplier fields | `createPurchase`, supplier payments and returns | Needs active-screen mapping |
| Sale return / cancellation | Invoice and financial-record void helpers present | `createSaleReturn`, `cancelSale` | UI integration not yet verified |
| Purchase return / cancellation | Supplier bill records support void metadata | `createPurchaseReturn`, `cancelPurchase` | UI integration not yet verified |
| Expenses / withdrawals | Expenses tab and expense model | `createExpense` | Needs cash impact and reporting comparison |
| Stock count / damage | Stock area exists | `recordStockCount`, `recordDamage` | UI integration not yet verified |
| Cash / day close | Wallets and reports/settings | Cash account, movements and day-close operations | Needs workflow definition |
| Reports | Reports tab and invoice profit fields | `getStoreProfitSnapshot` | Needs revenue/profit/cash distinction tests |
| Barcode scan | Barcode fields and camera/scanner-related UI imports | No complete hardware workflow established by this inspection | Needs device acceptance plan |
| Backup / restore | Export/import UI indicated | Separate domain schema | Needs versioned round-trip acceptance |

## 7. Immediate Phase 2 work sequence

1. Trace the POS add-to-cart, quantity editing, discount, settlement, invoice-save and stock-decrement handlers in the active screen.
2. Trace the stock/product create-edit and purchase flows.
3. Trace debt settlement and supplier payment flows.
4. Trace expense, returns, cancellation, stock count and day close.
5. Compare each active handler with domain operations and record discrepancies with exact source locations.
6. Add tests for pure business rules before changing UI wiring.
7. Only then implement a service boundary and connect one workflow at a time.

## 8. Safety boundary

This document records repository inspection only. It does not change application behavior, local user data, Supabase, hosted database policies, deployment or production. No database schema or SQL was created.
