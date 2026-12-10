# Design Step 2 — Visual balance and information density
Date: 2026-12-09
Branch: `design/phase-2-today-2026-12-09`

## Scope
Presentation-only refinements to existing product, purchase, debt and report screens. No data fields, records, calculations, validation, workflows, permissions, database objects, SQL, database tests, or deployment were changed.

## Why these screens needed adjustment
- **Products:** each record contains a name/category, stock, retail and wholesale prices, optional attributes/barcodes, expiry/low-stock notices and actions. Previously these competed in one loose visual block. The stock and retail price are now the first-scan metrics; wholesale and identification details remain visible but quieter.
- **Purchases:** each draft line combines product identity, current stock, quantity, unit, unit cost, expiry date and line total. The total is the decision figure during entry, so it now has a stable visual surface; field labels and line context remain readable.
- **Debts:** customer identity, contact, balance and credit limit appeared with similar weight. Balance now has the strongest emphasis, while phone and limit remain readable supporting information. Supplier summary cards use consistent spacing.
- **Reports:** summary cards compete with the profit hero and detailed tables. Secondary metric labels are clearer, values remain prominent and numeric figures use tabular alignment. Tables use restrained row separation without hiding columns.

## Visual and practical basis
1. **Hierarchy by task priority:** action / balance / stock / selling price first; category, contact, barcode and supporting descriptors second.
2. **Contrast, not opacity:** secondary text uses solid slate tones (#526477 light, #B8C5D3 dark), not low-opacity text.
3. **Numeric scanning:** key amounts use tabular numerals and stable spacing.
4. **Progressive density:** detailed attributes and purchase line inputs remain available; visual grouping reduces competition without removing information.
5. **Responsive behavior:** product actions wrap on narrow screens; purchase line total spans the full row on phones; values can wrap rather than overflow.
6. **No invented data:** all displayed values are existing component fields already used by the application.

## Changed files
- `src/features/products/ProductsScreen.tsx`: presentation class hooks only.
- `src/features/purchases/PurchasesScreen.tsx`: presentation class hooks only.
- `src/features/debt/DebtScreen.tsx`: presentation class hooks only.
- `src/features/reports/ReportsScreen.tsx`: presentation class hook only.
- `src/index.css`: visual hierarchy, contrast and responsive styling.

## Not done / verification limits
- No database, table, relationship, SQL, RLS/RPC, business calculation, validation or database-test changes.
- No deployment and no merge.
- No real-device visual inspection was performed in this change. Browser preview at 360/390/430px and keyboard/dark-mode review remain required before sign-off.
- No automated test/build result is claimed here.
