# Phase 10.24 — Return settlement integration tests

Date: 2026-12-08

## Purpose

Exercise sale returns, credit returns, and mixed purchase returns against the local Supabase database. The tests specifically protect the settlement order used by the current RPC implementation: reduce outstanding party debt first, then refund any remaining amount in cash.

## Verified behavior

### Sale return

- Create a sale with a cash-paid portion and an outstanding customer-credit portion.
- Apply a credit return first; it reduces the outstanding customer debt and customer balance.
- Apply a cash-mode return after the debt has been cleared; the remaining return amount is refunded from cash.
- Both return paths restore inventory quantity and the recorded sale cost.
- Cash and credit return requests are idempotent and do not duplicate return rows.
- Cash movements are recorded only for the cash refund.
- Sale, return, stock, cash, and audit records remain consistent.
- Return quantity cannot exceed the remaining sold quantity.

### Mixed purchase return

- Create a purchase with both cash-paid and credit-paid portions.
- Return a quantity whose total value exceeds the outstanding supplier debt.
- Apply the remaining supplier debt first, then refund the difference in cash.
- Update supplier balance, supplier debt, cash balance, product quantity, and stock value consistently.
- Replaying the same return request returns the original return without duplication.
- Return quantity cannot exceed the remaining purchased quantity.

## Settlement interpretation

For the tested sale path, a cash-mode return is not guaranteed to be an immediate cash refund: the RPC first offsets outstanding customer debt, and refunds the remainder in cash. Therefore, the test applies the credit return before the cash refund when validating both portions of a mixed-settlement sale.

For mixed purchase returns, the tested behavior similarly reduces outstanding supplier debt first and refunds the remaining amount in cash.

This is the current server-side accounting rule and should remain aligned with the local domain operations. Any future change to settlement priority must update both local operations and RPC integration tests together.

## CI result

On commit `e826f50c23f5384770b80b1ab3af48d9399d7270`:

- All migrations applied from an empty local Supabase database.
- Application tests passed.
- Production bundle build passed.
- Four database test files passed with 93 assertions total.
- Local Supabase stopped successfully.

## Remaining limits

- These tests cover representative sale cash/credit returns and a mixed supplier purchase return. They do not exhaustively cover all settlement permutations, partial payments before return, multiple prior returns with fractional unit allocations, or concurrent return requests.
- Two-device synchronization and full outbox-to-RPC end-to-end behavior remain separate work.
- No production Supabase project has been modified.
