# Employee Cloud Sync — Integration Gate

Status: **NOT RELEASED / NOT APPLIED TO PRODUCTION**

This document records the verified integration boundary for employee cloud sync on `master`.
It is deliberately not a claim that employee cloud sync is implemented.

## Verified client-side foundation

- Employee, pay-term, work-entry and ledger domain records already exist in `src/domain/types.ts`.
- Dexie already has the four employee tables.
- `StoreChangeEntityType`, `SUPPORTED_STORE_CHANGE_ENTITY_TYPES`, `applyStoreChanges.ts` and `storeHydration.ts` already recognize the four employee record types.
- Local payroll calculations, idempotency and reversal behavior exist in `src/domain/employeeLedger.ts`; local tests exist in `src/domain/employeeLedger.test.ts`.
- The old migration `202612090014_phase6_employee_payroll_ledger.sql` creates the four tables, but explicitly withholds trusted payroll write workflows and does not integrate the cloud change feed or snapshots.

## Verified production blockers

The production project currently has no employee tables and no employee-specific RPC workflow.

The existing production sync infrastructure also does not accept employee entities:
- `sync_entity_mappings.entity_type` check constraint does not include `employee`, `employeePayTerm`, `employeeWorkEntry`, or `employeeLedgerEntry`.
- `sync_event_receipts.entity_type` check constraint does not include employee entities.
- `capture_store_sync_change()` has no employee table branches.
- The production snapshot function does not select employee rows.
- The production change-feed function and its client parser require every returned revision to contain at least one change and require consecutive revisions.

## Critical authorization constraint

Employee pay agreements and ledger rows contain salary and payment information. The current generic snapshot/read flow is available to store members, including cashier roles. Simply adding employee rows to the existing generic snapshot or change feed would disclose payroll data or create empty revisions when filtering employee changes for cashiers.

Therefore employee data must use an owner/manager-authorized path, or the generic sync protocol must be redesigned end-to-end with explicit redacted/skip-revision semantics. A SQL-only filter is not safe because the current client rejects revision gaps and empty transactions.

## Required release architecture

1. Keep employee master data and pay terms restricted to owner/manager.
2. Keep work-entry approval and all ledger writes server-authoritative; never trust a client-supplied wage amount or `approvedBy`.
3. Use idempotent RPC commands for:
   - employee create/update;
   - pay-term create/close;
   - work-entry draft and approval (server calculates wage from the effective pay term);
   - payroll payment/advance and append-only reversal.
4. For cash payments and advances, write the cash movement and employee ledger entry in one database transaction, validate available cash under row lock, and reject replay with a mismatched request hash.
5. Write audit rows for approval, payment, advance, deduction and reversal.
6. Add a dedicated owner/manager employee download path (or redesign the generic sync protocol); do not leak payroll through cashier snapshots/change feeds.
7. Add local outbox event schemas, dependencies, worker dispatch, remote ID mapping, and atomic local hydration only after the RPC contracts are stable.
8. Test duplicate requests, changed-payload replay, cross-store access, cashier denial, concurrent balance changes, approval wage calculation, cash atomicity, reversal uniqueness, and two-device convergence.

## Release gate

Do not apply a production migration or enable employee cloud UI until all of the following are demonstrated against a disposable database matching production schema:
- migrations apply cleanly;
- RPC authorization and idempotency tests pass;
- cash and payroll ledger remain atomic;
- snapshots and incremental sync restore all authorized employee data;
- cashier cannot read salary or payroll data;
- the client can resume after interruption without duplicate payroll or cash movements.

No production data is deleted or rewritten by this gate document.
