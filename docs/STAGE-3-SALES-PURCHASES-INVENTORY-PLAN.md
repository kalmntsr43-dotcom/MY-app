# Stage 3 — Sales, purchases and inventory

- Date: 2026-12-11
- Branch: `master`
- Status: ENGINEERING ACCEPTANCE PASSED — Stage 3 scoped automated application, database, browser, concurrency and effective public schema gates passed at `3b12beaf`. Physical device acceptance and public deployment remain deferred to Stage 10; historical migration provenance exceptions are recorded separately.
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

### Purchase cash guard, historical close reconciliation and negative receipt recovery

- Commit `af0e6a7bbd37279d2ff4f1ee3e34fa1d90ae7dd5` prevents new cash purchases from overdrawing the account using an atomic guarded UPDATE; credit-only and exact replays remain valid. Four existing SQL fixtures now fund their purchases and assert correct resulting balances. Run `48813499167`: both jobs passed, 42 SQL files / 599 assertions, including 15 new tests. Applied repo migration `20261211174000_stage3_purchase_cash_guard.sql` to approved live project as `20261211152739`. Verified installed guard, no anonymous execution, no live purchase records.
- Commit `57ae51559c86d6d026b9742fa5970b86b6f825cf` verifies new day closes against the historical signed cash ledger and running balance; a same-date cash movement guard also prevents posting after close. Run `48813972836`: both jobs passed, 43 SQL files / 614 assertions, including 15 new tests for expected cash, future movements, exact replay, damage/count/sale cancellation/return rejection and rollback. Applied `20261211175000_stage3_day_close_cash_reconciliation.sql` as live `20261211153046`; verified both triggers enabled and no direct anon/authenticated execution of the new trigger function.
- Commit `3a17d4fb229bd353dd96ac56753262419bcaa6ea` matches simple-product negative-stock purchase recovery to the local half-up proportional valuation, preserving submitted order for same-product receipt lines. Run `48814210517`: 65 app files / 601 tests; lint/build; 44 SQL files / 623 assertions, including nine new tests; full clean-migration and existing authorization/isolation/concurrency gates green. Applied `20261211176000_stage3_negative_purchase_recovery.sql` as live `20261211153135`; verified installed recovery rule/order and denied anon access. All three new migration bodies match the live stored SQL exactly. Live sales and purchases remain zero; no live fixtures inserted.
- Historical close now uses signed ledger totals rather than trusting supplied expected cash. The same-date prohibition is retained; backdated earlier-day operations and simultaneous close-vs-operation dedicated concurrency tests remain unverified. Purchase return and purchase cancellation need specific closed-day regression cases.
- Negative stock is not fully closed: sale RPC still rejects excess quantity irrespective of the setting; variant nonnegative schema constraint and parent aggregate valuation need a coherent policy. In particular, local variant receipts can capitalize deficit-covering units, parent net quantity can be zero despite another option having positive carrying value, and reversal of a sale after stock becomes negative can leave positive value at nonpositive quantity. Do not enable negative sale or remove variant constraints blindly. Separate estimated COGS from carrying-value reconciliation before declaring closure.
- Read-only migration history audit: repo 86 migration files, live 94 ledger entries, 84 common names (51 same version, 33 different version), two repo-only and ten live-only names. Of 73 common entries with SQL text available, 61 exactly matched and 12 differed; 11 earliest live records lack stored SQL bodies. See `docs/STAGE-3-MIGRATION-HISTORY-AUDIT.md`. No history IDs were rewritten and no bulk push was performed.
- Security advisor findings remain (existing private/no-policy tables, authenticated SECURITY DEFINER RPC warnings, anonymous-auth settings and leaked-password protection); new trigger functions are not directly executable by API roles. Do not treat the full project security audit as cleared. No Vercel deployment.

### Explicit remaining engineering gates

- Resolve negative-stock sale, reversal and variant aggregate valuation policy, plus explicit cash-negative refund authorization parity. Purchase cash underflow, simple-product purchase recovery and day-close expected-cash guards passed; complete purchase reversal and dedicated concurrent-close verification. Distinguish economic cost from physical carrying value. These are observed contract differences, not merely cosmetic tasks.
- Complete migration history reconciliation using the new read-only audit: verify 12 text differences, recover 11 unavailable historical bodies where possible, resolve 2 repo-only / 10 live-only entries, and prove live-vs-clean schema equivalence. Do not run a bulk migration push or rewrite history blindly.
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


### 2026-12-11 continuation — verified results and latest gate

