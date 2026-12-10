# Phase 13 — Backup, restore, and device-transfer audit

Baseline: `6fb9c4a05ec6709485b6fbd39ad181248fc30252`
Branch: `feature/phase-13-backup-restore-2026-12-10`
Status: phase 13 implementation and code-review record on this feature branch. Tests are authored but intentionally not executed yet; no production database or deployment action was performed.

## 1. Existing mechanisms found

There are two distinct restore paths, not one unified backup system:

1. **Portable local JSON backup** — implemented in `src/domain/backup.ts`, exposed by `src/features/settings/SettingsScreen.tsx`. It exports selected Dexie tables as JSON, validates a schema-version-2 payload, and imports by clearing and bulk-writing the selected tables in one Dexie read/write transaction.
2. **Server snapshot for a new device** — `src/data/storeSnapshot.ts` downloads a server-materialized, paginated snapshot; `src/data/storeHydration.ts` validates and hydrates a locally empty store. Snapshot rows are created by the existing server RPC migration `202612080022_store_snapshot_rpc.sql`. This path does not replace the Dexie database.

`src/data/dexieRepository.ts` is a thin application repository adapter; it is not a backup/export abstraction. `src/data/syncEntityMap.ts` manages local/remote identity mappings and does not itself export or restore a database.

## 2. Confirmed gaps and risks

### P0 — local JSON backup does not represent the full Dexie database

- `src/data/db.ts` is at Dexie schema version 8 and declares `productVariants`, `employees`, `employeePayTerms`, `employeeWorkEntries`, `employeeLedgerEntries`, `syncOutbox`, `syncEntityMappings`, and `syncCursors`.
- The current `src/domain/backup.ts` table list omits all of those tables. In particular, product variants and employee records are absent from the portable JSON backup.
- The backup schema version remains `2`, independent of the Dexie schema version 8. There is no explicit migration/compatibility path for older backup payloads.
- `syncOutbox` is not exported. Unsynced local operations therefore cannot be carried to a replacement device using the JSON backup.
- `syncEntityMappings` and `syncCursors` are not exported, so sync identity and revision state cannot be faithfully resumed from this backup alone.
- Import clears and replaces only the listed tables. Omitted tables remain on the device, potentially leaving stale variants, employee data, mappings, cursors, or queued sync events alongside the imported dataset. This is not a complete database restore.

### P0 — destructive scope of current JSON import

- `importBackup` clears every table in its current list before bulk-writing the payload, inside one Dexie transaction. Validation occurs before this transaction, which is good, and a transaction failure should roll back its writes.
- The import replaces all local shops represented by those tables, not just the currently selected shop. The Settings UI warns about this and previews the payload, but it is still a whole-device replacement operation.
- Because the omitted sync tables are not part of the transaction, import is neither a clean full-device replacement nor a safe merge.
- Do not use `db.delete()`, database recreation, broad Dexie table clearing, or a partial table swap as the phase 13 restore design. Existing users' local database must remain intact unless a separately confirmed, validated replacement operation is performed.

### P0 — cloud snapshot/hydration is intentionally empty-store only, but its coverage is incomplete for a full local move

- `downloadStoreSnapshot` validates the snapshot identity, store ID, row count, base revision, page size, page ordering, and completion before returning a complete in-memory snapshot. It does not write to Dexie.
- `hydrateEmptyStoreFromSnapshot` checks the store identity, rejects unsupported entity types, validates many business references, rejects a store that already exists unless the explicit empty-store option is used, rejects any existing local Outbox rows for that store, and checks existing store-owned rows before writing.
- Hydration writes the accepted store data, mappings, and snapshot cursor inside one Dexie read/write transaction. It does not delete or recreate the Dexie database.
- The snapshot RPC migration currently materializes 24 server entity types, including `syncEntityMapping`, but does not include the Dexie employee tables, local `operations`/ `audits`, or `syncOutbox`.
- The hydration allowlist and row conversion likewise do not restore employee records, operations, or audits. It also does not restore an Outbox queue. This is acceptable only if the feature is explicitly described as restoring the supported server-synced store snapshot, not as a full clone of all local device data.
- The current hydration emptiness check includes existing Outbox, operations, and audits, but employee tables are not included in its existing-row count. This needs a deliberate policy before calling the target store completely empty.

### P1 — export and restore operational constraints

