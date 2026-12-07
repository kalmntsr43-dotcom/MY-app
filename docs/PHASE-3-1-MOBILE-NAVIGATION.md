# Phase 3.1 — Mobile-first app shell and navigation

Date: 2026-12-07
Branch: `development/yer-only-greenfield`

## Scope

Establish the phone-first application shell and predictable navigation without changing commercial calculations, persistence, inventory rules, or sale workflows.

## Implemented

- Added a fixed bottom navigation for phone layouts with direct access to Sales, Stock, and Debts.
- Added a clearly labelled More menu for Expenses/Withdrawals, Suppliers/Invoices, Financial Reports, and Settings.
- Kept the complete seven-section horizontal navigation for tablet/desktop layouts.
- Preserved every existing `ActiveTab` route; no existing section was removed.
- Added a visible low-stock count on the Stock entry where the current role permissions allow it.
- Added a dismissible backdrop and explicit accessibility labels/state for the More menu.
- Reworked the signed-in header into a compact phone layout: store identity and context remain readable, while display mode, owner/cashier mode, and logout controls become compact, accessible touch targets.
- Removed the forced 980px minimum width from the app shell. Desktop preview remains responsive on narrow screens instead of forcing the phone viewport wider than the device.
- Kept bottom content clear of the fixed navigation and safe-area inset.

## Deliberately out of scope

- First-run onboarding and demo/sample data cleanup: Phase 3.2.
- Detailed responsive redesign of every form, table, modal, and workflow: Phase 3.3.
- Desktop-specific layout refinement: Phase 3.4.
- Full device/browser usability verification and phase closure: Phase 3.5.
- Financial/domain logic, localStorage migration, Supabase commercial data, or access-control redesign.

## Manual acceptance matrix

Verify at viewport widths 320, 360, 375, 390, 412, and 430 CSS pixels, plus tablet and desktop:

1. No document-level horizontal scrolling.
2. Bottom navigation remains visible and does not cover the last content/action.
3. Sales, Stock, and Debts open directly.
4. More opens and closes; all four additional sections remain reachable.
5. Selecting an additional section closes More and updates the active indicator.
6. Low-stock badge visibility respects the existing cashier permission.
7. Header controls remain reachable and have accessible names.
8. Desktop navigation still exposes all seven sections.
9. Desktop preview mode does not force a 980px-wide layout on a phone.
10. No sales, debt, stock, cash, or invoice values are changed by navigation.

## Verification status

The changed source was reviewed through its Git diff and the updated branch content was re-fetched. The existing CI workflow was not triggered for these commits and no local build/test runner was available through the connected GitHub session. Therefore, this document does not claim that TypeScript, production build, automated tests, or real-device viewport checks have passed. Those checks remain required before Phase 3.1 can be formally closed.
