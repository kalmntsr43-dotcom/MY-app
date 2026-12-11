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
Live post_payment previously permitted negative cash unconditionally and did not reconcile party debt balance. Added shared private payment core preserving ordinary request hashes, explicitly authorized negative-cash sync route, and safe cash update. The new outbox policy is optional for historical events (defaults to false). CI 48827224719 passed all three jobs (51 SQL files, 734 assertions). Applied on approved live project as migration 20261211164018; exact stored SQL body matches repository 20261211185000. Private core EXECUTE denied to authenticated; explicit sync wrapper EXECUTE denied to anon; zero live payment rows. No live test data inserted.

## Stage 4 checkpoint — 2026-12-11
- Initial close/report fix: full run 48826584979 succeeded, 610 application tests and 722 SQL assertions. No new database migration required for this part.
- Supplier payment guard: full run 48827224719 succeeded, 734 SQL assertions including 12 new assertions for refusal, explicit override, replay, policy conflict, rollback, balance mismatch and private privileges. Live applied and verified.
- Sync-route regression at afdd3e9b: validation run 48827363659 passed 611 app tests, lint and build. Remaining jobs at checkpoint: browser-stage3=in_progress, database-integration=in_progress, validate=success.
- Existing screen commands do not offer a negative-cash confirmation for expenses or supplier payments; no new UI toggle introduced. Old queued payment events without a policy flag default to strict cash protection; do not infer authorization from balance alone. Pending explicit expense parity, local payment replay policy identity, dedicated concurrent supplier-payment cash tests, period and cancellation reporting, statement and payroll audits. Stage 4 remains open. No Vercel deployment.

## Expense/cash policy follow-up
Expense local explicit deficit policy was not sent to the server; existing post_expense denied every deficit. Add a shared private core and explicit sync route, retaining ordinary request hashes and owner/manager authorization. Persist cash policy on new operation logs for local expense/withdrawal/supplier payment replay. Legacy logs without policy default to false; never infer authorization from balances. Both existing cash adjustment RPCs gain safe integer bounds without changing their signatures or hashes. No UI override added. Applied only after isolated migration and SQL behavior gates passed; live migration 20261211164656 matches repo SQL exactly; private core and anonymous execution denied, no live test records.

## Historical cash reporting follow-up
Reports already separated operating inflow/outflow from opening capital but showed only the current running balance. Add date-bounded ledger balances before period start, opening entries within period and period end, with explicit current-vs-ledger reconciliation warning in screen and CSV. Historical values use actual ledger movements, not inferred cash amounts. A mismatch is surfaced, not auto-corrected; no history rewritten. Tests cover later movements, other stores, opening capital and mismatched balance. Invoice reversal dates and historical debt reconstruction remain pending.

## Verified Stage 4 checkpoint — expense policy and dated cash reporting
- Code baseline eaf656f4; CI 48828547087: browser-stage3=success, validate=success, database-integration=success. 65 application files / 615 tests, 52 SQL files / 749 assertions; lint/build and existing concurrency checks passed. Initial SQL CASE expression parsing failure corrected before live application.
- Repo migration 20261211186000_stage4_expense_cash_policy.sql applied to approved Supabase as 20261211164656; exact stored SQL body confirmed, private core denied to authenticated and explicit sync wrapper denied to anon. No production fixtures or data modifications other than schema migration.
- Read-only live ledger audit before migration: zero cash balance mismatches, zero unsafe balances, zero expense/payment rows. Historical reports now expose beginning/end period balances and reconciliation warning rather than silently correcting records.
- Remaining: historical invoice cancellation accounting (sales/purchases have no explicit cancellation date field; authoritative reversal movements must be reconciled), debt payment chronology and statements, profit and payroll accuracy, dedicated finance concurrency/browser coverage. Existing UI does not expose negative cash confirmation; no override control introduced. Stage 4 is open; no deployment.

## Dated invoice reversal reporting
Use existing stock/cash cancellation movements and local audit records to derive a single business date for cancelled invoices. Post the original invoice to its original period and reverse invoice amounts, original economic costs and product quantities in the cancellation period. No synthetic records persisted; report-only reversal projections reuse existing aggregation. Missing/conflicting dates warn and omit affected invoices instead of using updatedAt. Restaurant reversal revenue stays outside estimated inventory profit. Tests cover credit-only cancellations, cross-period net totals, missing evidence, and restaurant cancellations. No schema changes for this report improvement. Full CI 48829261665 passed (617 application tests).

