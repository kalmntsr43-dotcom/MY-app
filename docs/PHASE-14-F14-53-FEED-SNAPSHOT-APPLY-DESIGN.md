# F14-53 — Change Feed, snapshot, mapping, and local-apply extension design

**Status: CROSS-LAYER DESIGN ONLY — NOT IMPLEMENTED OR EXECUTED.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `47eac3429344c60fc1aad42bbb0505d3982e9442`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Purpose

Define one coherent cross-layer protocol for adding the employee ledger and server provenance families without creating a partial or inconsistent replication contract.

This is not permission to modify code, Dexie schema, SQL, migrations, Supabase, production data, `master`, or Vercel. Migration-history reconciliation from F14-51 is a prerequisite to implementation.

## 2. Entity model and naming

Use distinct entity names for local operation logs and authoritative server provenance. Do not map differently shaped records into the same local table merely because their names sound similar.

Proposed feed entity names:

| Server table | Feed entity type | Local Dexie table | Role |
|---|---|---|---|
| employees | employee | employees | employee profile |
| employee_pay_terms | employeePayTerm | employeePayTerms | pay agreement |
| employee_work_entries | employeeWorkEntry | employeeWorkEntries | draft/approved/reversed work |
| employee_ledger_entries | employeeLedgerEntry | employeeLedgerEntries | append-only employee financial history |
| operation_requests (completed projection only) | operationReceipt | operationReceipts | authoritative business command receipt |
| audit_logs | serverAuditLog | serverAuditLogs | authoritative server audit trail |

Existing `dayClose` and `cashAccount` entity types remain as they are. Do not add duplicate type names for them.

The local `operations` table remains the local operation log. The local `audits` table remains local domain audit evidence. They are not overwritten with server receipt/audit rows. Separate `operationReceipts` and `serverAuditLogs` mirrors avoid lossy shape coercion and preserve provenance origin.

## 3. Server migration contract

The reconciled migration set must update all of the following together:
1. employee tables and server RPCs;
2. `sync_entity_mappings` allowed `entity_type` values;
3. `capture_store_sync_change()` entity mapping;
4. trigger installation list;
5. `begin_store_snapshot()` row union;
6. `read_store_changes()` allowed/projection behavior where applicable;
7. RLS, table privileges, function ownership, and EXECUTE ACL;
8. operation receipt/audit projections and their retention policy.

### 3.1 Employee trigger policy

- `employees`: capture insert/update; no hard delete.
- `employee_pay_terms`: capture insert and controlled update (effective end); no hard delete.
- `employee_work_entries`: capture draft insert and approved/reversed state transition; one transaction per command graph.
- `employee_ledger_entries`: capture INSERT only; reject update/delete at database privilege/trigger boundary.
- Any revision containing work approval must contain both the final work status and exactly one wage-accrual ledger row.

### 3.2 Operation receipt projection

`operation_requests` may be inserted as `processing` and updated to `completed` inside one database transaction. Do not emit a feed row that allows another client to observe an intermediate processing state. The feed projection must expose only completed receipts (or use a dedicated completed-receipt projection table).

A receipt feed row should contain only the required fields:
- receipt ID;
- store ID;
- operation type;
- stable idempotency key;
- canonical request fingerprint + version;
- result entity type/ID;
- committed store revision;
- effect-manifest version/fingerprint;
- created/completed timestamps;
- actor ID only if authorized clients are allowed to see it.

Do not expose full request payloads, credentials, internal exception details, or private metadata.

### 3.3 Audit projection

`audit_logs` are append-only for feed purposes. A new audit row creates a new feed entity; no update/delete should rewrite prior evidence. Include actor/action/entity/reason/details with a deliberate field-level privacy review. Any correction is another audit event linked to the original.

### 3.4 Transaction and revision boundary

All rows produced by one business RPC must appear under the same store revision and transaction identity. The trigger must serialize revision allocation as current feed design intends. A receipt cannot be projected as completed unless its effect rows and required audit rows have committed in the same transaction.

## 4. Outbox event contract

One Outbox event represents one user/business command, not each individual effect row. Side effects (receipt, audit, stock, cash, debt, ledger entries) are created by the single server RPC transaction.

Proposed command event families, subject to source and migration reconciliation:

