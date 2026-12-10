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
- Independent format version: `schemaVersion: 2`
- `tableCounts` records the row count for every required table.
- `integrity` carries a canonical SHA-256 digest over the complete payload (excluding the digest itself). Object keys are sorted before hashing; array order is preserved. Import and first-run file selection both verify the digest before any database write. Version 1 files without this integrity contract are rejected explicitly. This detects accidental corruption or content changes when the stored digest is not recalculated; it is an integrity checksum, not a digital signature or proof of who created the file.
- Validation rejects missing/extra tables, count mismatches, invalid primary keys, duplicate primary keys, missing store ownership, invalid Outbox state/payload/idempotency keys, duplicate per-store idempotency keys, invalid/duplicate entity mappings, invalid cursor revisions, and broken cross-table references for products/variants, customers/suppliers, sales/purchases, debts/payments/allocations, returns, suspended carts, and employee/pay-term/work/ledger relationships.
- JSON parsing errors are surfaced before database writes.
- Export reads all 29 tables in one Dexie read transaction.
- Restore validates first, then checks that every table is empty and writes all rows in one read-write transaction spanning all 29 tables. A failed write aborts the transaction.

## Compatibility boundary: portable device backup versus cloud snapshot

`portable-device-backup` is a complete Dexie-device archive (29 local tables, including employees and durable sync state). `StoreSnapshot` is a server snapshot protocol with ordered `SnapshotRow` records, a server revision, and a limited set of server entity types. They are deliberately not interchangeable: a portable file must go through `parsePortableBackupText` and `importPortableBackup`; it must never be passed to `hydrateEmptyStoreFromSnapshot`. Conversely, cloud snapshot rows must continue through `downloadStoreSnapshot` and `hydrateEmptyStoreFromSnapshot`.

`storeHydration.ts` materializes server-owned rows into local domain records and synthesizes identity mappings/cursor state. It does not restore the local-only employee tables, Outbox queue, or device-specific cursor payload from a portable archive. The portable restore path preserves those local tables verbatim and then returns to the existing `loadStore` flow. This is intentional: the cloud snapshot is not a replacement for a full device transfer. The first-run gate checks every current Dexie table, and the portable importer rechecks emptiness inside the same all-table write transaction. Existing `completeFirstRun` and `pending_link` behavior is unchanged.

The cloud hydration path already validates its own supported entity set and a number of foreign-key relationships before its transaction. The portable validator now independently enforces equivalent relevant relations for its different local row shape, plus employee-specific relations. This avoids assuming that server snapshot validation automatically protects a JSON device archive.

## Important design choice: no merge into an existing device

This first implementation intentionally does not attempt an automatic merge. Merging a backup with local records while preserving append-only financial history, pending Outbox events, remote identity mappings, and revision cursors requires explicit conflict semantics. Until those semantics are designed, the safe behavior is to refuse restore on a non-empty device and preserve its data unchanged.

The backup retains pending Outbox rows and their original `idempotencyKey` values. This prevents a device transfer from silently losing locally committed work. It does not claim that a remote request is completed merely because it appears in the backup.
### Outbox processing and lease recovery on restore

`syncOutbox` is durable application work, but `leaseToken` and `leaseExpiresAt` are device-worker coordination state, not transferable ownership.

- Export remains a faithful snapshot: it records the original Outbox row, including `processing`, its lease fields, retry count, payload, event ID, and `idempotencyKey`.
- During import, `normalizeRestoredOutbox` converts every `processing` row to `pending`, makes it immediately eligible (`nextAttemptAt = restore time`), updates its timestamp, and strips any old lease token/expiry. It also strips stray lease fields from pending/conflict rows without changing their status or retry schedule.
- The importer does not create a new event ID or idempotency key, alter the payload, reset attempts, delete an event, or convert `conflict` to `pending`. Conflict rows remain visible for their existing resolution path.
- A subsequent `claimSyncEvents` call claims the recovered row with a fresh lease token. The old device's lease token can no longer acknowledge or release the restored copy.
- This is an at-least-once replay model: a crash or export during an in-flight request cannot prove whether the server committed before the response/ack was lost. Replays retain the exact original idempotency key; duplicate prevention therefore depends on the corresponding server handler enforcing that key. This client-only change does not claim to add or verify server-side idempotency.
- A portable file is a transfer/recovery snapshot, not a live multi-device queue coordinator. Before restoring it as a device move, stop work and sync on the source device. Running source and restored devices concurrently can submit the same local event from both devices.
- Pending rows keep their existing `nextAttemptAt`; processing rows are made immediately eligible. Existing conflict handling and exponential retry behavior are unchanged.


## Integration status and remaining work / known limits

The portable API is now exposed through two user-facing paths. Before first run, ShopWorkspace counts every Dexie table and displays PortableRestoreGate only when all 29 tables are empty. The user can restore a validated portable file, continue to the existing first-run wizard, or allow the existing remote-membership snapshot path to proceed. The importer still rechecks emptiness inside the single write transaction, so a database that becomes non-empty after the gate decision is rejected safely. The existing FirstRunWizard and completeFirstRun implementation were not modified.

SettingsScreen now exports the new portable format as the primary backup. The old schemaVersion 2 export and import remain available under an explicit compatibility-only warning; that old format does not include product variants, employees, or sync state and must not be treated as a complete device transfer.


1. Add a user-facing export/download and first-run restore/file-selection flow wired to this portable format. (Implemented on this branch.)
2. Completed: processing Outbox rows are re-queued on restore with old device leases removed; conflict rows remain conflicts.
3. Consider additional domain-specific validation for polymorphic references (`cashMovements`, `operations`, `audits`, and stock movement `referenceId`) where target types depend on operation semantics; these were not guessed as simple foreign keys.
4. Keep the portable and server-snapshot protocols separate unless a future version defines an explicit, tested conversion contract.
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
- preservation of Outbox event IDs, idempotency keys, payloads, retry attempts, and sync cursors;
- recovery of `processing` Outbox rows on restore: immediate re-queue, removal of old device lease, fresh claim token, and preservation of the original event identity;
- cleanup of stale lease fields from `pending` and `conflict` rows while preserving retry schedule and conflict status;
- successful restore to a clean database;
- rejection of restore over existing local data;
- malformed JSON, unsupported format version, missing tables, and SHA-256 mismatch after content tampering;
- broken product/variant, employee/pay-term, and employee ledger/work-entry relationships;
- corrupt sync records and table-count mismatch;
- transaction rollback when a table write fails midway.

Additional `src/features/onboarding/portableRestoreGate.test.ts` covers empty-database eligibility, non-empty product/Outbox tables, and missing-count fail-closed behavior. Per the project instruction, these tests have been authored but not run yet.

The portable format was advanced to schema version 2 when mandatory SHA-256 integrity metadata was added. This branch has not been released; earlier development-only version 1 files are intentionally rejected rather than silently accepted without a verifiable digest.
