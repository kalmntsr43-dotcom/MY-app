# Stage 4 — Accounts, finance, cash and profitability
- Status: IN PROGRESS; Stage 3 scoped engineering acceptance closed at 8b8b5b40 (CI 48825687492).
- Baseline master: 8b8b5b40560578935b1a63cbc2663bb6d55bad12.
- No new branches, no Vercel deployment, no live test records. Reuse existing domain operations, screens, RPCs and ledger schemas.

## Existing implementation — do not rebuild
Verified on master: CashScreen, DebtScreen, ReportsScreen, reports.ts, closing.ts, operations.ts, contacts.ts, employeeLedger.ts, reportCsv.ts; tests reports.test.ts, closing.test.ts, debt.test.ts, financialConcurrency.test.ts, ledgerReconciliation.test.ts and existing SQL behavior tests. Existing customer/supplier opening balances, debt allocations and payments, expense and withdrawal, cash account and day close, cash flow, net inventory sales and returns, category/variant profitability, supplier price analysis, employee payroll calculation, PDF account statement and CSV export are implementation starting points, not new features. Live RPC names confirm cash opening, withdrawal policy, expense, payment, opening debt and day-close wrappers already exist. Stage 3 explicit negative-cash refund and reconciliation are not to be duplicated.

## Work packages
1. Cash/account posting and closing: safe signed balances, atomic day-close and replay, explicit negative-cash authorization and cloud parity.
2. Debts and contacts: allocation chronology, outstanding and party balances, cash effects, roles, opening debt and historical statements.
3. Reports: consistent snapshot reads, period cutoff and cancellations, unknown costs and restaurant exclusions, payroll, stock value, current versus historical balances, exact arithmetic.
4. UI and sync: existing screens, durable intents, recoverable failures, signed cash, roles and exports; browser/offline flows.
5. Engineering acceptance: regression, full app/lint/build, clean SQL and concurrency, targeted live verification and checkpoint. Physical device and release deferred.

## Initial fixes
- Report rejected valid explicitly authorized negative cash balances; preserve signed safe integer balances without relaxing positive amount rules.
- Report tables previously read independently; wrap computation in one read-only IndexedDB transaction. Caller-provided payroll remains separate.
- Expense, withdrawal and payment checked close outside the write transaction and before completed replay. Move check inside after replay; include dayCloses. Also guard opening cash. Add close-first/expense-first, replay and signed-report tests.
- Remaining observed gap: allowNegativeCash for expense and supplier payment absent from sync payload; audit UI intent and roles before aligning. Historical cancellation period accounting and backdating across earlier closed dates require explicit policy and tests. No cloud migration for this initial local fix: Stage 3 already guards cash movement inserts by date.

## Supplier payment audit
Live post_payment previously permitted negative cash unconditionally and did not reconcile party debt balance. Added shared private payment core preserving ordinary request hashes, explicitly authorized negative-cash sync route, and safe cash update. The new outbox policy is optional for historical events (defaults to false). CI and live application pending.
