# UI/UX Design Direction — Daftar Al Mahall

Date: 2026-12-09
Branch: `master`
Scope: Presentation and interaction design only. No database, domain, authentication, sync, or business-rule changes.

## Product design objective

Create a calm, trustworthy Arabic RTL shop-management experience for merchants in Yemen, including first-time smartphone users. The interface should help a merchant understand where they are, what matters now, and what action to take next, without requiring accounting knowledge.

The design is not a visual reskin. Every screen must have a clear information hierarchy, predictable navigation, readable Arabic typography, comfortable touch targets, and a visible primary action.

## Evidence and reference principles

The existing competitor gap review (2026-12-08) records a feature-level comparison of Loyverse, Odoo POS, Shopify POS, and Square based on official product documentation. The UI work adopts these product lessons:

- **Loyverse:** keep the sale path immediate; make product search, barcode entry, cart, and payment easy to scan. Avoid burying frequent tasks in settings.
- **Odoo POS:** connect related work conceptually (sale, customer balance, cash, stock) but do not import its ERP-level density or configuration burden.
- **Shopify POS:** use consistent patterns across screens and make stock/location context understandable; defer multi-channel complexity that does not serve the first task.
- **Square for Retail:** use clear inventory states and operational feedback, but do not copy assumptions about card payments or geography that do not fit Yemen.

These are product/interaction references, not claims that the current app has undergone hands-on usability testing of competitor products.

## Design principles

1. **Clarity before decoration:** one dominant task per screen; supporting actions are visually quieter.
2. **Low cognitive load:** familiar Arabic labels, short helper text, grouped related fields, no duplicate calls to action.
3. **Calm visual rhythm:** generous but efficient spacing, restrained surfaces, soft neutral backgrounds, consistent radii and shadows.
4. **Color with meaning:** navy for structure and trust, orange for the primary action, green only for success/positive states, amber for attention, red for errors or debt risk. Never rely on color alone.
5. **Readable Arabic:** Tahoma/Segoe UI system stack retained unless later font loading is verified; comfortable line-height; clear numerical alignment and tabular digits.
6. **Touch-first:** interactive controls target at least 44–48px where practical; sufficient separation; visible focus states.
7. **Predictable movement:** persistent global navigation, stable page titles, clear active states, and no surprise route changes.
8. **Responsive by design:** mobile layout is designed first; desktop uses available width for useful parallel information, not simply stretched mobile cards.
9. **Honest states:** empty, loading, success, offline/sync, and error states must be distinguishable and explain the next safe action.
10. **Preserve capability:** no screen redesign may remove, silently disable, or change an existing business function.

## Visual system — initial direction

- Canvas: cool near-white / very light slate, with white content surfaces.
- Primary structure: deep navy close to the current `#0f2a47`.
- Main action: warm orange close to the current `#e8590c`; reserve it for the most important action.
- Body text: deep blue-grey close to `#0f2238`; secondary text in readable slate, never too pale.
- Borders: quiet neutral grey; avoid excessive nested cards and heavy outlines.
- Corners: consistent medium radii for fields and controls; larger radii only for major panels.
- Shadows: subtle elevation for separation, not decoration.
- Icons: Lucide line icons with consistent stroke weight and size; icon labels remain visible where meaning could be ambiguous.
- Motion: brief and restrained; no decorative motion that delays work or distracts.

These are design tokens to be validated across real screens, not a mandate to preserve every existing hex value.

## Navigation and information architecture

Keep the existing business destinations and route behavior. Improve their visual grouping and active-state clarity:

- **الرئيسية والبيع:** الرئيسية، البيع السريع.
- **إدارة البضاعة:** المنتجات، المشتريات، المخزون والجرد، المرتجعات.
- **الحسابات والتقارير:** الديون والعملاء، الصندوق والمصاريف، التقارير، إعدادات المحل.
- **إدارة التطبيق:** الإدارة (only when the current role is authorized).

On phones, keep the highest-frequency destinations directly reachable and put the rest in a clearly named, accessible secondary navigation. The user should always know the current section and how to return home.

