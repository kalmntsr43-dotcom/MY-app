# Phase 4 — Quick sale and cashier

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Status: IN PROGRESS — first implementation slice committed and CI passed; end-to-end acceptance remains open.
- Database work remains deferred to Phase 9 by the owner's decision.

## Active implementation boundary

The active shop interface is `src/DaftarAlMahallMobile.tsx`. The separate `src/features/sale/QuickSaleScreen.tsx` exists but is not mounted by the active application entry path. Phase 4 changes therefore target the existing cashier workflow rather than replacing it with an unused screen or changing the persistence architecture.

## First implementation slice

1. Added persistent product search within the active POS catalog. Search covers product name, unit barcode, carton barcode and the extra product descriptor.
2. Changed the active POS catalog to a responsive two-column touch grid on narrow screens, expanding to three columns on wide screens; enlarged the product actions to 44px minimum height for easier touch use.
3. Replaced short random four-digit invoice references with timestamp + UUID-based references to avoid routine collisions.
4. Added a sale-request signature guard. If the same cart and payment payload is submitted twice before the cart clears, the second submission is rejected instead of creating a duplicate invoice.
5. Added unit tests for product search, invoice-reference uniqueness, sale-request signature stability, and combined stock requirements across piece/carton/weight sale modes.
6. Corrected the active checkout path to use the collision-resistant invoice reference. The earlier helper change had covered the top-selling one-tap path but had left the main cart checkout on a short random four-digit ID; this audit found and fixed that gap.
7. Centralized required-stock calculation so validation and stock deduction use the same per-product totals, including mixed piece/carton lines and fractional weight units.
8. Isolated checkout details per cart: customer, discount, settlement type, amount paid, and payment wallet now remain attached to their own cart. Removing a payment wallet updates every cart that referenced it.

## Explicit non-changes

- No database schema, Supabase policy, or hosted data was changed.
- No migration from localStorage to Dexie was attempted.
- No production deployment or merge to the default branch was performed.
- Existing cash/credit rules, stock checks, multi-cart behavior, scanner implementation and receipt flow were not rewritten in this slice.

## Verification

- GitHub Actions quality run 406 passed on the cart-isolation test commit: 17 test files and 108 tests passed; TypeScript and production Vite build passed.
- Earlier quality runs 391–405 included the related active cashier changes; the initial wallet-isolation attempts exposed and corrected a test expectation before run 406 passed.

## Verification still required

- Exercise cash sale with no customer, partial cash + credit sale with a customer, discount boundaries, and insufficient-stock rejection.
- Verify piece/carton and weight sale modes update price and stock quantities correctly.
- Verify USB/Bluetooth keyboard-wedge scanner, manual barcode entry, and camera scan behavior.
- Verify multiple carts remain isolated when switching between them.
- Verify receipt print flow and cashier permission restrictions.
- Perform real mobile and desktop browser checks. Source-level tests do not replace visual or real-device verification.

Phase 4 must not be marked complete until these checks are recorded.
