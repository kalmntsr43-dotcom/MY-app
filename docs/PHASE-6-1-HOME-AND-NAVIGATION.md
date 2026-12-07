# Phase 6.1 — Clear home screen and predictable navigation

Date: 2026-12-07  
Branch: `development/yer-only-greenfield`

## Goal

Make the first screen understandable at a glance and let a shop owner reach frequent work without learning a complicated menu. This phase changes presentation and navigation only; it does not change sales, inventory, debt, cash, or reporting calculations.

## Implemented

- Reorganized desktop navigation into three meaningful groups: Home and Sales, Stock Management, and Accounts and Reports.
- Replaced text-symbol navigation marks with consistent Lucide icons.
- Kept the three most-used phone destinations directly available: Home, Quick Sale, and Products. Other sections are grouped under a clearly labelled More menu.
- Added accessible labels, expanded state, dialog semantics, close control, and Escape-key dismissal to the mobile sections menu.
- Preserved safe-area spacing and large touch targets for the fixed mobile navigation.
- Reworked the merchant home screen around one dominant action: Start Sale.
- Clarified the distinction between today's sales/profit and current cash/debt balances.
- Added contextual follow-up links for low stock, customer balances, and supplier balances, shown only when the corresponding values exist.
- Added an explicit retry action when the home summary cannot be loaded.
- Preserved all existing routes and the existing domain/report calculations.

## Automated verification

- Added `src/phase-6-1-navigation.test.ts` to guard the navigation grouping, mobile destinations, menu accessibility, primary sale action, contextual follow-ups, and summary retry path.
- GitHub Actions quality checks must pass on the final phase commit, including tests and production build.

## Manual acceptance still required

Automated source tests do not replace checking the rendered experience. Before closing 6.1, review the live preview on Android at 320, 360, 390, and 430 CSS-pixel widths and on desktop. Confirm:

1. No horizontal overflow and no content hidden behind the bottom navigation.
2. Home, Sale, and Products are immediately understandable and reachable.
3. More opens, closes by selecting a section, backdrop, close control, and Escape.
4. Every section remains reachable on phone and desktop.
5. The home summary remains readable with real, empty, and error states.
6. No route changes or data mutations occur merely by navigating.
