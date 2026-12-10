# F14-73 — Employee snapshot hydration and incremental feed application

**Status: CLIENT READ/APPLY SUPPORT COMPLETE / SERVER WRITES AND CLOUD ACTIVATION NOT IMPLEMENTED**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**HEAD:** `446b63b9b12aebacd60dd3068f15b7c04bd62fe9`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Implemented client support

The client now recognizes the four employee cloud entity types:
- `employee`
- `employeePayTerm`
- `employeeWorkEntry`
- `employeeLedgerEntry`

The entity types are included in the local sync identity type, the change-feed parser allowlist, the incremental apply table map, and the transaction's Dexie table set.

## 2. Snapshot restore

`src/data/storeHydration.ts` now:
- parses and restores all four employee collections;
- creates identity mappings for each employee entity on a new device;
- includes employee tables in the same atomic hydration transaction;
- checks existing local employee rows before restore, preventing overwrite of local data;
- validates same-store employee/pay-term/work/ledger references;
- validates effective pay-term dates, prevents overlapping pay-term ranges, and checks work dates against the effective term;
- checks approved/reversed work against its wage-accrual ledger row;
- checks ledger movement deltas, reversal amount parity, inverse signed deltas, same-employee linkage, reason, and one-reversal-per-original constraints;
- saves the snapshot cursor only in the transaction that writes the restored rows.

The cloud column `reversed_by_ledger_entry_id` is normalized to the existing local `reversedByEntryId` property. This avoids reusing the incompatible Phase 6 foreign-key design that pointed the field back to the work-entry table.

## 3. Incremental feed apply

`src/data/applyStoreChanges.ts` now:
- routes the four employee entity types to their Dexie tables;
- creates and resolves stable identity mappings before applying any row in a revision;
- normalizes employee, pay-term, work-entry, ledger, and reversal references to device-local IDs;
- validates parent ownership, effective pay terms, work approval/accrual consistency, ledger deltas, and reversal integrity before writing;
- applies all rows and the new cursor in one Dexie transaction;
- rejects missing or cross-employee references without moving the cursor.

The validation path also covers revisions containing non-employee entities without incorrectly requiring a `store_id` field on the store definition itself.

## 4. Tests added

Snapshot tests cover:
- restoring all four employee tables and identity mappings;
- rejecting an orphan pay-term reference before any local write;
- rejecting a wage accrual linked to a missing work entry;
- restoring a reversed work entry using `reversed_by_ledger_entry_id` and the corresponding reversal ledger entry.

Incremental feed tests cover:
- applying employee, pay-term, work, and accrual rows when they arrive in reverse dependency order;
- rejecting an unknown work-entry reference without cursor advancement;
- rejecting a work entry whose employee differs from the employee on its pay term;
- mapping a later reversal event into the local work-entry reversal pointer.

## 5. CI evidence

GitHub Actions run `48592380222` for commit `446b63b9b12aebacd60dd3068f15b7c04bd62fe9`:
- validate job: **success**;
- 46 test files passed;
- 405 tests passed;
- lint: 44 existing warnings, 0 errors;
- production TypeScript/Vite/PWA build: success.

The separate `database-integration` job was still running at the time of this report. Do not describe the complete workflow as green until that job completes.

## 6. Explicit non-claims and safety boundary

This phase only implements client-side snapshot hydration and incremental feed application. It does not implement employee Outbox producers, employee RPC dispatch, server tables, database triggers, or server-side idempotency. It therefore does **not** make employee data cloud-synchronized and does not enable employee cloud sync.

No SQL was executed or applied. No production schema or business data was changed. No Supabase development branch was created. No merge, master update, or deployment occurred.

**Disposition: F14-73 CLIENT SNAPSHOT/FEED SUPPORT COMPLETE / SERVER EMPLOYEE SYNC STILL HELD.**
