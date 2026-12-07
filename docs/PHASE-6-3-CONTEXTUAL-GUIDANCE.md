# Phase 6.3 — Contextual guidance and polished empty states

## Goal
Help shop owners understand the next useful action from inside the app, especially during first use and when a section has no records yet.

## Implemented
- Home dashboard: first-run checklist appears only when the store has no active products; guides the owner through adding products, recording purchases, then opening sales.
- Products: first-product empty state includes a direct add action and a route to purchases. Search-with-no-results explains how to broaden the search and offers a clear-search action. A concise note explains that stock changes after creation belong to purchases or stock count.
- Purchases: when there are no products, explain that products must be created first and link directly to the products section. Purchase-history empty state explains how recorded purchases affect stock, supplier balance, and cash.
- Inventory: empty state explains the product-first and purchase-next sequence; movement history explains which operations appear there.
- Customers/debts: explain that customer registration is needed for credit sales but not for cash sales; supplier debt area explains that suppliers appear through purchase invoices.
- Cash: empty movement history describes the kinds of operations that will appear.
- Returns: contextual guidance explains the confirmed-invoice, invoice-line, and quantity selection sequence, and indicates when confirmed invoices are unavailable.

## Guardrails
- Guidance is contextual and conditional; it does not add mandatory onboarding steps or block normal use.
- No database, Supabase, monetary calculation, inventory calculation, or ledger behavior changed.
- Navigation uses existing routes and existing business operations.
- All guidance remains plain Arabic and uses the existing visual system.

## Validation
Run the repository quality workflow against the final commit. Manual visual acceptance on physical devices remains separate.
