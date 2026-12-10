# Phase 14 — Unified synchronization contract and server implementation packet

**Status: IMPLEMENTATION BLUEPRINT / NO CLIENT ENABLEMENT / NO MIGRATION APPLIED.**

## 1. Purpose and non-negotiable invariants

This packet consolidates the existing sync contracts and the F14-89 employee and variant designs. It is a target contract for a later implementation change; it does not claim that employee sync or variant update/archive CAS exists.

- Tenant scope is always `store_id`; a local ID is never sufficient authority.
- Event identity is stable across retries. A timeout must replay the same event key and byte-equivalent normalized payload.
- The server computes the canonical request hash. A client hash is diagnostic only.
- Same key + same canonical request returns the original durable result; same key + different request fails closed.
- Domain mutation, durable receipt, identity mapping, audit record and feed revision must commit atomically wherever a single logical event produces them.
- Outbox payload and event key become immutable when claimed. Dependency ordering is explicit.
- No financial balance is accepted from the client as authoritative.
- No employee event is dispatched until the complete employee server, feed, snapshot, mapping and role path ships together.
- Product-variant update/archive remain blocked before RPC until CAS and replay are implemented and accepted.
- No implicit delete or overwrite of posted financial history; corrections are compensating entries.

## 2. Existing receipt and mapping reality

The repository currently has two durable receipt patterns, not one interchangeable table:

| Operation family | Current authoritative idempotency record | Identity mapping | Notes |
|---|---|---|---|
| Sales, purchases, payments and other delegated financial operations | `operation_requests` | `sync_entity_mappings` | The underlying atomic business RPC owns the operation key/hash/result; sync wrappers attach local/remote identity. |
| Catalog create/update/archive and product-variant create | `sync_event_receipts` | `sync_entity_mappings` | Canonical request hash and replay result are handled in the catalog/variant event RPC path. |
| Variant update/archive | **No adequate durable receipt/CAS contract** | Existing mapping only | Current RPC accepts event key but has no expected revision or replay-stable request receipt; zero-RPC guard stays. |
| Employee/payroll | **Not implemented server-side** | **Not implemented server-side** | Local Dexie entities do not imply cloud identity or receipt support. |

Do not create a second receipt for an operation already durably owned by its underlying RPC. Do not treat a mapping as proof that a business operation committed. A mapping without the matching operation result, or a receipt without a consistent mapping where the event requires one, is an integrity error.

### Canonical logical receipt envelope

Every event family must expose the same logical fields even while its physical receipt table remains different:

- `storeId`, `eventKey`, `eventType`, `schemaVersion`
- `entityType`, `localEntityId`, `remoteEntityId`
- `canonicalRequestHash` computed on the server
- `outcome`, stable `result`, `actorId`, `committedAt`
- For versioned edits: `expectedRevision` and `resultingRevision`

The physical adapter for each family must document which table/columns own each field. A future consolidation, if desired, is a separate migration with compatibility/replay tests; it is not a prerequisite to preserving current correctness.

## 3. Canonical event lifecycle

1. Local domain transaction commits the entity changes and Outbox row together.
2. Worker claims a due event with lease token/expiry; claimed key and payload are frozen.
3. Worker verifies all dependency mappings and current event schema version.
4. Server authenticates actor, checks account entitlement, active store membership, role, tenant ownership and payload constraints.
5. Server normalizes payload and computes canonical request hash.
6. Server acquires deterministic idempotency/identity locks, then locks affected business rows in stable order.
7. Server applies the domain operation and its authoritative receipt/mapping/audit/feed writes in one transaction.
8. Worker validates response identity (store, event key, event/entity type, local ID, remote ID, revision/result) before acknowledging.
9. A lost response retries the exact same key and payload. A key collision with a different payload is terminal and must never be auto-rewritten.
10. Pull/feed application is idempotent, tenant-checked and revision-aware. Snapshot bootstrap reconciles Outbox and feed cursor before declaring completion.

The local lease is not a distributed database lock. The server receipt and row locks remain the cross-device authority.

## 4. Feed, snapshot and mapping compatibility

- All child events depend on their parent mappings. Employee work entries depend on employee and pay-term mappings; ledger entries depend on employee and, when applicable, work-entry mappings.
- Change-feed events require monotonically increasing store revisions and stable ordering for one committed transaction.
- Snapshot payloads must carry a revision watermark. Feed changes after that watermark are applied after hydration; local Outbox work newer than the watermark must not be overwritten.
- New entity types must be added explicitly to mapping constraints, snapshot projections, feed capture allow-lists, event parser, hydration order and authorization tests.
- A mapping conflict across stores or entity types is a hard failure, never a reason to mint another remote row.
- Role-filtered snapshots/feed projections are required before exposing sensitive employee/payroll attributes to cashiers. A client-side hidden field is not authorization.

