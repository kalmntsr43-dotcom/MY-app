# Phase 8.2 — Integrated merchant journey

Status: automated end-to-end domain journey added and verified on the development branch.

## Scenario exercised

A single store completes a connected business day:

1. Open the cash register with an opening balance.
2. Purchase stock with a mixed cash/credit supplier payment.
3. Make a mixed cash/credit sale to a customer.
4. Collect part of the customer debt.
5. Pay part of the supplier debt.
6. Return purchased stock and apply the return against the supplier's outstanding balance.
7. Return sold stock and apply the refund against the customer's outstanding balance.
8. Record damaged stock.
9. Record an operating expense.
10. Record a personal cash withdrawal.
11. Reconcile the final stock, cash, customer/supplier balances, movement ledgers, and financial report.

## Expected reconciliation for the scenario

- Stock: 5 units, carrying value 500 YER.
- Stock movement totals: +5 units and +500 YER.
- Cash balance: 9,725 YER.
- Cash movement net total: 9,725 YER.
- Customer balance/debt remaining: 100 YER.
- Supplier balance/debt remaining: 200 YER.
- Gross sales: 800 YER.
- Sales returns: 200 YER.
- Net sales: 600 YER.
- Cost of goods sold after sales return: 300 YER.
- Expenses: 50 YER.
- Damage cost: 100 YER.
- Net profit: 150 YER.
- Period cash inflows: 500 YER.
- Period cash outflows: 775 YER.

## Additional assertions

- Repeating the same sale and customer payment with the original idempotency keys returns the original records and does not duplicate them.
- Every cash movement and stock movement resolves to a record belonging to the same store.
- Sale, payment, and return record counts remain consistent after retries.

## Verification

Commit: `9dfa069dec568de2170500e0585337c29ce1c04d`.

GitHub Actions for that exact commit completed successfully:
- Install dependencies: success
- Automated tests: success
- Production build: success

## Scope and limitations

This is an automated domain integration test using the local IndexedDB implementation and fake IndexedDB test environment. It does not replace browser/device acceptance testing, real shop pilot testing, or server-side concurrent transaction tests in the Supabase/Postgres phase.
