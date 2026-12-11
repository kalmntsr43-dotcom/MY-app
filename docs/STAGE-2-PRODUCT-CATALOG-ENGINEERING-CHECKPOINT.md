# Stage 2 — Product catalog and commercial activity support

- Date: 2026-12-11
- Branch: `master`
- Status: ENGINEERING ACCEPTANCE PASSED — product/variant lifecycle, barcode integrity, mixed-activity catalog behavior and database gates are verified. Physical Android/iPhone camera and responsive checks remain reserved for the owner's device acceptance during the final release stage; no deployment is performed in this stage.
- Scope: product catalog, product variants, barcode identity and store-scoped data integrity.
- Release boundary: no Vercel deployment or public release is part of this work.

## Verified baseline

The repository already contains the core catalog capabilities:
- product records with piece/gram base units, carton conversion, retail/wholesale prices and reorder thresholds;
- category-specific product fields for clothing, footwear, perfume/beauty, electronics, household goods and wholesale;
- arbitrary product and variant attributes;
- product variants for size, color, model, capacity and other category-specific options;
- variant-aware sale, purchase, stock movement, returns, damage and stock-count records;
- product-level unit/carton barcodes and variant barcodes.

The product and variant UI is implemented in `src/features/products/ProductsScreen.tsx`; the domain logic is in `src/domain/products.ts` and `src/domain/productVariants.ts`.

## Work completed in this implementation pass

1. Product creation and updates now reject a barcode already assigned to a variant in the same store.
2. Variant creation and updates now reject barcodes already assigned to any product barcode field in the same store.
3. Variant barcode lookup is centralized in `findProductVariantByBarcode`.
4. Scanning a variant barcode from the product screen opens the exact parent product and variant for review/edit, rather than treating the code as a new product.
5. Added unit regression coverage for cross-catalog product/variant collisions and store isolation.
6. Product archiving now refuses to hide stock-bearing products or products with active variants; variants must be archived only after their own stock is zero.
7. Inventory summary now reads all store variants, uses the parent product's aggregate quantity/value projection without double-counting variant balances, and evaluates low-stock warnings per active variant.
8. Purchase barcode scanning now displays the actual scanned variant label in the draft line, even when it was not already selected in the product picker.
9. Added an end-to-end domain lifecycle regression test covering variant purchase, purchase return, sale, sale return, damage and stock count while asserting parent/variant aggregate balance consistency.
10. Added a Supabase migration with security-definer trigger guards on both `products` and `product_variants`. A store-scoped advisory transaction lock serializes competing writes across devices and both catalog tables.
11. Added database integration tests for duplicate inserts, duplicate updates, cross-store barcode reuse and preservation of existing rows.
12. Applied the migration to the approved Supabase project. No business records were inserted or changed by the migration.

## Live database verification

- The migration ledger records `phase2_catalog_barcode_global_uniqueness`.
- Both catalog barcode triggers are enabled.
- The shared trigger function is SECURITY DEFINER with a fixed `pg_catalog, public` search path; direct EXECUTE privileges are revoked from API roles.
- A transaction-scoped live verification exercised product/variant duplicate inserts and updates, cross-store reuse, and rollback. The transaction was rolled back; no test records remain.
- Initial live catalog row counts were zero. No existing product or variant rows were changed.
- Supabase migration `allow_variant_addition_after_reconciled_stock` was applied and recorded as version `20261211134943`. Post-apply verification confirms the aggregate guard is installed, `anon` cannot execute the RPC, `authenticated` can execute it, and product/variant row counts remain zero.

## Automated verification

- GitHub Actions run `48794157415` passed application validation: 60 test files and 559 tests passed, lint passed, and the production build passed. This run includes the product archive guards, variant-aware inventory summary, barcode purchase-line label and full variant lifecycle regression test.
- The first database-integration attempt found one test-fixture error: the cross-store reuse assertion accidentally used the same store ID. The trigger correctly rejected it.
- The fixture was corrected to create and use a second store.
- GitHub Actions run `48792738427` completed successfully: application tests, lint, production build, clean-database migration application, SECURITY DEFINER privilege checks, database behavior/tenant-isolation tests, concurrent cloud-link retries and concurrent product-variant/snapshot race checks all passed.
- After the final scanner error-handling change, GitHub Actions run `48792874514` completed successfully across both jobs: application tests, lint, production build, clean-database migration application, SECURITY DEFINER privilege checks, database behavior/tenant-isolation tests and both concurrency suites all passed.
- GitHub Actions run `48794157415` completed successfully across both jobs for the earlier variant lifecycle test commit: 60 test files, 559 application tests, lint, production build, clean-database migration application, SECURITY DEFINER privilege checks, database behavior/tenant-isolation tests and both concurrency suites all passed.
- GitHub Actions run `48795682742` completed successfully for the initial reconciled-stock variant-addition change: 60 test files, 562 application tests, lint, production build, all migrations from an empty database, SECURITY DEFINER privilege checks, database behavior/tenant-isolation tests, cloud-link retry concurrency and product-variant/snapshot concurrency all passed.
- GitHub Actions run `48796902400` completed successfully after the zero-parent aggregate edge-case fix: 61 test files and 564 application tests passed; lint and production build passed; every migration applied from an empty database; SECURITY DEFINER checks, all database behavior/tenant-isolation tests, Phase 10 cloud-link retry concurrency and Phase 14 variant/snapshot concurrency all passed. The 11-assertion SQL test passed, covering reconciled addition, replay idempotency, unchanged parent stock, mismatched quantity/value, legacy stock, fractional piece quantities and active variant stock hidden behind a zero parent balance.


- GitHub Actions run `48798473648` passed after adding product-variant archive lifecycle acceptance: 61 test files and 566 application tests passed; lint and production build passed; all migrations applied from an empty database; SECURITY DEFINER checks, database behavior/tenant isolation, cloud-link retry concurrency and variant/snapshot concurrency all passed. New tests prove that a stock-bearing variant cannot be archived, while a zero-stock variant can be archived and then its parent product can be archived without deleting either historical record; archived variants disappear from active lists and barcode lookup.

## Deferred owner acceptance and handoff

- Stage 2 engineering acceptance is complete. The automated product/variant lifecycle, activity-specific catalog, barcode identity, stock-protection and store-isolation checks have passed.
- The owner still needs to physically verify camera scanning and responsive behavior on Android/iPhone when the final deployed build is available. This is deliberately deferred because Vercel deployment is reserved for Stage 10.
- Sales, purchases, stock movements, returns, damage and stock counts continue under Stage 3; they are not treated as unfinished catalog engineering work.
- No public deployment or real-shop test data was used to manufacture acceptance evidence.

## Safety

No production deployment was performed. No Vercel release was triggered. The database migration adds validation guards only; it does not seed, delete or rewrite product data.