## 5. Employee/payroll server execution packet

The following is the implementation order for a later isolated migration and coordinated client release. No step is implemented by this document.

### Server schema and constraints
- Add employee, pay-term, work-entry and employee-ledger tables with `store_id` on every tenant row, foreign keys that preserve tenant scope, RLS + FORCE RLS, explicit grants and indexes.
- Add employee status and pay-term effective interval constraints; prohibit overlapping active terms for one employee.
- Add append-only employee ledger constraints; no UPDATE/DELETE path for posted entries.
- Add a unique approval/accrual relationship so one approved work entry produces at most one wage accrual; reversal is a compensating ledger row with one-reversal uniqueness.
- Extend the sync mapping entity-type allow-list with `employee`, `employeePayTerm`, `employeeWorkEntry`, `employeeLedgerEntry` only in the same migration that creates the server entities and RPCs.

### Atomic RPC set
- `apply_employee_sync_event`: employee create/update/status transition with optimistic base version.
- `apply_employee_pay_term_sync_event`: create/close a term; reject overlapping effective intervals and invalid closure dates.
- `apply_employee_work_entry_sync_event`: create draft, approve once, or reverse once; validate employee, term, store and date.
- `apply_employee_ledger_entry_sync_event`: post an allowed manual advance/settlement movement against server-computed balances.
- Each RPC validates active entitlement, active membership and owner/manager role; cashier and app_admin without store membership are denied.
- Each RPC uses one authoritative durable receipt strategy, server hash, stable mapping, audit and feed writes in its transaction.
- Lock order is fixed and documented: receipt/event identity, employee, pay term, work entry, then ledger/balance rows. Every RPC in the slice must use the same order.

### Client integration gates
Only after server migration and isolated role/replay tests: extend event union and supported-event allow-list; add Outbox creation in the same Dexie transaction as local writes; implement dependency checks and worker dispatch; validate response envelope; add snapshot/feed hydration and cursor recovery. Do not add event names or a dispatch branch before the server half exists.

## 6. Product-variant CAS server execution packet

### Schema and RPC contract
- Add `product_variants.revision bigint NOT NULL DEFAULT 1` in an additive isolated migration; backfill existing rows and increment exactly once per accepted editable mutation/archive.
- Snapshot and feed expose revision. Local edit form captures `expectedRevision` when editing starts; retries never refresh it silently.
- Add `apply_product_variant_update_sync_event` and `apply_product_variant_archive_sync_event` with `expected_revision`.
- Server validates active entitlement, active membership, owner/manager role, tenant mapping and immutable parent/product identity.
- Compute canonical server hash including event type, store, local/remote IDs, expected revision and normalized payload.
- Exact replay returns the original receipt result without incrementing revision; same key with changed request fails; different key with stale revision returns a conflict without mutation.
- A successful edit locks the variant and updates only editable fields, then increments revision once. Archive additionally requires zero quantity and zero stock value.
- Receipt, audit and feed revision commit atomically. Update/archive never create or replace a mapping.

### Safe rollout
1. Migration + server RPCs in an isolated branch.
2. Focused SQL role, replay, same-key collision, stale revision, concurrent edit/archive and zero-stock tests.
3. Feed/snapshot revision support and response parser.
4. Client event payload and worker dispatch.
5. Remove the zero-RPC guard only in a separate reviewed commit after all gates pass.

**The existing zero-RPC guard must remain unchanged until step 5.**

## 7. RPC classification dependency

Role classification and exact source evidence are maintained in `docs/PHASE-15-STATIC-AUTHORIZATION-SURFACE-INVENTORY.md`. Any new RPC must be added to that inventory and the role-matrix contract in the same change. The catalog inspector discovers actual signatures at runtime; source classification does not substitute for independent identity tests.

## 8. Acceptance and release gates

- Fresh disposable database from the complete, reconciled migration history.
- Catalog inspector output reviewed for all callable public functions, SECURITY DEFINER ownership/search_path, grants, RLS, storage and default privileges.
- Independent authenticated owner, manager, cashier, non-member, suspended, blocked, expired and app-admin identities.
- Exact replay, same-key changed payload, concurrent event interleavings, stale revisions, mapping collision, snapshot/feed recovery and two-device offline resumption.
- Backup/restore and migration compatibility.
- Only after evidence: coordinated client enablement, then separate release/deployment approval.

**Current disposition:** employee cloud sync is not implemented; variant update/archive CAS is not implemented; their client guards remain active. This packet does not run SQL, tests, builds, browser/device trials, production migrations or deployments.
