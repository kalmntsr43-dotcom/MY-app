# Stage 3 — Sales, purchases and inventory

- Date: 2026-12-11
- Branch: `master`
- Status: IN PROGRESS — local acceptance, cloud invoice parity and live migration verification have advanced; closure remains blocked by remaining cloud/local policy parity and migration-history reconciliation. Physical device testing and deployment are separately deferred.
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


## Initial execution log

### Active workflow audit
- `ShopWorkspace.tsx` routes `/pos` to `QuickSaleScreen`, `/purchases` to `PurchasesScreen`, and `/inventory` to `InventoryScreen`.
- POS checkout calls `createSale` through `executeWithOperationIntent`.
- Purchase submission calls `createPurchase` through `executeWithOperationIntent`.
- Stock count and damage call their domain commands through `executeWithOperationIntent`.
- The active screens therefore use the intended domain commands and local operation-intent recovery; this work preserves those paths rather than adding a second write path.

### Implemented fixes
1. Purchase screen data-load errors are isolated from transaction errors. A failed post-save refresh no longer reports that the purchase itself failed after it was already committed; a retry control is shown for reloading data.
2. Inventory data-load errors are isolated from count/damage action errors. A failed stock action is no longer mislabeled as an IndexedDB load failure.
3. Weight purchases entered in grams now use the exact per-kilogram cost basis and integer half-up calculation. For example, 250 g at 1,200 ر.ي/kg produces an exact line total of 300 ر.ي; the stored fallback cost remains 1,200 ر.ي/kg. The purchase form labels this basis explicitly, and the purchase cost history shows "/ كيلو" for gram-entered lines.
4. Added UI regression tests for purchase/inventory load-state handling and domain tests for exact gram purchase valuation.

### Verification
- GitHub Actions run `48800654833` passed: 63 test files and 575 application tests; lint and production build passed; all Supabase migrations applied from an empty database; SECURITY DEFINER privilege checks, database behavior/tenant isolation and both concurrency suites passed.
- A read-only check of the approved Supabase project confirmed `purchases = 0`, `purchase_lines = 0`, and `gram_purchase_lines = 0`. No historical gram purchase rows exist that could be reinterpreted by the clarified cost basis.
- No Supabase schema migration or production data mutation was needed for these client/domain corrections.


### POS lifecycle work — in progress
5. Suspended-cart restoration now validates store ownership, customer ownership, active products and variants, unit compatibility, safe integer quantities/prices, line totals and discount bounds before deleting the stored cart. Any invalid line preserves the complete suspended cart; no partial restoration is accepted.
6. Pending sale-intent recovery now validates product/variant activity, tenant ownership, unit conversion, quantities, prices, customer ownership and payment/discount reconciliation before restoring a draft. Invalid drafts are not partially restored or submitted.
7. Sale and purchase domain commands reject archived products. Variant-management checks now consider active variants only, matching the POS selection behavior and allowing products whose variants have all been archived to behave as ordinary products.
8. POS cart edits validate positive safe-integer quantities, safe-integer prices, normalized stock quantities and safe aggregate totals before updating UI state.
9. Added acceptance coverage for archived products, archived variants, suspended-cart preservation, pending-sale recovery, safe cart edits and the configured negative-stock policy.
10. Inventory count and damage commands now reject archived parent products and require selection only among active variants. Archived variants no longer force a variant selection when all choices have been archived; the inventory screen also filters archived choices and refuses to restore pending count/damage drafts against archived or cross-store records.
11. Sale-return proportional line amounts and costs now use cumulative floor rounding to match the PostgreSQL return RPC exactly; partial-return regression coverage verifies the cost split across successive returns.
12. Sale returns and sale cancellations now reactivate archived products/variants when they restore stock, and queue catalog reactivation updates after the primary reversal event. A source-operation dependency prevents those updates from syncing before the return/cancellation has been acknowledged. A new database migration permits variant reactivation only from an exact archived base after stock has been restored to a positive quantity.
13. The returns/cancellations screen now isolates data-refresh failures from committed transactions and provides a safe reload action, preventing a saved return or cancellation from being reported as failed when only the follow-up read fails.
14. Purchase-return line amounts now use the same cumulative floor rounding as PostgreSQL while stock-cost removal retains the matching half-up rule. A partial gram-purchase return acceptance test covers both calculations.
15. Added an end-to-end variant stock-ledger reconciliation test covering purchase receipt, sale, sale return, purchase return, damage and stock count; movement quantity/cost totals reconcile exactly to both parent product and variant balances.

### Current verification status
- The POS and archived-product changes through commit `7faaed5d` passed application validation (64 test files, 582 tests) and lint/build; the associated isolated Supabase integration gate was still running at the time of this checkpoint.
- GitHub Actions run `48802590549` passed the POS and negative-stock acceptance additions: 64 test files and 585 application tests passed, with lint/build and all database integration gates green.
- GitHub Actions run `48803081928` passed the inventory archive/recovery additions: 64 test files and 587 application tests passed; lint/build, clean-database migrations, SECURITY DEFINER checks, tenant isolation and concurrency suites all passed.
- GitHub Actions run `48805594097` passed the return/cancellation stock-reactivation and sync-ordering additions: 64 test files and 591 application tests passed; lint/build and all isolated database integration gates passed, including the new variant-reactivation SQL test.
- GitHub Actions run `48807170981` passed the purchase-return rounding and full variant stock-ledger reconciliation additions: 65 test files and 595 application tests passed; lint and production build passed; every Supabase migration applied from an empty database; SECURITY DEFINER privilege checks, database behavior/tenant isolation, concurrent Phase 10 cloud-link retries and Phase 14 product-variant/snapshot races all passed.
- POS, inventory and return/cancellation work remain in progress; these are incremental acceptance gates, not a Stage 3 exit. Remaining acceptance includes broader mixed cash/credit and supplier-debt scenarios, cancellation/return edge cases, cross-screen end-to-end journeys and final owner device acceptance.

