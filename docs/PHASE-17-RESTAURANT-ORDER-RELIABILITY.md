# Phase 17 — restaurant order reliability and add-on selection

Status: **IMPLEMENTED ON MASTER / ISOLATED CI PASSED / APPLIED TO SUPABASE**

## Restaurant order entry

- Selecting a portion now opens an add-on selector when that menu item has active add-ons.
- Add-ons are optional and display their current YER prices; free add-ons are labeled explicitly.
- Confirming the selection stores immutable label/price snapshots in the cart line and calculates the line total from the portion plus selected add-ons.
- Items without add-ons continue to enter the cart immediately with one tap.
- Added a printable order receipt with item, portion, add-on, quantity, and total snapshots. It is explicitly labeled as an order receipt, not proof of payment, until financial settlement is implemented.

## Server-side retry integrity

- Added nullable `restaurant_orders.request_hash` to record a canonical request fingerprint for new orders.
- The order RPC still takes the per-store advisory lock before the idempotency lookup.
- An exact retry returns the original order.
- Reusing the same idempotency key with changed customer/table/note/line payload now fails with `restaurant_order_idempotency_payload_mismatch` rather than silently returning a different request's order.
- Existing legacy orders with a null request hash remain readable and replay-compatible; no existing order data is rewritten.
- Repeating a status update already committed returns a successful replay result. Invalid status jumps remain rejected.

## Regression coverage

Added `supabase/tests/292_restaurant_order_replay_guards.test.sql` for:
- Owner menu setup with portions and add-ons.
- First order creation and exact replay.
- Changed-payload key reuse rejection.
- Single-order persistence and server-side add-on price snapshots.
- Status update replay and rejected stage skipping.

## Permission model (updated in Phase 18)

- Menu creation and edits are restricted at both the RPC and UI layers to `owner` and `manager`.
- `owner`, `manager`, and `cashier` can create, advance, settle, and cancel unpaid restaurant orders.
- Only `owner` and `manager` can cancel a financially settled sale and issue a refund.
- A cashier cannot bypass these controls by calling the RPC directly.

## Data safety

The production restaurant tables were empty at the pre-change check. Migration `20261211115956_phase17_restaurant_order_replay_guards.sql` was applied after the full isolated database workflow passed. A rollback-only production smoke test confirmed exact order replay, changed-payload rejection, server-priced add-on snapshots, status replay, and single-row persistence. The smoke test rolled back all synthetic records; no restaurant business rows were retained.


# Phase 18 — restaurant financial settlement and refund integrity

Status: **IMPLEMENTED ON MASTER / APPLIED TO APPROVED SUPABASE / CI PASSED / NOT PUBLISHED**

## Financial workflow

- A delivered restaurant order can be settled into one financial sale header through `settle_restaurant_order`.
- Cash paid increases the store cash account and creates one incoming cash movement. The unpaid balance requires a valid customer and creates a customer debt; the customer balance is updated in the same transaction.
- Settlement is idempotent by restaurant order. An exact retry returns the original sale; a changed payment/customer payload is rejected.
- Restaurant sales remain separate from grocery inventory sale lines. No fake stock products are created and no grocery stock is decremented.
- The restaurant sale is included in revenue and cash reporting. Since recipe/ingredient cost is not yet modeled, restaurant revenue is explicitly reported as unknown-cost revenue and excluded from estimated profit rather than overstating profit.
- Invoice printout distinguishes a customer invoice from an unpaid order receipt. A separate kitchen preparation ticket can be printed.

## Cancellation and refunds

- Cancellation uses a required reason and an idempotency key.
- Unsettled orders can be cancelled without a financial movement.
- Settled sales can be refunded only by owner/manager. Cash actually collected (including subsequent debt payments) is returned through an outgoing cash movement; unpaid customer debt is cleared and the customer balance is reversed.
- The sale and order are marked cancelled, and refund details are retained for the invoice/audit trail. Replays cannot issue a second refund.

## Database safety and tests