## Supplier statements
Existing supplier statement omitted opening debt and cancelled purchase history, and inferred credit returns from today's balances. Use the actual purchase-return cash movement to split refund from credit reversal, include opening debts and dated cancellations, reconcile running balance with debt and party totals, and block printing/sharing inconsistent statements. Customer statement headings now distinguish original and remaining debt. All debt screen tables read together in one transaction. Missing/inconsistent history warns rather than inventing a balancing entry. Full CI 48829970004 passed including allocation validation.

## Payroll precision and report snapshot
Existing accrual/reversal/payments distinction retained. Replace floating-point intermediate wage calculation with exact BigInt half-up arithmetic; reject duplicate/unsafe payroll rows before reporting. For authorized local owners, read payroll ledger inside the same report transaction; linked employee bundle remains a separate cloud read and unavailable payroll remains null, not zero. Tests cover large proportional amount, overflow and local payroll availability. Full CI 48829970004 passed (620 application tests).

## Debt chronology and concurrent supplier payment
Preserve aggregate balance reconciliation against all debts, but allocate only debts existing on payment business date. Private cloud payment core rejects future-debt allocations after completed replay check. Existing request hashes and permissions unchanged. Reuse the current CI transaction race harness to exercise two supplier payments competing for cash, checking rejection leaves debt/party/allocation/cash/request untouched. Full CI 48830240719 passed (621 app tests, 751 SQL assertions); live 20261211165615 installed, exact stored SQL body matches, private execution denied.

## Finance browser acceptance
Extend the existing phone-sized Chromium fixture and journey with the actual cash, debt and report screens: expense double click, withdrawal, customer and supplier settlement, supplier opening balance, CSV download, exact day close and rejected post-close expense. Test-only fixture; no production data or UI routes added. Full CI 48830684886 passed after correcting ambiguous browser amount locator.

## Closed ledger prefix policy
Engineering decision: a dated close certifies cash through its business date; later backdating would invalidate that certificate. Reuse the existing local and cloud day-close guards to reject new postings on or before any later close, not just exact same date. Keep completed replays, original close values and later-date transactions. Employee cash movements use the same local guard inside their write transaction; payroll accrual itself does not change cash. SQL and local regression tests cover earlier rejection and later allowed posting. Existing data not rewritten. SQL and app gates passed in 48830912734; live 20261211165936 installed, exact SQL body verified, direct authenticated execution denied.

## Checkpoint — historical reversals, statements, payroll and ledger prefix
- Baseline 8c3d948d. App 66 files / 623 tests; lint and production build passed. Clean SQL 52 files / 754 assertions passed; dedicated concurrent supplier payment test passed. Latest CI 48830912734 status at checkpoint: validate=success, browser-stage3=in_progress, database-integration=success. Finance screen browser journey passed at 55fbaec0 (48830684886) after test selector disambiguation.
- Live migrations 20261211165615 and 20261211165936 exactly match repo migration SQL, no direct private/trigger execute grants. Read-only live audit before prefix migration found zero cash, customer, supplier or historical close reconciliation mismatches. No live fixtures or Vercel deployment.
- Remaining acceptance: report as-of-date debt reconstruction (current debts remain labelled current); linked payroll snapshot consistency and availability; final schema/permission comparison and comprehensive regression on final baseline. Legacy cancellations with missing/conflicting business dates cannot be reconstructed safely and are flagged. Negative cash overrides remain domain/API-only, not newly exposed in UI. Stage 4 remains open pending these scoped gates. Physical device and release acceptance remain Stage 10.

## Final historical debt and linked payroll gates
Historical debt uses original debt rows, dated allocations, exact cash/credit refund splits and dated cancellations; each debt and party must reconcile to current stored balances before a historical amount is reported. Missing or ambiguous records produce null separately for each party type, not a fabricated zero. Existing current debt fields unchanged; UI and CSV distinguish historical/current. Linked payroll is compared with synchronized local entries (including canonical mappings and reversal links) inside the financial read transaction; mismatching/missing cursor yields unavailable adjusted profit, not mixed revisions. Local snapshot is not a claim of real-time cloud freshness. No schema change required. CI pending.

Additional final regressions: credit-only invoice cancellation across dates, canonical linked payroll mapping and reversal identity, and visible historical balances in the existing finance browser journey. The schema diagnostic now includes the two private financial cores, not just public signatures. No production code or migration changed in this evidence-only follow-up.
