# Phase 17 — restaurant order reliability and add-on selection

Status: **IMPLEMENTED ON MASTER / ISOLATED DATABASE VERIFICATION IN PROGRESS**

## Restaurant order entry

- Selecting a portion now opens an add-on selector when that menu item has active add-ons.
- Add-ons are optional and display their current YER prices; free add-ons are labeled explicitly.
- Confirming the selection stores immutable label/price snapshots in the cart line and calculates the line total from the portion plus selected add-ons.
- Items without add-ons continue to enter the cart immediately with one tap.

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

## Data safety

The production restaurant tables were empty at the pre-change check. The migration is additive and does not delete, rewrite, or backfill existing orders. It must pass the isolated migration/test workflow before application to the connected Supabase project.