| Event | Server command graph |
|---|---|
| employee.created | employee + operation receipt |
| employee.updated | versioned profile/status update + receipt |
| employeePayTerm.created | pay-term insert + effective interval validation + receipt |
| employeePayTerm.closed | pay-term CAS update + receipt |
| employeeWorkEntry.created | draft work entry + receipt |
| employeeWorkEntry.approved | work status transition + wage-accrual ledger row + receipt + audit if required |
| employeeLedgerEntry.created | one typed ledger movement + receipt |
| employeeLedgerEntry.reversed | one reversal row linked to original + receipt + reason/audit |
| dayClose.created | one close observation + receipt |

Do not create separate Outbox events for `operationReceipt` or `serverAuditLog`; they are server-generated effects of the command. Do not emit a new Outbox event when applying an imported historical row from a cloud snapshot or portable archive.

Every event must define:
- event schema version;
- stable event key from a persisted operation intent;
- exact payload fingerprint fields;
- expected primary result identity;
- dependencies;
- server RPC name and exact named argument crosswalk;
- expected effect graph and feed entity set;
- acknowledgement rule based on verified RPC result/receipt.

Unknown event types remain fail-closed. No event is enabled until its server RPC, receipt, mapping, feed, snapshot, and local apply path are all present.

## 5. Mapping and reference resolution

Extend typed identity mapping only for the proposed entity families. Mapping uniqueness remains:
- unique local identity per store + entity type + local ID;
- allow multiple device-local IDs to point to one remote entity where current design requires it;
- do not restore a unique remote identity constraint globally.

For employee relations:
- employeePayTerm.employeeId → employee;
- employeeWorkEntry.employeeId → employee;
- employeeWorkEntry.payTermId → employeePayTerm;
- employeeLedgerEntry.employeeId → employee;
- employeeLedgerEntry.workEntryId → employeeWorkEntry when present;
- employeeLedgerEntry.relatedEntryId/reversalOfId → employeeLedgerEntry.

For provenance:
- operationReceipt result reference → typed result entity;
- serverAuditLog entity reference → typed entity;
- unresolved typed reference blocks the affected revision. Do not use raw remote IDs as a substitute for a missing mapping.

The server must issue/confirm mappings in the same transaction as the operation receipt. The client must verify mapping ownership, entity type, store, and local/remote identity before persisting.

## 6. Snapshot parity

The effective snapshot RPC must include all six proposed entity families, in addition to the existing business entities. The snapshot must:
- use the same entity type names and row shapes as Change Feed;
- capture only completed operation receipts;
- include all audit log rows in the authorized store scope;
- include employee rows and all referenced terms/work/ledger rows;
- preserve original IDs and idempotency keys;
- include a base revision from the same serialized snapshot boundary;
- reject unsupported schema/protocol versions.

A snapshot with an employee ledger entry but missing employee, work entry, original reversal target, or pay term reference is invalid. A snapshot with an operation receipt but missing a mandatory effect or audit row is incomplete and must not be offered as a successful cloud baseline.

The known productVariant omission in the effective `202612100002` snapshot remains a separate P1 and must be corrected by a reconciled forward migration; this design does not mark it closed.

## 7. Local Dexie schema and apply design

Current branch uses Dexie schema v10 and a 30-table backup manifest. Proposed local mirrors add:
- `operationReceipts`;
- `serverAuditLogs`.

This implies a future Dexie v11 structural upgrade and a new backup manifest version. Do not modify v10 in place.

Required local schema properties:
- store-scoped indexes;
- stable remote ID and operation idempotency indexes;
- unique receipt identity per store;
- audit ordering by store + committed revision + sequence/created timestamp;
- typed references to existing business records where local mapping exists;
- no direct mutation APIs for immutable server receipt/audit mirrors.

### 7.1 Atomic Change Feed apply

Extend `StoreChangeEntityType`, accepted entity list, `SyncEntityType`, entity-to-table mapping, table transaction list, reference normalization, and mappable entity set as one change.

The apply transaction must include:
- all affected business tables;
- employee tables;
- operationReceipts/serverAuditLogs;
- syncEntityMappings;
- syncCursors;
- syncOutbox conflict checks.

For one revision:
1. validate revision/transaction/sequence and exact entity schema;
2. stage all new mappings;
3. resolve typed dependencies against existing + staged mappings;
4. validate the complete graph;
5. apply all rows/updates atomically;
6. write cursor only after all rows and mappings succeed.

