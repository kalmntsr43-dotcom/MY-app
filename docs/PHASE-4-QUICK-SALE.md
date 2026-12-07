# Phase 4 — Quick sale and cashier

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Status: CORE IMPLEMENTATION COMPLETE — continuous camera scanning, HID scanner handling, checkout totals and stock guards are CI-verified; real-device and end-to-end acceptance remains open before public launch.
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
- The active camera path uses ZXing continuous video-device decoding and requests the rear-facing camera on phones, avoiding dependence on the uneven browser support of the native BarcodeDetector API.
- USB wired and Bluetooth scanners are supported when paired/connected in keyboard (HID / keyboard-wedge) mode and configured to send Enter after the code. Serial-only or proprietary scanner protocols require device-specific integration and are not claimed as supported.

## Explicit non-changes

- No database schema, Supabase policy, or hosted data was changed.
- No migration from localStorage to Dexie was attempted.
- No production deployment or merge to the default branch was performed.
- No hosted database, authentication policy, or production data was changed.

## Verification

- GitHub Actions quality run 433 passed after the rear-camera preference, continuous camera, HID scanner timing/focus, checkout-total, and stock-guard changes: 17 test files and 121 tests passed; TypeScript and the production Vite build passed.
- Automated tests cover discount boundaries, partial credit payment, default cash settlement, required-stock aggregation, insufficient-stock guard behavior, duplicate camera-frame suppression/re-arming, and scanner/cart helper logic. These tests do not replace exercising the complete checkout UI or physical scanners.

## Verification still required

- Exercise the complete UI flow for cash sales without a customer, credit sales with a customer and partial payment, discount limits, and insufficient-stock rejection.
- Verify piece/carton and weight sale modes update both displayed price and stock quantities correctly in the real checkout UI.
- Continuous camera scanning is implemented in the active POS: one camera session remains open while successive products are scanned; repeated frames are suppressed, and the same barcode can be read again after three consecutive empty decode results.
- USB wired and Bluetooth scanners are supported in keyboard/HID mode when configured to send Enter after the barcode. Manual barcode entry remains available; serial-only or proprietary scanner protocols are not included.
- Still verify camera permissions and scanning performance on real Android/iOS devices and desktop browsers, plus at least one actual USB scanner and one Bluetooth HID scanner.
- Verify multiple carts remain isolated when switching between them.
- Verify receipt print flow and cashier permission restrictions.
- Perform real mobile and desktop browser checks. Source-level tests do not replace visual or real-device verification.

Engineering implementation is complete and the latest scanner build is verified. Keep the physical-device and full checkout acceptance items open; do not describe the product as launch-ready until those checks are recorded.