- Added a unique store/order sale relationship and a refund ledger table with row-level security.
- Added supporting indexes for the Phase 18 foreign keys. A post-application Supabase advisor review identified two duplicate refund-table indexes; migration `20261211131308_remove_duplicate_restaurant_refund_indexes.sql` removes the redundant copies while retaining the equivalent existing indexes.
- Updated server-side portion quantity validation and arithmetic to support quantities 1–999 safely.
- Phase 18 SQL regression test: **22/22 assertions passed**, including cash/credit split, no inventory sale lines, exact settlement replay, changed-payload rejection, refund amount, balance reversal, no duplicate refund, menu-role enforcement, and quantity-priced add-ons.
- Latest GitHub Actions run for the master head: **57/57 frontend test files, 547/547 frontend tests, lint with 0 errors (55 existing warnings), production build successful; 36 database test files / 533 tests passed; isolated database migration from empty database passed; tenant/concurrency checks passed.**
- The Phase 18 financial settlement migration (`20261211124301`) and supporting-index migration (`20261211130045`) were applied to the approved Supabase project. The three indexes were queried and confirmed present.
- No app deployment or public release was performed.

## Remaining product boundary

Recipe/ingredient consumption and food cost accounting are intentionally not claimed as complete. They require a separate recipe/ingredient model and stock-consumption design. Until then the reports flag restaurant revenue as unknown-cost and do not count it as profit.

## Post-CI index hygiene

- The production catalog confirmed exact duplicate definitions for `restaurant_order_refunds_created_by_fk_idx` and `restaurant_order_refunds_created_by_idx`, and for `restaurant_order_refunds_store_sale_fk_idx` and `restaurant_order_refunds_sale_idx`.
- The redundant `*_fk_idx` copies are removed by migration `20261211131308`; the original equivalent indexes remain, so the foreign-key lookup paths are preserved. Repository migration filenames now match the exact versions recorded in the approved Supabase migration ledger.


# Phase 1 — restaurant completion closeout (2026-12-11)

Status: **ENGINEERING IMPLEMENTATION CLOSED / DATABASE VERIFIED / CI PASSED / NOT DEPLOYED**

## Scope acceptance

- Menu management: menu items, categories, portions, YER prices, add-ons, edit and activate/deactivate; owner/manager only.
- Order capture: dine-in/table, takeaway and delivery labels; immutable item/portion/add-on price snapshots; server-calculated totals; order idempotency and safe pending-order retry.
- Kitchen workflow: new → preparing → ready → delivered; invalid jumps rejected; kitchen view refreshes periodically and preserves last confirmed data during connectivity loss.
- Documents: order receipt before settlement, sale invoice after settlement, and a separate kitchen preparation ticket.
- Financial settlement: delivered orders convert to one restaurant sale header; cash receipts post once to cash; credit requires a store customer and posts debt to that customer's balance.
- Cancellation/refund: unpaid orders cancel without cash movement; settled orders refund only for owner/manager; collected cash and later debt payments are reversed; unpaid debt is cleared; retries do not duplicate refunds.
- Security: store-scoped RLS on all restaurant tables; authenticated-only RPC execution; role checks at the database boundary; no direct client table writes.
- Inventory boundary: restaurant orders are not grocery stock sales, do not create fake inventory lines, and do not decrement grocery stock. Recipe/ingredient consumption and food-cost accounting remain explicitly outside this completion scope.

## Final automated evidence

- GitHub Actions Quality checks run **48790240961** on master commit `f4ae66855d0074eda31653897d760516bc27c49d`: both jobs succeeded.
- Frontend: **57/57 test files and 547/547 tests passed**; lint reported **0 errors** (55 existing warnings); production build succeeded.
- Database: **36/36 SQL test files and 533/533 tests passed**; all migrations applied from an empty isolated database; tenant isolation and security-definer privilege checks passed; both concurrency scripts passed.
- Restaurant financial settlement regression file `293_restaurant_financial_settlement.test.sql`: **22/22 assertions**.
- Supabase advisor performance review: no performance warnings after duplicate-index cleanup.
- The three restaurant Phase 18 migration filenames now exactly match applied Supabase ledger versions: `20261211124301`, `20261211130045`, and `20261211131308`.
- Live Supabase checks confirmed authenticated-only execution for the five restaurant RPCs, RLS enabled on all seven restaurant tables, and no restaurant orders/refunds retained from tests.

## Release and manual acceptance boundary

- No Vercel deployment or public release was performed.
- A real-device Android/iPhone and desktop browser walkthrough was not performed in this run. The CI build and source/database tests are not a substitute for that visual/interaction check.
- Therefore the restaurant feature's **engineering and database phase is closed**, while final field acceptance on an authorized preview remains a release-gate activity. No production release is implied by this closeout.
