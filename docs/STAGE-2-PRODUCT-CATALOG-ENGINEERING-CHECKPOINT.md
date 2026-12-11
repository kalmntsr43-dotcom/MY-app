# Stage 2 — Product catalog and commercial activity support

- Date: 2026-12-11
- Branch: `master`
- Status: PARTIAL EXIT — barcode integrity work is implemented and its full database integration gate passed; broader product lifecycle acceptance remains open.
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
6. Added a Supabase migration with security-definer trigger guards on both `products` and `product_variants`. A store-scoped advisory transaction lock serializes competing writes across devices and both catalog tables.
7. Added database integration tests for duplicate inserts, duplicate updates, cross-store barcode reuse and preservation of existing rows.
8. Applied the migration to the approved Supabase project. No business records were inserted or changed by the migration.

## Live database verification

- The migration ledger records `phase2_catalog_barcode_global_uniqueness`.
- Both catalog barcode triggers are enabled.
- The shared trigger function is SECURITY DEFINER with a fixed `pg_catalog, public` search path; direct EXECUTE privileges are revoked from API roles.
- A transaction-scoped live verification exercised product/variant duplicate inserts and updates, cross-store reuse, and rollback. The transaction was rolled back; no test records remain.
- Initial live catalog row counts were zero. No existing product or variant rows were changed.

## Automated verification

- The latest GitHub Actions validation job reported unit tests, lint and production build successful before the database test correction.
- The first database-integration attempt found one test-fixture error: the cross-store reuse assertion accidentally used the same store ID. The trigger correctly rejected it.
- The fixture was corrected to create and use a second store.
- GitHub Actions run `48792738427` completed successfully: application tests, lint, production build, clean-database migration application, SECURITY DEFINER privilege checks, database behavior/tenant-isolation tests, concurrent cloud-link retries and concurrent product-variant/snapshot race checks all passed.
- After the final scanner error-handling change, GitHub Actions run `48792874514` also completed successfully across both jobs: application tests, lint, production build, clean-database migration application, SECURITY DEFINER privilege checks, database behavior/tenant-isolation tests and both concurrency suites all passed.

## Remaining acceptance work

- Confirm the corrected full CI run passes all application and database tests.
- Review product/variant barcode scanning in the live UI with representative products.
- Continue the remaining product lifecycle and activity-specific acceptance matrix without changing existing stock through product editing.
- Complete the wider product acceptance matrix (including create/edit/archive, purchase receipt, POS scan, return, count, damage and reports) before declaring the entire stage complete.
- Keep mobile device validation with the owner; no phone testing is claimed by engineering.
- Keep public deployment separate and deferred until explicitly requested.

## Safety

No production deployment was performed. No Vercel release was triggered. The database migration adds validation guards only; it does not seed, delete or rewrite product data.
