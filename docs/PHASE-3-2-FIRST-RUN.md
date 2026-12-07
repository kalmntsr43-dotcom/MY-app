# Phase 3.2 — First-run experience and honest empty states

Date: 2026-12-07
Branch: `development/yer-only-greenfield`

## Implemented

- New installations now start with empty products, customers, supplier bills, expenses, and sales invoices.
- Existing saved records under the current localStorage data key remain in place, except for the exact fixed sample IDs shipped by the old starter dataset (six products, two customers, one supplier bill, and one invoice). This targeted cleanup prevents old demo entries from appearing as real merchant data.
- Removed embedded sample shop records so demo customers, stock quantities, supplier debt, and sales cannot be mistaken for real business activity.
- New sessions start without a fabricated shop name or governorate. Trial and subscription entry require the merchant to enter a shop name rather than silently assigning a fictional shop.
- Added first-run guidance on the sales screen when the store has no products, with direct actions to add the first stock item or review store identity.
- Expanded the store activity choices to include mobile/electronics, clothing/footwear, perfumes/cosmetics, and wholesale/retail alongside existing activities.
- Default payment channel labels remain available as configuration; they are not financial transactions or revenue.

## Data safety

- No localStorage keys were renamed or removed.
- No localStorage keys are renamed or removed. Only known starter-demo record IDs are filtered during load; all other saved records and user-created entries remain untouched.
- The empty state applies when no saved commercial data exists. The first subsequent state save writes the empty collections, not invented sample records.
- No sales, debt, stock valuation, or financial calculation logic was changed.
- No Supabase commercial database connection or persistence migration was introduced.

## Verification still required

- Confirm CI (TypeScript build, automated tests, production build) for the implementation commit.
- Verify fresh-install and existing-localStorage scenarios in a browser.
- Verify mobile viewport behavior and first-run usability during Phase 3.5.