Any missing reference, unknown entity, duplicate identity, or malformed receipt/audit row aborts the whole revision. Never advance the cursor while silently omitting a required employee or provenance row.

### 7.2 Conflict handling

If a local Outbox event touches an employee, receipt, audit, or referenced entity:
- pin the local conflict row;
- preserve the remote version separately for resolution;
- do not overwrite local pending history;
- do not discard the remote revision merely because the local row is pinned.

Conflict resolution must be an explicit owner-authorized command with both versions retained. No silent last-write-wins for employee balances or audit evidence.

## 8. Backup and portable-transfer compatibility

Adding two local mirror tables changes the exact backup inventory:
- same-device recovery must include both tables;
- portable offline transfer must include their historical business evidence, subject to a clearly defined source-sync/quiescence policy;
- local transport state (Outbox, mappings, cursor, operation intents) remains excluded from portable transfer;
- portable import must never emit Outbox events for imported historical records.

A new backup manifest/archive version is required. Old format v1 must not be silently treated as complete if it lacks server receipt/audit mirrors. A version converter may be added only if it can explicitly mark missing provenance and force cloud relink HOLD; it must never fabricate server receipts or audit events.

The strict exact-table inventory validator, checksum, store ownership, foreign-key checks, integer money validation, atomic restore, and destination-empty rules remain mandatory.

## 9. Authorization and data minimization

- Feed/snapshot read access must verify authenticated store membership and permitted role.
- Employee payroll data is owner-only under the current Phase 6 design; any expansion to manager roles requires separate product/security approval.
- Audit actor identity and reason/details must not be exposed to cashier roles without an explicit field policy.
- Internal operation request payloads and receipt implementation details must not be returned wholesale by generic feed endpoints.
- Security-definer trigger functions remain non-callable directly by anon/authenticated; only intended RPCs are executable.
- Avoid copying phone numbers or employee personal notes into receipt/effect manifests.

## 10. Required parity and failure fixtures

1. Every new server table has exactly one approved entity mapping.
2. Every new entity type appears in trigger mapping and trigger installation.
3. Every new entity type appears in snapshot union and feed parser.
4. Snapshot and feed row shapes are identical.
5. Employee dependency graph applies parent-before-child or via staged mappings.
6. Work approval and ledger accrual arrive in one revision.
7. Ledger reversal and original reference resolve on a new device.
8. Completed operation receipt never appears without mandatory effect rows.
9. Audit row is present for every command requiring audit.
10. Processing operation request is never exposed as completed feed data.
11. Same revision with all six entity families applies atomically.
12. Missing employee mapping aborts the whole revision and does not advance cursor.
13. Unknown new entity type fails closed.
14. Duplicate feed sequence or duplicate entity identity fails closed.
15. Local Outbox conflict pins the affected entity and preserves remote evidence.
16. Snapshot includes all rows at the declared base revision, with no concurrent gap.
17. New device hydration maps remote identities without re-emitting Outbox events.
18. Portable import v1 with missing provenance cannot be marked fully reconcilable.
19. Backup v2 exact table inventory includes both new mirror tables.
20. Old v1 restore path is explicit and never fabricates receipt/audit evidence.

## 11. Implementation order

1. Reconcile exact migration history and trusted SQL sources (F14-51).
2. Approve receipt and employee ledger schema/RPC (F14-52).
3. Implement server schema + RLS + RPC + trigger + feed + snapshot in one isolated migration series.
4. Add Dexie v11 mirrors and atomic apply support.
5. Add Outbox producers only after RPC and dependency gates exist.
6. Upgrade backup manifest/archive with explicit v2 compatibility behavior.
7. Run isolated PostgreSQL concurrency, RLS, snapshot/feed parity, IndexedDB transaction, and multi-tab tests.
8. Only after all evidence is accepted, revisit portable import/relink activation.

## 12. Explicit non-claims and scope

This is a cross-layer design, not an implementation. No source code, Dexie schema, SQL/migrations, Supabase project, production data, stores/accounts, `master`, or Vercel were changed. No tests/lint/typecheck/build, browser IndexedDB, isolated PostgreSQL, or device execution was performed.

F14-04 remains unchanged. Migration reconciliation and portable relink remain HOLD.

**Disposition: F14-53 FEED/SNAPSHOT/MAPPING/APPLY DESIGN RECORDED / IMPLEMENTATION HOLD. Phase 14 remains NOT VERIFIED / HOLD.**
