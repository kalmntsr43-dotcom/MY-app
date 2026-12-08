# Phase 10.23 — Cancellation retry idempotency

Date: 2026-12-08

## Problem

The original `cancel_sale` and `cancel_purchase` implementations checked whether the source document was still confirmed before checking whether the supplied idempotency key had already completed successfully.

If the server committed a cancellation but the client lost the response, retrying the same event could fail with an "already cancelled" error instead of returning the original result. This is especially important for an offline outbox worker that retries after network interruption.

## Change

Migration `202612080017_cancellation_idempotency_replay.sql`:

- Renames the original transactional implementations to private helper functions:
  - `cancel_sale_once`
  - `cancel_purchase_once`
- Revokes direct execution of those helpers from public, anon, and authenticated roles.
- Reintroduces the public RPC names as security-definer idempotency gates.
- Validates the current member and owner/manager role and validates the input.
- Computes the same request hash as the original implementation.
- Creates or locks the operation request before invoking the original cancellation logic.
- Returns the stored result immediately when the same key and payload already completed.
- Rejects reuse of the same key with a different payload.
- Calls the original transactional implementation only while the request is still processing.

The original stock, cash, debt, supplier/customer balance, document status, and audit mutations remain in the existing transactional helper. The wrapper does not duplicate those accounting writes.

## Verification

The local Supabase CI run on commit `3b7289c6003324f2ca8d0648717c15fc8b458713`:

- Applied all migrations from an empty local database.
- Passed 59 database behavior assertions across three SQL test files.
- Passed application tests and production build.
- Stopped the local Supabase stack successfully.

The cancellation tests verify:

- Cashiers cannot cancel sales.
- A rejected cashier attempt leaves the sale unchanged.
- Owner sale cancellation reverses stock, stock value, customer debt, customer balance, and cash.
- Replaying the same sale cancellation returns the original result without duplicate ledger or audit rows.
- A changed payload under the same idempotency key is rejected.
- Owner purchase cancellation reverses stock, stock value, supplier debt, supplier balance, and cash.
- Replaying the same purchase cancellation returns the original result without duplicate ledger or audit rows.
- A changed purchase cancellation payload under the same key is rejected.

## Remaining limits

- These tests cover the basic successful cancellation path and replay behavior. They do not yet cover cancellation after a return, after a partial debt payment, or with insufficient cash/stock.
- Purchase cancellation deliberately rejects reversal when later stock movements exist; additional tests should lock down that guard and its rollback behavior.
- This remains an isolated local database test. No production Supabase project has been modified.
