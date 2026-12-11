# Phase 15 — Employee Cloud Payroll

Status: **IMPLEMENTED AND APPLIED TO PRODUCTION — REAL-DEVICE DEPLOYMENT CHECK PENDING**

## What is now implemented

The employee module uses a dedicated owner/manager cloud API instead of the generic store change feed. This is intentional: generic snapshots and incremental changes are available to cashier roles, while employee pay terms and payroll must remain private.

- Four production tables: `employees`, `employee_pay_terms`, `employee_work_entries`, `employee_ledger_entries`.
- Server-side RPCs for employee creation/status, pay-term creation, work recording/approval, payroll movements, bundle download, and reversal.
- Work approval calculates wages on the server from the effective pay term; the client cannot supply the earned wage.
- Employee payment, advance issue, advance repayment, and their reversals update the cash account, cash movement, employee ledger, and audit log in one database transaction.
- Idempotency keys protect employee creation, work recording, approval, cash payments, adjustments, and reversal retries.
- Cash movement type constraints and UI labels include employee payroll transactions.
- Employee records are excluded from the cashier-visible generic sync feed. Linked devices fetch the dedicated employee bundle on entry, on focus, on manual refresh, and every 30 seconds while the screen is open.
- Newly restored or remotely updated stores retain their linked status so the employee screen selects the cloud workflow.
- Existing local-only employee records are not deleted or silently uploaded. The screen warns when it detects records on this device that are absent from the cloud.

## Production verification

Project: `yazhaltlreodwbyeclus` (`daftar-al-mahall`).

Applied migrations:
- `phase15_employee_cloud_rpc`
- `phase15_employee_cloud_hardening`

Verified in production:
- All four employee tables and the dedicated RPCs exist.
- RLS is enabled on all four tables.
- Anonymous users cannot read employee tables or execute the employee bundle RPC.
- Authenticated clients cannot directly insert/update employee rows or insert ledger rows.
- The employee RLS helper is SECURITY INVOKER; the reversal trigger has a fixed search path.
- Eight supporting employee foreign-key indexes exist.
- Employee tables currently contain zero records; no test or sample employee data was inserted into production.

The SECURITY DEFINER RPCs intentionally remain executable by authenticated users because they are the server API. Each checks the signed-in user and verifies owner/manager membership before accessing employee data or writing ledger/cash rows.

## Automated verification

The latest completed GitHub quality run passed:
- frontend tests;
- lint;
- production bundle build;
- fresh-database migration application;
- SECURITY DEFINER privilege checks;
- employee authorization and payroll pgTAP tests;
- employee wage calculation and idempotent approval;
- atomic cash payout, retry deduplication, and cash reversal;
- existing cloud-link and product-variant concurrency suites.

The SQL migration was also tested in a rolled-back transaction against the production project before application.

## Operating boundaries for the phone test

- Employee data operations require an internet connection. There is no offline employee-write queue yet.
- The dedicated bundle refreshes while the employee screen is open and when the app returns to the foreground; it is not a WebSocket realtime subscription.
- Old local employee rows are preserved but are not automatically migrated to the cloud.
- Employee wages are stored in the employee ledger; integration into every profit/reporting view is a separate accounting/reporting task.

## Deployment blocker

The latest `master` source passed automated validation, but Vercel rejected the deployment with: **“Deployment rate limited — retry in 24 hours.”** Therefore the latest code has not yet been confirmed live on the phone URL. Recheck the Vercel deployment after the rate-limit window before beginning the real-device test.