- Purchase cancellation carrying value: commit `c5872378`, live migration `20261211154107`, 635 SQL assertions at that checkpoint.
- Simple sale reversal with deficits: commit `5c78d21a`, live `20261211154541`, run `48816582272` (603 app tests; 649 SQL assertions).
- Configurable simple negative sale: commit `25f77312`, live `20261211154917`, run `48817571632` (667 SQL assertions).
- Variant deficit and aggregate carrying-value policy: commits `2db04adc` and `630a0017`, live `20261211155345`, run `48818330989` (689 SQL assertions).
- Authorized negative-cash refund, idempotent retry, audit and close/purchase concurrency: commit `60b73303`, live `20261211155653`, run `48819039756` (704 SQL assertions); actual simultaneous database connections passed both close orders and purchase balance race.
- Offline archive/reversal/reactivation causal predecessor metadata and stable topological ordering: `4669ee08`, `70496c20`, run `48820208204` succeeded.
- Browser acceptance now exercises the real sale, purchase, inventory and return screens on a phone-sized Chromium viewport with isolated IndexedDB. Receipt action visibility after checkout was fixed. Sale double-submit, purchase, count, damage, sale return and reload reconciliation passed. Not equivalent to real device, camera, scanner, full sign-in route or live cloud UI testing.
- Restored ten exact historical live-only SQL bodies under their original IDs, without running them on live: `a5b3d83d`. Clean rebuild revealed existing lot-consumption rejection; local purchase return/cancel now follows conservative existing server protection (`c85db9f3`); fixture ordering corrected (`b4cd979a`). Full run `48822236659`: 65 app files / 605 tests, 49 SQL files / 704 assertions, lint/build, browser, and concurrency all passed. This is the most recent complete verified checkpoint before the new carrying ledger.
- Separate actual `carryingValueImpact` / `carrying_value_impact` from legacy estimated economic `costImpact`: `ee31e01b`, migration `20261211182000_stage3_stock_carrying_value_ledger.sql`, regression adds value-reconciliation and direct-access denial checks. Historical unknown impacts remain absent/null. Run `48822690053` must pass before applying the migration to live.
- Latest migration history comparison: all five new previously applied migration bodies match exactly; ten historical live-only bodies restored. Two repo-only names, 33 existing version differences, 12 existing text differences and 11 missing historical bodies remain unresolved as provenance; effective live-vs-clean schema comparison still required. Do not bulk push or rewrite history blindly.
- No Vercel deployment; no real business data was inserted to test. No physical Android/iPhone testing. Stage exit requires verification of newest carrying ledger, effective-schema audit, and remaining gate coverage; do not represent it as fully closed until then.


## 2026-12-11 — final engineering acceptance (supersedes earlier progress notes)

Verified application/code baseline: `3b12beaf3a9cd86fd8769d4ab125ff2df703d7e2`. Final full CI: [48825085203](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/48825085203), all three jobs succeeded.

| Gate | Evidence |
|---|---|
| Full application tests | 65 files, 605 tests passed; lint and production bundle passed |
| Clean database | All migrations applied from empty database; 50 SQL test files, 722 assertions passed |
| Browser | Phone-sized Chromium/real IndexedDB: active sale, purchase, count, damage, return, duplicate submission, receipt and reload reconciliation |
| Concurrency | Cloud-link retries; variant retries and snapshot lock orders; sale-before-close and close-before-sale; concurrent cash purchases cannot overdraw |
| Inventory and returns | Simple and variant deficits, weight/carton valuation, physical carrying-value ledger distinct from estimated economic COGS; local/cloud reconciliation |
| Privileges | Direct variant mutation denied; safe quantity read preserved; cost/valuation hidden from unauthorized users; durable snapshot request keys restored with materialization and read-time redaction |
| Live | Three final migrations applied after CI; exact stored SQL bodies verified; no live sales or purchases created by tests |

Final fixes:
- `4b71ab6e`: repair unapplied carrying ledger migration so column substitution cannot rewrite the PL/pgSQL variable `v_cost_impact`. Run 48823498581 passed 707 SQL assertions.
- `212745cd`: remove direct variant writes and excess anonymous permissions, preserve authorized RPCs and safe reads; verify employee FK coverage without duplicate indexes. Run 48824277324 passed 715 SQL assertions.
- `1a6edfa7` and `3b12beaf`: restore durable snapshot request idempotency on live and retain redaction at snapshot creation and read time, with explicit carrying-value confidentiality tests. Final 722 SQL assertions.
- Repo migration versions 20261211182000, 20261211183000, 20261211184000 correspond respectively to live 20261211162026, 20261211162453, 20261211162839. Exact bodies match.

Effective schema comparison: 50/50 managed tables, 514/514 columns, 358/358 constraints, 59/59 policies, 49/49 triggers identical under the recorded fingerprint scope. All 96 public non-extension functions accounted for: 88 byte-level fingerprints equal; the remaining 8 have equivalent SQL lexical tokens and identical anon/authenticated execution privileges. The previously substantive snapshot-function difference is now resolved. 239 indexes identical; nine clean-only employee FK indexes are redundant relative to existing live coverage (all public FKs have valid leading-column indexes). Two inaccessible legacy tables `app_access` and `movements` are preserved on live, not deleted. Historical provenance gaps (11 unavailable originals, two repo-only names, historical version/body differences) are documented and are not evidence of current managed Stage 3 behavior drift. No history rewrite or bulk migration push performed.

Limitations: the fingerprint compares specified public catalog objects and selected effective API grants, not every private schema, platform setting, column ACL, or external deployment. The existing project-wide security advisor warnings remain outside this stage closure (including authorized SECURITY DEFINER RPCs, anonymous authentication and leaked-password protection). Browser coverage is not a physical Android/iPhone test, camera/scanner test, or end-to-end live cloud UI session. The owner device/release acceptance remains at Stage 10. No Vercel deployment; no Stage 4 changes started.
