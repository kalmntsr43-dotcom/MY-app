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

## Barcode scanning implementation

- POS camera scanning no longer closes the camera after the first product. It stays active until the cashier closes it.
- Repeated video frames for the same visible barcode are ignored. The same product can be scanned again after the camera reports several consecutive empty frames.
- The active camera path uses ZXing continuous video-device decoding, avoiding dependence on the uneven browser support of the native BarcodeDetector API.
- USB wired and Bluetooth scanners are supported when paired/connected in keyboard (HID / keyboard-wedge) mode and configured to send Enter after the code. Serial-only or proprietary scanner protocols require device-specific integration and are not claimed as supported.

## Explicit non-changes

- No database schema, Supabase policy, or hosted data was changed.
- No migration from localStorage to Dexie was attempted.
- No production deployment or merge to the default branch was performed.
- Existing cash/credit rules, stock checks, multi-cart behavior, scanner implementation and receipt flow were not rewritten in this slice.

## Verification

- GitHub Actions quality run 423 passed after continuous camera-scanner and checkout-total work: 17 test files and 118 tests passed; TypeScript and the production Vite build passed.
- The follow-up checkout guard adds direct tests for discount clamping, partial payment, default cash settlement, duplicate camera-frame suppression/re-arming, and insufficient stock. A new run is required for the latest stock-guard extraction.

## Verification still required

- Exercise cash sale with no customer, partial cash + credit sale with a customer, discount boundaries, and insufficient-stock rejection.
- Verify piece/carton and weight sale modes update price and stock quantities correctly.
- Implemented continuous camera scanning in the active POS: one camera session stays open while successive products are scanned; duplicate frames are suppressed, and the same barcode can be read again after three consecutive empty decode results.
- Existing external scanner input uses keyboard-wedge/HID behavior, so common USB wired and Bluetooth scanners that type the code and send Enter are supported. Manual barcode entry remains available.
- Still verify USB/Bluetooth hardware models, manual barcode entry, continuous camera scanning, and camera permissions on real Android/iOS devices and desktop browsers.
- Verify multiple carts remain isolated when switching between them.
- Verify receipt print flow and cashier permission restrictions.
- Perform real mobile and desktop browser checks. Source-level tests do not replace visual or real-device verification.

Phase 4 must not be marked complete until these checks are recorded.
