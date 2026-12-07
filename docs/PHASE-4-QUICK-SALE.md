# Phase 4 — Quick sale and cashier

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Status: IN PROGRESS — first implementation slice committed and CI passed; end-to-end acceptance remains open.
- Database work remains deferred to Phase 9 by the owner's decision.

## Active implementation boundary

The active shop interface is `src/DaftarAlMahallMobile.tsx`. The separate `src/features/sale/QuickSaleScreen.tsx` exists but is not mounted by the active application entry path. Phase 4 changes therefore target the existing cashier workflow rather than replacing it with an unused screen or changing the persistence architecture.

## First implementation slice

1. Added persistent product search within the active POS catalog. Search covers product name, unit barcode, carton barcode and the extra product descriptor.
2. Changed the active POS catalog to a responsive two-column touch grid on narrow screens, expanding to three columns on wide screens.
3. Replaced short random four-digit invoice references with timestamp + UUID-based references to avoid routine collisions.
4. Added a sale-request signature guard. If the same cart and payment payload is submitted twice before the cart clears, the second submission is rejected instead of creating a duplicate invoice.
5. Added unit tests for product search, invoice-reference uniqueness and sale-request signature stability.

## Explicit non-changes

- No database schema, Supabase policy, or hosted data was changed.
- No migration from localStorage to Dexie was attempted.
- No production deployment or merge to the default branch was performed.
- Existing cash/credit rules, stock checks, multi-cart behavior, scanner implementation and receipt flow were not rewritten in this slice.

## Verification

- GitHub Actions quality run 391 passed on the code commit: 17 test files and 103 tests passed; TypeScript and production Vite build passed.
- GitHub Actions run 392 for the documentation-updated branch head also completed its test and production-build steps successfully.

## Verification still required

- Exercise cash sale with no customer, partial cash + credit sale with a customer, discount boundaries, and insufficient-stock rejection.
- Verify piece/carton and weight sale modes update price and stock quantities correctly.
- Verify USB/Bluetooth keyboard-wedge scanner, manual barcode entry, and camera scan behavior.
- Verify multiple carts remain isolated when switching between them.
- Verify receipt print flow and cashier permission restrictions.
- Perform real mobile and desktop browser checks. Source-level tests do not replace visual or real-device verification.

Phase 4 must not be marked complete until these checks are recorded.