- Settings export serializes the entire backup payload as pretty-printed JSON in memory and starts a browser download. It marks the backup reminder complete after initiating the download; it does not verify that the user successfully saved the file to durable external storage.
- Settings import limits the JSON file to 25 MiB and parses it wholly in memory. Larger stores may exceed this limit; a scalable format/streaming or chunking design is needed before relying on this for larger deployments.
- The existing UI has a warning and preview for all-shop replacement, but there is no explicit backup checksum/signature or durable file-integrity manifest.
- The server snapshot is paginated and bounded to 100,000 rows. Expiry, failed page reads, and finish behavior need final failure/retry coverage.

## 3. Safety decisions for Phase 13

1. Keep the existing Dexie database name, schema versions, and migration history. Do not delete/recreate the database to restore a shop.
2. Separate two products clearly:
   - **New-device cloud restore:** restore only the server-confirmed, committed snapshot into a verified empty target store, then set the exact snapshot cursor and rebuild identity mappings.
   - **Portable local recovery backup:** preserve every local table required to resume work, including unsynced Outbox events and sync metadata, with explicit replay semantics.
3. Never silently drop pending Outbox work. For a local recovery backup, preserve event IDs, idempotency keys, payloads, and retry history; normalize any expired/in-flight lease safely on restore, and require server idempotency before replay can be considered safe.
4. A cloud snapshot must not pretend to contain unsynced local work. If the source device has pending or conflicted Outbox events, show a blocking warning and require the owner to sync/export a recovery copy before treating the new device as current.
5. Restore must stage and validate the entire payload before any live writes, validate store ownership and all cross-table references, then commit through one bounded Dexie transaction or an explicit staging-and-swap strategy that never touches unrelated stores.
6. Make restore scope explicit: one selected store vs every store on a device. Never replace other stores or accounts as an accidental side effect.
7. Define a versioned portable backup schema independently from Dexie version 8, with explicit migrations and round-trip compatibility tests.
8. Include or explicitly classify employee/payroll, operation/audit, variant, mapping, cursor, and Outbox data. No table may be omitted silently.
9. Keep the server snapshot SQL and production Supabase untouched in this phase unless a later migration is separately approved.

## 4. Proposed implementation sequence

### Step A — inventory and contracts
- Publish a canonical table coverage matrix: Dexie table, local JSON backup, cloud snapshot, hydration, and restore policy.
- Decide which local-only tables are portable-only and which require future server synchronization.
- Define separate contracts for one-store restore and whole-device backup restore.

### Step B — safe local backup format
- Add a versioned export contract covering all required Dexie tables, with consistent readonly transaction snapshotting.
- Include an integrity manifest (table counts and content digest) and explicit metadata for schema/app version and export time.
- Define how pending, processing, and conflict Outbox records are preserved; never silently discard them.
- Add compatibility migrations for existing schema-version-2 backups rather than interpreting them as complete current backups.

### Step C — safe restore pipeline
- Parse, validate, and stage the full backup before touching live tables.
- Validate unique IDs, store ownership, foreign keys, variant references, employee references, sync mappings, cursor consistency, and Outbox event contracts.
- Restore only the selected scope; reject non-empty targets by default. If replacement is explicitly supported, preserve a rollback copy or use an atomic staging strategy.
- Never clear or recreate the Dexie database. Keep the existing database version and migrations intact.
- Ensure a failed import leaves every pre-existing row and pending operation unchanged.

### Step D — cloud snapshot/hydration hardening
- Document the exact server snapshot coverage and its intentional exclusion of local-only data.
- Add missing empty-store checks for every store-owned Dexie table, including employee tables.
- Validate snapshot mapping rows, employee policy, and every entity reference before transaction entry.
- Preserve the existing atomic hydration transaction and exact base-revision cursor.
- Provide clear blocked states when the source has pending/conflicted Outbox operations.

## 5. Required deferred test matrix

- Full export/import round trip for every Dexie table at schema version 8, including variants and all employee tables.
- Multi-store backup/restore: one-store restore must leave every unrelated store unchanged.
- Pending, processing, and conflict Outbox records survive portable backup; restored events retain stable IDs/idempotency keys and cannot be silently duplicated.
- Snapshot restore with no pending Outbox; snapshot restore blocked when pending/conflict events exist.
- Empty-store detection includes employee, operation, audit, mapping, cursor, and every other store-owned table.
- Corrupt JSON, missing table, unknown table, unsupported version, duplicate ID, cross-store row, invalid foreign key, and checksum mismatch all fail before live writes.
- Mid-transaction failure leaves all original tables unchanged.
- Older backup schema versions migrate explicitly; unsupported future versions are rejected.
- Large backup boundaries around 25 MiB and 100,000 snapshot rows; interrupted downloads/pages and expired snapshot behavior.
- Role preservation: a restored member must never gain owner privileges from backup content.
- Device transfer after lost device: distinguish fully synchronized cloud state from local-only unsynced work and explain what can and cannot be recovered.
- Final manual test on two separate devices, performed only at the final validation station.

