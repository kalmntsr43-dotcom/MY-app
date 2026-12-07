# Phase 2 — Transaction workflow findings (inspection pass 3)

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Status: confirmed findings; no remediation applied in this pass.
- Database rebuild remains deferred to Phase 9.

## A. POS checkout is not one atomic business operation (P0)

In `src/DaftarAlMahallMobile.tsx`, `handleCompleteSale`:
- Validates cart and stock in the React handler.
- Decrements product stock through `setProducts`.
- Adds customer debt through a separate `setCustomers`.
- Creates an invoice through a separate `setInvoices`.
- Clears the cart and resets payment UI state afterward.

These updates are separate UI state changes, not one transaction. If a failure or interruption occurs between persistence updates, the invoice, stock and customer balance can disagree. There is also no operation idempotency key in this active handler. Invoice IDs use a random four-digit suffix, which is not a robust unique identifier.

Required direction:
- Build a typed checkout command that validates and computes the complete sale result before committing.
- Commit invoice, stock movement, customer debt movement and cash/payment movement as one atomic application operation in the selected persistence adapter.
- Use a stable unique operation/idempotency key and preserve the original invoice ID for retries.
- UI should display success only after the operation returns a committed result.

## B. Quick sale and full checkout are separate write paths (P0)

The quick-sale handler and full checkout each perform their own stock checks/decrements and invoice creation. This duplicates important business logic and risks divergent behavior.

Required direction:
- Both flows must call the same sale command with different input construction only.
- Quick sale must not directly decrement stock or create a separate ledger path.
- Acceptance tests must prove that quick sale and cart checkout produce equivalent stock, cash, debt, cost and profit effects for equivalent inputs.

## C. Customer debt collection updates balance but not the canonical cash ledger (P0)

In the active debt movement handler:
- A customer payment reduces `balanceYer` and prepends a customer movement.
- It increments `debtCollectionsYer`.
- The handler does not create a corresponding canonical cash movement/account transaction in this code path.

Required direction:
- Customer payment must be one transaction that allocates payment to outstanding debt, reduces debt balance, and records the selected cash/payment channel movement.
- Reconcile cash totals from movements rather than relying on a separate aggregate counter.
- Test partial payments, full settlement, overpayment rejection, retries and different payment channels.

## D. Supplier bill records are not stock purchases (P0)

The active supplier bill handler records supplier name, merchant, amount taken, paid amount and remaining supplier debt. It does not contain product lines, update product stock, record stock movements or create purchase-cost records.

Required direction:
- Clearly distinguish a supplier account note/financial balance from a goods purchase invoice.
- A stock purchase must include product lines, unit conversion, quantities, actual line cost, payment allocation and supplier debt in one operation.
- Supplier payments must reduce the supplier's payable balance and create the matching cash-out movement.
- Do not infer inventory quantity from supplier financial totals.

## E. Supplier account update overwrites historical context (P1)

The active supplier update handler changes the original supplier bill's totals and replaces `createdAt` with the current time. This loses the distinction between the original bill and subsequent supply/payment events.

Required direction:
- Preserve the original bill as immutable history.
- Record each additional supply, payment, adjustment or reversal as a separate dated movement referencing the original account/document.

## F. Active expenses are locally recorded, not tied to cash balance transactionally (P0)

The active expense handler appends an expense record. It does not update a single canonical cash account and movement ledger in the same operation. The domain `createExpense` does implement a Dexie transaction, but this is not the active screen persistence path.

Required direction:
- Expense creation must save the expense and matching cash-out movement atomically.
- Distinguish operating expense from owner withdrawal in reports and profit calculations.
- Cancellation must reverse the financial effect while preserving the original record and reason.

## G. Backup/restore and first-run remain cross-cutting P1

As already recorded in the previous inspection:
- Demo fixtures are loaded on empty/malformed state.
- Backup import checks selected top-level and entity fields but needs complete nested validation.
- A round-trip restore test must prove that sales, invoice lines, balances, stock, void status, settings and IDs remain consistent.

## H. Phase 2 acceptance tests required

1. Cash sale and credit sale: invoice, stock, cost, cash and debt reconcile.
2. Partial and full customer debt collection: balance and cash ledger reconcile.
3. Supplier goods purchase: stock, cost, supplier payable and cash reconcile.
4. Supplier payment: payable and cash-out reconcile.
5. Operating expense and owner withdrawal: cash decreases; only operating expense affects operating profit.
6. Sale return and cancellation: original references, stock, cash/refund and debt are reversed exactly once.
7. Purchase return and cancellation: stock, supplier payable and cash are reversed exactly once.
8. Retry after simulated interruption: no duplicate invoice, payment, stock or ledger movement.
9. Duplicate taps: one business operation only.
10. Backup export/import round trip and malformed nested payload rejection.

## I. Next implementation order

1. Introduce a UI-independent application service contract for sale, payment, purchase and expense commands.
2. Add pure tests for input validation, totals, debt allocation and cost allocation.
3. Route active checkout and quick sale through one sale command.
4. Route customer debt payment through a payment command with cash movement.
5. Replace supplier bill mutation with immutable supplier account movements and a separate goods purchase workflow.
6. Route expense/withdrawal through distinct commands.
7. Add failure/retry acceptance tests before wiring further screens.

## Scope boundary

This pass only inspected source and added this report. It did not modify runtime behavior, the live database, Supabase, deployment, or master. No database schema, SQL or RLS work was performed.
