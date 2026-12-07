# Phase 8.3 — Active UI and Mobile UX Acceptance

## Scope

This phase reviews the active application shell and the actual merchant screens. It does not treat the legacy `DaftarAlMahallMobile.tsx` reference component as the live point-of-sale screen.

## Changes

1. **Router lifecycle**
   - Kept the single `BrowserRouter` at `src/main.tsx`.
   - Removed the second nested router from `src/App.tsx`.
   - This prevents React Router's nested-router runtime invariant from blocking the authorized workspace from mounting.

2. **Mobile navigation dialog**
   - Preserved direct access to Home, Quick Sale, and Products in the bottom navigation.
   - Kept remaining sections in the More dialog.
   - Added dialog semantics and an explicit close control.
   - Added initial focus, keyboard Tab focus containment, Escape dismissal, body-scroll locking, and focus restoration to the trigger after close.
   - Preserved bottom safe-area padding and content clearance beneath the fixed navigation.

3. **Active sale workflow**
   - Acceptance checks target `QuickSaleScreen.tsx` and `BarcodeScanner.tsx`.
   - Verified the live product/barcode search field, scanner integration, consecutive camera scan messaging, manual barcode entry, and camera cleanup contract.
   - Verified fluid workspace sizing and minimum-height navigation/touch controls in the active shell.

4. **Regression coverage**
   - Added `src/phase-8-3-ux-acceptance.test.ts` with contracts for the single router, reachability of all merchant routes, mobile safe-area layout, sale search/scanner integration, and touch-friendly shell sizing.

## Verification

- GitHub Actions run: [47886678095](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/47886678095)
- Head SHA verified by that run: `2b3b98410d805d93678d09fa9f6df79e833c8d69`
- Test files: **22 passed**
- Tests: **179 passed**
- Dependency installation: passed
- Test command: passed
- Production bundle build: passed

## Acceptance limits

These are automated source-contract and build checks. They do **not** claim a human visual inspection at every viewport or a physical-device test. The following still require hands-on acceptance before release:

- Android phones at narrow widths, including 320–360 px and common  Android viewport sizes
- iOS safe-area behavior if iPhone support is required
- Camera permission granted/denied and continuous multi-barcode scanning on a real phone
- Bluetooth/USB HID scanner behavior on the target devices
- Receipt printing and browser print-dialog behavior
- Touch interaction, text scaling, and keyboard navigation with real assistive technology

No production deployment, merge to `main`, or Supabase schema/data change was performed in this phase.
