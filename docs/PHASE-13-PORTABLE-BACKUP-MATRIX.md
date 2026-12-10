# Phase 13 — Portable backup, restore, and device transfer

## Scope and safety boundary

This work is isolated to `feature/phase-13-backup-restore-2026-12-10`, based on master
`6fb9c4a05ec6709485b6fbd39ad181248fc30252`.

- No Dexie schema migration or database deletion/recreation is introduced.
- No SQL, Supabase, production data, master, or Vercel changes are part of this work.
- The legacy `src/domain/backup.ts` schemaVersion 2 remains available and unchanged.
- The new `src/data/portableBackup.ts` format is a separate, versioned whole-device format.
- Restore is fail-closed: it is permitted only when every Dexie table is empty. It never clears, merges, or overwrites an existing local database.
- The export captures the durable Outbox, entity mappings, and cursors as-is. Pending and conflict events are not discarded. A processing lease is preserved as part of the row; normal lease expiry/recovery remains the sync worker's responsibility.

## Dexie schema history (versions 1–8)

The current `ShopDatabase` declares these version steps:

| Dexie version | Schema change |
|---|---|
| 1 | Initial database version; no separate v1 store declaration is present in current source history. |
| 2 | Core shop/business tables and indexes, including sales, purchases, debts, cash, returns, inventory, audit, suspended carts, and day closes. |
| 3 | Adds `syncOutbox` and its store/status/retry/idempotency indexes. |
| 4 | Adds `syncEntityMappings` with unique local and remote entity mapping indexes. |
| 5 | Revises mapping indexes to include explicit `localId` and `remoteId` indexes while retaining per-store uniqueness. |
| 6 | Adds `syncCursors`, keyed by `storeId`. |
| 7 | Adds `productVariants`. |
| 8 | Adds `employees`, `employeePayTerms`, `employeeWorkEntries`, and `employeeLedgerEntries`. |

Version 2's declared business tables are not the complete current database. The current
Dexie schema has 29 tables, all represented in the portable format.

## Complete table coverage

| Table | Portable export | Portable restore | Primary key |
|---|---:|---:|---|
| stores | Yes | Yes | id |
| products | Yes | Yes | id |
| productVariants | Yes | Yes | id |
| customers | Yes | Yes | id |
| suppliers | Yes | Yes | id |
| sales | Yes | Yes | id |
| purchases | Yes | Yes | id |
| debts | Yes | Yes | id |
| payments | Yes | Yes | id |
| paymentAllocations | Yes | Yes | id |
| cashAccounts | Yes | Yes | id |
| cashMovements | Yes | Yes | id |
| expenses | Yes | Yes | id |
| operations | Yes | Yes | id |
| saleReturns | Yes | Yes | id |
| purchaseReturns | Yes | Yes | id |
| damages | Yes | Yes | id |
| audits | Yes | Yes | id |
| suspendedCarts | Yes | Yes | id |
| stockMovements | Yes | Yes | id |
| stockCounts | Yes | Yes | id |
| dayCloses | Yes | Yes | id |
| employees | Yes | Yes | id |
| employeePayTerms | Yes | Yes | id |
| employeeWorkEntries | Yes | Yes | id |
| employeeLedgerEntries | Yes | Yes | id |
| syncOutbox | Yes | Yes | id |
| syncEntityMappings | Yes | Yes | id |
| syncCursors | Yes | Yes | storeId |

## New portable format

- Format marker: `portable-device-backup`
- Application marker: `daftar-al-mahall`
- Independent format version: `schemaVersion: 1`
- `tableCounts` records the row count for every required table.
- Validation rejects missing/extra tables, count mismatches, invalid primary keys, duplicate primary keys, missing store ownership, invalid Outbox state/payload/idempotency keys, duplicate per-store idempotency keys, invalid/duplicate entity mappings, and invalid cursor revisions.
- JSON parsing errors are surfaced before database writes.
- Export reads all 29 tables in one Dexie read transaction.
- Restore validates first, then checks that every table is empty and writes all rows in one read-write transaction spanning all 29 tables. A failed write aborts the transaction.

## Important design choice: no merge into an existing device

This first implementation intentionally does not attempt an automatic merge. Merging a backup with local records while preserving append-only financial history, pending Outbox events, remote identity mappings, and revision cursors requires explicit conflict semantics. Until those semantics are designed, the safe behavior is to refuse restore on a non-empty device and preserve its data unchanged.

The backup retains pending Outbox rows and their original `idempotencyKey` values. This prevents a device transfer from silently losing locally committed work. It does not claim that a remote request is completed merely because it appears in the backup.

## Integration status and remaining work / known limits

The portable API is now exposed through two user-facing paths. Before first run, ShopWorkspace counts every Dexie table and displays PortableRestoreGate only when all 29 tables are empty. The user can restore a validated portable file, continue to the existing first-run wizard, or allow the existing remote-membership snapshot path to proceed. The importer still rechecks emptiness inside the single write transaction, so a database that becomes non-empty after the gate decision is rejected safely. The existing FirstRunWizard and completeFirstRun implementation were not modified.

SettingsScreen now exports the new portable format as the primary backup. The old schemaVersion 2 export and import remain available under an explicit compatibility-only warning; that old format does not include product variants, employees, or sync state and must not be treated as a complete device transfer.


1. Add a user-facing export/download and first-run restore/file-selection flow wired to this portable format. (Implemented on this branch.)
2. Decide how to recover expired `processing` leases on a restored device; the current payload preserves lease fields without rewriting them.
3. Add stronger integrity protection (for example a canonical-content digest) if corruption detection beyond JSON parsing, table counts, keys, and structural validation is required.
4. Expand semantic foreign-key validation to every table and every nested record, including employee ledger relationships.
5. Design an explicit owner-confirmed replace/merge workflow only if product requirements demand restore over non-empty data. It must never be implemented as silent table clearing.
6. Complete full test, lint, TypeScript, production build, practical device transfer, and Vercel checks only at the end of the planned stages.

## First-run restore and Settings integration

- `src/features/onboarding/PortableRestoreGate.tsx` provides the pre-onboarding restore screen and clear validation/restore errors.
- `src/features/onboarding/portableRestoreGate.ts` gates display on all 29 Dexie table counts being exactly zero; missing counts fail closed.
- `src/ShopWorkspace.tsx` checks local table counts before its existing `loadStore` flow. Existing non-empty databases continue through the existing workspace/membership logic without seeing the portable restore gate.
- Successful restore returns to the existing `loadStore` flow, allowing the normal authenticated store selection and sync path to run.
- `FirstRunWizard.tsx`, `completeFirstRun`, `pending_link`, accounting/domain code, and the database schema are unchanged.
- `SettingsScreen.tsx` now uses portable export as the primary action and labels the old v2 export/import as compatibility-only with a clear limitation warning.

## Tests added (not executed)

`src/data/portableBackup.test.ts` covers:
- all 29 Dexie tables and the version-8 additions;
- preservation of Outbox idempotency keys and sync cursors;
- successful restore to a clean database;
- rejection of restore over existing local data;
- malformed JSON, unsupported format version, and missing tables;
- corrupt sync records and table-count mismatch;
- transaction rollback when a table write fails midway.

Additional `src/features/onboarding/portableRestoreGate.test.ts` covers empty-database eligibility, non-empty product/Outbox tables, and missing-count fail-closed behavior. Per the project instruction, these tests have been authored but not run yet.
