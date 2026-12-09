# Design Step 3 — Motion, interaction and response feedback
Date: 2026-12-09
Branch: `design/phase-2-today-2026-12-09`

## Scope and guardrails
Presentation and accessibility feedback only. The existing sale workflow, saving state, persistence calls, validation, calculations, retry/idempotency behavior, cart operations and navigation destinations were not changed. No database/schema/table/relation/SQL/RLS/RPC/database-test changes. No deployment or merge.

## Decisions: why / how / basis

### 1. Immediate touch feedback
- **Why:** A cashier needs confirmation that a tap registered, especially on touch screens where there is no hover.
- **How:** Enabled browser touch manipulation and a very small pressed-state response on enabled buttons and links. Disabled and busy buttons do not animate. On coarse pointers, hover lift effects are suppressed to avoid sticky hover styling.
- **Basis:** The response is visual-only and lasts 120ms; it does not debounce, delay, or alter the click handler.

### 2. Checkout saving state
- **Why:** After tapping checkout, the cashier needs to distinguish an in-progress save from a missed tap and avoid repeated attempts.
- **How:** Reuses the existing `saving` state: the button already disables and changes its Arabic label. It now exposes `aria-busy` and displays a small CSS spinner while saving.
- **Basis:** No new state, timeout, request, or persistence behavior was added. The existing synchronous in-flight guard and save logic remain untouched. Reduced-motion removes the spinner animation.

### 3. Dialog and mobile navigation sheet
- **Why:** A short transition helps users understand that a modal/menu appeared without obscuring the underlying task for long.
- **How:** Variant dialog and mobile “more” sheet use a subtle 120–140ms entrance; backdrop fades in. Existing open/close handlers and focus management remain unchanged.
- **Basis:** Motion is short, low-distance and purely presentational. Reduced-motion disables all these animations.

### 4. Cart and product interaction
- **Why:** Cart review and product selection are high-frequency actions; touch feedback should confirm a press without moving the page or making the target feel slow.
- **How:** Added restrained pressed feedback to the mobile cart dock and product cards. Existing cart update functions and the cart-review scroll call remain unchanged. The existing scroll call already switches to instant behavior when `prefers-reduced-motion: reduce` is active.
- **Basis:** No changes to quantities, prices, cart lines, suspend/restore or checkout logic.

### 5. Focus, loading, success and failure
- **Why:** Feedback must remain available to keyboard and assistive-technology users, and the operator must know whether the action is running, succeeded or failed.
- **How:** Preserved existing focus-visible outlines, `role=status`, `role=alert`, `aria-live` and sticky settings feedback. The checkout busy state is now explicitly announced through `aria-busy`. No fake success indicator was introduced.
- **Basis:** Existing status/error sources are reused; no operation is reported as successful before the existing code reports it.

### 6. Reduced motion
- Global `prefers-reduced-motion: reduce` rules disable transitions and animations, remove pressed transforms, and hide the animated spinner while retaining the textual busy label. Existing smooth cart scrolling already falls back to `auto` under reduced motion.

## Files changed
- `src/features/sale/QuickSaleScreen.tsx`: busy semantics on checkout and a class hook for the existing variant dialog.
- `src/ShopWorkspace.tsx`: class hook for the existing mobile menu backdrop.
- `src/index.css`: pressed/focus feedback, short transitions, dialog/backdrop motion, checkout spinner and reduced-motion overrides.

## Explicitly unchanged
- No new actions, fields, data, screens, timers, delays, retry logic or network calls.
- No change to checkout handler, cart handlers, validation, sale calculations, sync/outbox or persistence.
- No settings save logic or backup logic changed.
- No database, SQL, relations, RLS/RPC or SQL tests touched.

## Verification limits
This is a source-level implementation. No browser/device interaction test, build, lint, automated test run or deployment is claimed. Before sign-off, verify on a real mobile browser: fast repeated taps, slow local save, failure message visibility, opening/closing both dialogs, cart review scrolling, keyboard focus, and device reduced-motion setting.
