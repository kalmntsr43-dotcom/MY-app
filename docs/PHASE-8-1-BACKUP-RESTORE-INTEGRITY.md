# Phase 8.1 — Backup and restore integrity

Status: implementation completed; latest UI safeguards are awaiting CI verification on the development branch.

## Findings addressed

The previous backup validator checked several invoice and party references, but did not ensure every record belonged to a store included in the backup. It also did not validate all operational ledger references. That left a gap where orphaned or cross-store records could pass validation and be imported.

## Changes

- Backup export now reads all included tables within one Dexie readonly transaction, reducing the chance of producing a mixed-time snapshot while operations are being committed.
- Every row in every exported table must belong to a store included in the backup; store identity fields must agree.
- Validate references for operation logs, cash movements, stock movements, and audit records against their expected source tables and the same store.
- Enforce one cash account per store in a backup.
- Validate debt amount/state consistency.
- Validate payment allocations: same party and store as the payment/debt, positive safe integer amounts, non-negative allocation order, no duplicate payment/debt pair, and exact reconciliation of each payment total.
- Existing validation of invoices, customers, suppliers, products, returns, and suspended carts remains in place.
- All validation runs before import clears or writes any live table; import remains a single read-write transaction.
- Restore UI rejects empty, non-JSON and files larger than 25 MB before parsing.
- Restore preview displays the included shop names and total record count, and explicitly warns that confirmation replaces data for every local shop on this device.
- After restore, the previously selected shop is reselected when it exists in the backup; otherwise the first completed shop is selected.

## Automated coverage

Added tests for:
- Orphaned store ownership.
- Cash movement references to missing invoices.
- Operation log references to missing invoices.
- Stock movement and audit references to missing records.
- Payment allocation totals that do not match the receipt.

## Verification

Commit: `1f9e018e399576a40aca39ce60aa603e0985fbb3`.

GitHub Actions for that exact commit completed successfully:
- Install dependencies: success
- Automated tests: success
- Production build: success

## Remaining Phase 8 work

This closes the backup/restore integrity slice only. The wider review still needs end-to-end business journey checks, screen-level consistency review, browser/mobile acceptance checks, and explicit hardware testing. This phase does not certify the live Supabase design or server-side multi-user concurrency; those remain in the database phase.
