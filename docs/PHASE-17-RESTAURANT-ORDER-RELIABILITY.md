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

## Permission review still required

The current menu-save RPC checks store membership, not a manager/owner-only role. The UI also exposes menu management to every member who can open the restaurant screen. This is a real permission-policy decision; it has not been changed in this phase because changing staff permissions can affect live restaurant operations. Review the desired role matrix before tightening it.

## Data safety

The production restaurant tables were empty at the pre-change check. Migration `20261211115956_phase17_restaurant_order_replay_guards.sql` was applied after the full isolated database workflow passed. A rollback-only production smoke test confirmed exact order replay, changed-payload rejection, server-priced add-on snapshots, status replay, and single-row persistence. The smoke test rolled back all synthetic records; no restaurant business rows were retained.
