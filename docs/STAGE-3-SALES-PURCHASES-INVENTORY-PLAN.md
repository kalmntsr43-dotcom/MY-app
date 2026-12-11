# Stage 3 — Sales, purchases and inventory

- Date: 2026-12-11
- Branch: `master`
- Status: IN PROGRESS — implementation starts only after Stage 2 engineering acceptance passed.
- Scope: the operational cycle from POS/cart checkout through supplier goods receipt and stock control. Stage 4 remains responsible for the broader accounting, cash, profit and financial reporting expansion.
- Release boundary: no Vercel deployment or public release in this stage.

## Stage 2 handoff

Stage 2 engineering acceptance passed on GitHub Actions run `48798473648`:
- 61 test files and 566 application tests passed.
- Lint and production build passed.
- All Supabase migrations applied from an empty database.
- SECURITY DEFINER privilege checks, database behavior and tenant-isolation tests passed.
- Phase 10 cloud-link retry and Phase 14 product-variant/snapshot concurrency suites passed.
- The product/variant archive lifecycle is covered, including rejection of archiving stock-bearing variants and preservation of archived records.
- Physical Android/iPhone camera and responsive checks are not claimed; they remain owner device acceptance at the final release gate because public deployment is deferred.

## Existing implementation to preserve

The current repository already contains:
- `createSale` and `createPurchase` transactional domain operations in `src/domain/operations.ts`.
- Quick POS in `src/features/sale/QuickSaleScreen.tsx`.
- Purchase and supplier goods receipt in `src/features/purchases/PurchasesScreen.tsx`.
- Inventory, stock movements, stock count and damage in `src/features/inventory/InventoryScreen.tsx` and `src/domain/inventory.ts`.
- Canonical stock quantities in pieces or integer grams, with carton/kg/half-kg/quarter-kg conversion snapshots.
- Variant-aware stock and historical line snapshots.
- Local operation intents for retry/recovery and a sync outbox.
- Sale/purchase returns, cancellations, debt and cash side-effects in the domain layer.

Do not rewrite these paths blindly. Inspect, test, then close specific gaps.

## Work packages

### 3.1 POS sale lifecycle
- Verify product, carton, weight and variant selection from search, manual entry, camera and USB/Bluetooth scanner.
- Ensure quick sale and cart checkout use the same `createSale` command.
- Verify line quantity/unit normalization, discounts, safe integer totals and YER rounding.
- Verify cash/credit split, customer requirement for credit, credit limits and negative-stock policy.
- Verify duplicate taps, stable operation intents, same-request retries and changed-payload conflict behavior.
- Verify receipt line snapshots retain product/variant, entered quantity/unit, discount allocation and cost.

### 3.2 Purchase and supplier receipt lifecycle
- Verify product, carton, weight and variant barcode paths.
- Verify supplier association, cash/credit split, supplier payable, purchase line totals and stock-value updates.
- Verify cost basis and weighted average after repeated purchases at different costs.
- Verify invalid supplier/product/variant references and unsafe totals roll back every write.
- Verify duplicate taps and retry recovery do not create duplicate invoices, stock movements or debts.

### 3.3 Inventory control
- Verify opening stock, purchases, sales, sale returns, purchase returns, damage and stock counts reconcile to closing stock.
- Verify variant balances reconcile to parent aggregate quantity and stock value.
- Verify weight stock remains integer grams and carton conversion snapshots remain stable after product settings change.
- Verify stock movement history and audit references for every adjustment.
- Verify low-stock calculations for simple products and each active variant.
- Verify negative-stock policy is applied consistently to sales and adjustments.

### 3.4 Returns and cancellation integration
- Verify partial and full sale returns against original invoice line quantities, cash refunds and customer debt.
- Verify purchase returns against original purchase line quantities, supplier payable and cash outflow.
- Verify cancellation guards when returns or debt settlements already exist.
- Verify repeated returns/cancellations cannot over-allocate quantity, value or cost.
- Verify all reversal effects are atomic and idempotent.

### 3.5 Active screen and recovery acceptance
- Confirm the active `ShopWorkspace` routes use the intended POS, purchase and inventory screens.
- Confirm UI commands call domain operations through operation-intent recovery rather than directly mutating stock.
- Confirm failed/ambiguous submissions preserve a recoverable draft and do not display false success.
- Confirm successful submissions reload affected products, variants, suppliers/customers and movement history.
- Confirm empty/loading/error states and mobile layouts by automated checks where possible; reserve physical device checks for the owner at the final release gate.

## Acceptance gates

A package is not complete until all relevant conditions pass:
1. Domain tests for the business rules and all rollback paths.
2. Screen-level tests for the user interaction and mapping to the domain command.
3. Full application test suite, lint and production build.
4. Supabase clean-database migration and integration suite, including tenant isolation and concurrency tests whenever database contracts change.
5. Reconciliation assertions proving that opening stock + receipts + sale returns - sales - purchase returns - damage +/- counts = closing stock, with the same reconciliation for each active variant.
6. Checkpoint documentation with exact CI run IDs and explicitly stated untested device/release checks.

## Execution order

1. Audit active routes and map each screen action to its domain command and operation-intent behavior.
2. Close POS sale lifecycle gaps and add end-to-end acceptance tests.
3. Close purchase/supplier receipt lifecycle gaps and add end-to-end acceptance tests.
4. Close inventory movement, count, damage and variant reconciliation gaps.
5. Close sale/purchase return and cancellation integration gaps.
6. Run the complete acceptance gates and document the stage exit.
7. Do not begin public deployment; Vercel remains deferred to Stage 10.

## Safety rules

- Work directly on `master` and the approved Supabase project `yazhaltlreodwbyeclus`.
- Do not create a new development branch.
- Never seed or mutate real shop records to manufacture test cases. Use isolated CI databases and rolled-back transactions for live verification.
- Do not change stock quantities through product profile editing.
- Do not claim mobile camera/device acceptance without physical device testing.
- Do not deploy to Vercel in Stage 3.