## 6. Scope and verification

This branch is created from the exact master baseline. This pass is read-only inspection plus documentation planning only:
- No changes to `src/domain/`, `src/data/`, or `supabase/`.
- No database migration or production Supabase operation.
- No master update, merge, or Vercel deployment.
- No tests or local device trials executed.

## 7. Phase 13 implementation follow-up — Outbox lease recovery

The portable importer now treats leases as device-local coordination state:

- A backup still faithfully exports a processing row, including its event ID, original idempotencyKey, payload, attempts, leaseToken, and leaseExpiresAt.
- Restore converts processing to pending, sets nextAttemptAt to the restore timestamp, updates updatedAt, and removes the old lease token/expiry. A new worker claim creates a fresh lease token.
- Any stray lease fields are removed from restored pending and conflict rows too. Pending retry scheduling and conflict status are otherwise preserved.
- The event ID, idempotency key, payload, and attempts are not regenerated or reset. Conflict rows are not automatically retried.
- Added tests cover a far-future lease captured during export, successful restore, immediate re-claim with a new token, stable event identity/key/payload/attempts, and cleanup of stale lease fields on pending rows.
- The UI now warns that the source device must stop work and sync before a backup is restored as a device move. This is not a multi-writer queue transfer protocol.
- Replay is at-least-once. If the server committed an event but the client lost the response before acknowledgement, the restored device may replay it with the same key. Safe duplicate suppression depends on the corresponding server handler's idempotency implementation; this client-only phase does not claim to establish that guarantee.

No changes were made to src/domain/, completeFirstRun, pending_link, SQL, Supabase, production data, or master.

## 8. Deferred final verification

The following remain intentionally deferred under the project sequencing rule: full unit/integration suite, lint, TypeScript, production build, practical two-device transfer, and Vercel deployment review. The tests listed in src/data/portableBackup.test.ts and src/data/syncOutbox.test.ts have not been executed as part of this work.

## 9. Phase 13 closure summary (implementation review; final verification deferred)

### Supported guarantees
- Portable backup is a distinct full-device Dexie format (schema version 2) and is not interchangeable with server StoreSnapshot rows.
- Export reads all 29 declared Dexie tables in one read transaction; import validates the payload and SHA-256 digest, rechecks every table is empty inside one read-write transaction, and relies on transaction rollback on failure.
- Structural checks cover table manifests, primary keys, store ownership, Outbox identity/state, entity mappings, cursors, and the documented cross-table relations. Polymorphic references whose target depends on operation semantics remain explicitly outside the simple-FK validator.
- Restore strips device-local lease fields from every Outbox row. `processing` is re-queued as `pending` at restore time; `pending` retains its retry schedule; `conflict` remains blocked. Event ID, idempotency key, payload, and attempt count are preserved.
- A new worker claim obtains a fresh lease. Replay is at-least-once; server-side handlers must enforce the stable idempotency key to suppress duplicate effects. A portable file is not a live shared queue or multi-writer handoff protocol.
- The restore gate is eligible only when every local Dexie table is empty. The existing first-run and pending-link flow is preserved.

### Known limitations / operational boundaries
- A checksum is corruption/tamper detection only when the digest is not recomputed by an attacker; it is not a signature or authenticity proof.
- Do not operate the source and restored devices concurrently during a device move. Stop work/sync on the source before restoring elsewhere.
- Do not restore over an existing local database; no merge, overwrite, or conflict-resolution import is implemented.
- Snapshot hydration and portable restore have separate schemas and lifecycle semantics; no automatic conversion between them is defined.
- Full practical transfer testing, offline/online interruption tests, server idempotency audit for every event type, and final test/build gates remain deferred.

### Phase 13 implementation-review disposition
Implementation review and documentation are complete on this feature branch. This is not a claim that runtime verification passed: unit/integration tests, lint, TypeScript, production build, two-device practical testing, and deployment remain deferred by the project sequencing rule. No production database, SQL, master, or Vercel deployment was changed.