## Screen-by-screen design sequence

### 1. Authentication and access
- Sign-in should prioritize the two required fields and one clear submit action.
- Trial entry must be visible and understandable, without repeating the same CTA in several places.
- Sign-up should explain the 30-day trial accurately and keep the form focused.
- Password visibility, validation, loading, error, and confirmation states need consistent feedback.
- Activation/expired/blocked access screens should distinguish the reason and present only the relevant next action.
- Preserve all existing Supabase auth and access-guard behavior.

### 2. First-run shop setup
- Make progress and the current step obvious.
- Break setup into small, understandable decisions; explain accounting terms in merchant language.
- Keep the user's sense of progress and provide a clear back/continue path.
- Preserve all current fields, validations, and persistence behavior.

### 3. Main workspace shell and navigation
- Establish consistent page header, shop context, current section, and navigation.
- Make synchronization and warning states noticeable but not alarming; explain what is affected and what the merchant can do.
- Keep sign-out and settings discoverable without competing with daily work.

### 4. Home dashboard
- Start with shop identity and a single prominent action: البيع السريع.
- Separate today's activity (sales/profit) from current balances (cash/debts).
- Present a small set of useful summary cards, then only relevant follow-up alerts and shortcuts.
- Avoid chart clutter and avoid displaying fabricated or ambiguous figures.

### 5. Quick sale
- Treat this as the highest-frequency operational screen.
- Give search/barcode entry immediate prominence; show product results and cart with clear quantities and prices.
- Keep cash sale fast without requiring a customer; expose credit/customer details only when needed.
- Make totals and checkout visually unambiguous; keep suspended carts and scanner access discoverable.
- Preserve all current sale, unit, discount, split-payment, barcode, and receipt behavior.

### 6. Products, purchases, inventory, and returns
- Use consistent product identity, units, barcode, stock quantity, and price hierarchy.
- Distinguish list browsing from editing and from stock movement.
- Make low stock and negative stock warnings clear without overwhelming normal rows.
- Preserve all existing product, purchase, count, and return workflows.

### 7. Debts, cash, and expenses
- Clearly separate customer receivables from supplier payables.
- Make balances, payments, and remaining amounts visually distinct.
- Use plain language for cash movement and expense categories.
- Keep sensitive financial totals subject to existing role permissions.

### 8. Reports
- Put the question each report answers in its heading and description.
- Establish consistent date/filter controls and clear units/currency.
- Distinguish revenue, cost, gross profit, expenses, and net result; do not imply an estimate is final profit.
- Keep export/print actions discoverable and preserve existing calculations.

### 9. Settings and administration
- Group settings by task, not by implementation detail.
- Use clear labels and explain consequences before sensitive actions.
- Keep administrative controls separate from normal merchant workflows and retain authorization boundaries.

## Acceptance criteria for each screen

A screen is not complete because it looks different. It must pass all of the following:

- A first-time user can identify the screen purpose and primary action quickly.
- Arabic text, numbers, and currency are legible at narrow phone widths.
- No horizontal overflow, clipped controls, or hidden content behind fixed navigation.
- Focus, keyboard, and touch interaction remain usable.
- Empty, loading, error, success, and warning states remain clear.
- Existing routes, event handlers, validation, calculations, and permissions are preserved.
- Changes are limited to presentation/markup and presentation-only styles.
- Automated tests/build are checked where available; physical Android review remains the user's final acceptance step.

## Change control

- Phase 2 design-system work is isolated on `design/phase-2-unified-system-2026-12-09`; do not merge it into `master` without the user's explicit approval.
- Do not deploy to Vercel/Netlify.
- Do not edit database schemas, Supabase policies, domain operations, persistence, sync, or authentication behavior.
- Keep commits small and reviewable, limited to presentation, shared design tokens, and presentation primitives.
- If a visual improvement would require changing behavior or data contracts, document it as a separate recommendation and do not implement it in this design-only phase.
- Phone and desktop visual review are required before final design acceptance.