### Next implementation focus
- Continue with POS checkout, cart quantity and price mapping, discounts, customer credit, negative-stock policy, scanner selection, duplicate submission and retry/conflict acceptance.

### Latest engineering audit and fixes

- Added mixed-sale/purchase acceptance including closed-day replay, credit-limit rollback and cancellation rejection after partial customer/supplier settlements. Corrected the UUID test fixture that was causing the production TypeScript build to fail. Run `48808920870` passed both jobs.
- Reversal variant updates now carry schemaVersion 1. Inventory count/damage dependency checks wait for the same-store variant mapping. Run `48809162600` passed all 600 application tests and the isolated DB gate.
- Cloud invoice validation now matches the local cumulative net discount allocation and exact gram purchase pricing (YER/kg); purchase fallback costs preserve their correct unit basis. Both sale and purchase require selection of active variants. Run `48810101786` passed 600 application tests, 39 SQL test files and 562 SQL assertions, migration rebuild, authorization and concurrency gates.
- Applied and verified on the approved live Supabase project: `allow_variant_reactivation_after_sale_reversal` (live version `20261211150926`, repo file version `20261211170000`) and `stage3_invoice_contract_parity` (live version `20261211151047`, repo file version `20261211171000`). Verified function definitions and denial of anonymous execution; live sales and purchases were still zero. No production test data was inserted.
- Commit `1176c82f857958709e5459ca6899f0e45db149e0` implements grouped sale cost allocation and customer credit-limit enforcement on the cloud side and preserves the parent's carrying value when one variant uses a reference cost. Run `48811259276` passed both jobs: 65 application test files / 601 tests, lint and build, 40 database test files / 575 SQL assertions, migrations, authorization, isolation and concurrency. Applied `stage3_sale_cost_credit_parity` to the approved live project (live version `20261211151600`, repo version `20261211172000`); read-only verification confirmed exact cost and credit guard installed and anonymous execution denied. Live sales and purchases remained zero.

### Closed-day stock transaction guard and migration comparison

- Added `20261211173000_stage3_closed_inventory_day.sql` and `320_stage3_closed_inventory_day.test.sql` on master. Seven AFTER INSERT guards reuse the existing per-store sync-state serialization instead of introducing a separate lock hierarchy. The new regression tests verify sale/purchase rejection on a closed day, exact sale replay and rollback of stock/invoice/request records. Other covered trigger paths still require targeted behavioral and close-race acceptance.
- GitHub Actions run `48812557116` on commit `1fb9bf917720ea83a51355d65dd9762c42d6a5ee`: validate and database-integration succeeded; 41 SQL test files / 584 assertions passed, including all nine new assertions; clean migration rebuild, SECURITY DEFINER checks, isolation and existing concurrency suites passed.
- Applied the exact repository SQL to the approved live project as `20261211152311_stage3_closed_inventory_day`. Read-only verification found all seven triggers enabled, direct execution denied to anon and authenticated, and live sale/purchase counts remained zero. No production test fixtures inserted.
- Compared full SQL bodies of the three earlier Stage 3 live migrations `20261211150926`, `20261211151047`, `20261211151600` against repository files `20261211170000`, `20261211171000`, `20261211172000`: all three were byte-for-byte equal according to database text comparison. This resolves body identity for these three entries, not the whole ledger. No migration history was modified.
- Outstanding confirmed differences: local purchase rejects cash underflow while server purchase still subtracts cash without that explicit policy; cloud sale rejects negative quantities even when the store permits them, the variant schema has a nonnegative quantity check, and purchase recovery valuation differs. Do not remove these constraints or enable negative stock without reconciling carrying-value invariants and tests. Day-close expected-cash parity and complete browser/offline journeys remain open.

### Explicit remaining engineering gates

- Resolve cloud/local negative-stock policy differences (including variant non-negative constraints and negative-stock recovery valuation) and cash underflow parity. Complete day-close expected-cash and dedicated return/cancellation/count/damage and concurrent-close verification on the actual server paths. These are observed contract differences, not merely cosmetic tasks.
- Reconcile migration history after comparing complete SQL bodies and dependency order: the live ledger currently uses different migration version IDs for several repository files and contains historical entries not directly matched by filename. Do not run a bulk migration push or rewrite history blindly.
- Verify end-to-end browser interactions and complete offline reactivation ordering across archive/reversal/retry. Existing source-level UI regression tests are not physical device or full browser journey evidence.
- Owner Android/iPhone acceptance and Vercel deployment remain explicitly deferred to release stage 10. Stage 3 is not closed.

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
