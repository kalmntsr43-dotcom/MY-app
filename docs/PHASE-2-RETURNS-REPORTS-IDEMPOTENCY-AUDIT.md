# Phase 2 — Returns, cancellation, reporting and idempotency audit

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Scope: source inspection only; no runtime behavior changed.
- Database/Supabase changes remain deferred to Phase 9.

## 1. Domain transaction strengths confirmed

The Dexie domain layer already contains meaningful transactional workflows:
- `createSale` and `createPurchase` commit stock, movements, cash/debt and operation log inside Dexie transactions.
- `createPayment` allocates payments across outstanding debts, updates party balance, cash account and cash movement in one transaction.
- Sale/purchase returns, damage, stock count and cancellations have transaction boundaries and audit/stock movement records.
- Several existing tests cover weight/carton conversion, duplicate sale retry, debt allocation, returns and cross-store guards.

This is valuable existing work. The next step is to make the active UI use it through a deliberate adapter, not to rewrite these workflows blindly.

## 2. Idempotency-key consistency is incomplete (P1)

`createPayment` checks that a repeated idempotency key has the same party, party ID and amount before returning the original payment.

Several other commands return the old operation result when the key already exists, without verifying that the new request represents the same operation:
- `createSale`
- `createPurchase`
- `createExpense`
- `createWithdrawal`
- `createSaleReturn`
- `createPurchaseReturn`
- `recordDamage`
- `recordStockCount`
- `openCash`

A reused key with changed inputs can silently return an unrelated earlier result. This is not a double-posting bug, but it can conceal a client retry/key-generation defect and mislead the user about what was saved.

Required direction:
- Define one shared idempotency policy.
- Store a deterministic normalized request fingerprint or compare all relevant command fields.
- Same key + same request returns the original result.
- Same key + different request throws a clear conflict error.
- Add a test for every command family, including a retry with a changed amount/product/quantity.

## 3. Report balances are current balances, not period-end balances (P1 clarification)

In `src/domain/reports.ts`, sales, expenses, returns, damages and cash movements are filtered by the selected date range. Customer and supplier debt totals are instead summed from all currently unsettled debts, without filtering by the report range.

That can be correct if these fields are explicitly labelled “الرصيد الحالي”. It is misleading if shown as “ديون الفترة” or presented as a historical balance for the selected period.

Required direction:
- Label current receivables/payables as current balances independent of report period; OR
- Add historical debt snapshot/reconstruction using debt and payment allocation movements if period-end balances are required.
- Do not silently mix period totals with current outstanding balances.

## 4. Report test coverage is too narrow (P1)

`src/domain/reports.test.ts` currently checks one simple day report and week/month/year date ranges. It does not cover:
- Current debt totals vs selected report period semantics.
- Cancelled sale exclusion.
- Sale return and purchase return effects.
- Owner withdrawals versus operating expenses.
- Cash movement direction and period boundaries.
- Damage loss and profit reconciliation.
- Invalid/custom date range handling.
- Safe-integer overflow protection for aggregated totals.

Add tests before changing report presentation or claiming accounting accuracy.

## 5. Return and cancellation behavior is substantially guarded, but needs edge-case proof

Existing domain logic:
- Rejects return quantities above original sold/purchased quantities.
- Uses cumulative proportional allocation to prevent repeated partial returns from exceeding the original line amount/cost.
- Rejects cancellation when a return or debt settlement already exists.
- Restores stock and reverses cash/debt in transactions.
- Writes audit records for returns, cancellations, damage and stock counts.

Remaining test cases:
- Multiple partial returns with rounding remainders.
- Multiple lines of the same product on one invoice.
- Mixed cash/credit sale return where customer has already paid some of the debt.
- Return after customer has paid another invoice (ensure only the original invoice debt is adjusted).
- Purchase return when stock from that purchase has been partly sold or damaged.
- Cancellation after unrelated stock movements, ensuring historical stock valuation is not distorted.
- Duplicate idempotency key with changed payload.
- Cash shortage must roll back every stock/debt/return mutation.

## 6. Active UI remains the critical integration blocker

The screen in `src/DaftarAlMahallMobile.tsx` continues to use the localStorage-backed legacy data model. Its active checkout, debt payment, supplier account and expense handlers are not calling the Dexie domain commands.

Therefore:
- The domain layer's atomic transaction guarantees do not protect normal user actions in the active screen yet.
- Existing domain tests do not prove that the active application workflows are safe.
- Do not describe the application as transactionally reliable until the active UI is connected and acceptance tests exercise the real command path.

## 7. Next work sequence

1. Introduce a typed application-service boundary between React screens and persistence.
2. Implement shared idempotency fingerprint/conflict semantics in domain commands and tests.
3. Build UI-to-domain mapping tests for product units, custom package prices, discount, partial payment, customer selection and invoice lines.
4. Connect checkout and quick sale to the sale command.
5. Connect customer/supplier payment, purchases, expenses and withdrawals.
6. Connect returns, cancellation, damage and stock count.
7. Reconcile report labels and calculations; expand report tests.
8. Only after these steps, run full tests/build and review the backup/restore and first-run experience.

## 8. Scope and safety

No production data, Supabase project, SQL, RLS, deployment or master branch was changed. This document records source findings only. The final database redesign remains Phase 9.
