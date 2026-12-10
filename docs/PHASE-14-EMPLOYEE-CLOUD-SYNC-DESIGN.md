# Phase 14 — Employee cloud synchronization contract

**Status: DESIGN SPECIFICATION ONLY / NO SERVER SYNC ENABLED / NO PRODUCTION MIGRATION.**

## 1. Scope and invariants

The local model contains four related records: employee, pay term, work entry, and employee ledger entry. They are not four independent catalog objects. A work entry references one employee and one pay term; approval creates a wage-accrual ledger entry; reversal creates a compensating ledger entry and changes the work entry state. Payroll balances are derived from the append-only ledger.

Cloud synchronization must preserve:
- Tenant isolation by `store_id` on every parent and child.
- Stable local UUIDs and one canonical remote mapping per entity type.
- Append-only financial history. Corrections are compensating entries, never destructive edits of posted ledger rows.
- Approval idempotency: one work-entry approval can create at most one wage accrual.
- Referential dependency ordering and replay-safe event receipts.
- No payroll sync until all RPC, snapshot, feed, role, and conflict contracts exist together.

## 2. Proposed entity and event contract

| Entity | Proposed events | Dependencies | Mutability |
|---|---|---|---|
| employee | `employee.created`, `employee.updated`, `employee.status_changed` | store | Profile fields mutable; status transition audited |
| employeePayTerm | `employeePayTerm.created`, `employeePayTerm.closed` | employee | Immutable rate/frequency/unit/effective-from; close is a one-way effective-to transition |
| employeeWorkEntry | `employeeWorkEntry.created`, `employeeWorkEntry.approved`, `employeeWorkEntry.reversed` | employee, pay term | Draft fields editable only before approval; approval/reversal are explicit transitions |
| employeeLedgerEntry | `employeeLedgerEntry.posted` | employee; optional work entry | Append-only; reversal is another ledger event, never update/delete |

All event payloads are versioned envelopes:
- `schemaVersion`, `eventType`, `eventKey`, `storeId`, `localEntityId`, `occurredAt`, `actorId`, `payload`.
- Canonical normalized payload hash is computed server-side; client-supplied hashes are not trusted.
- Event key is stable across retries and is never regenerated after timeout.
- Amounts remain integer YER; quantities and work units are validated as safe positive integers.

## 3. Atomic RPC boundaries

Prefer narrow domain RPCs over a generic arbitrary-table upsert:
1. `apply_employee_sync_event`: create/update employee profile and status transition.
2. `apply_employee_pay_term_sync_event`: create term or close an existing term after checking date overlap and referenced work entries.
3. `apply_employee_work_entry_sync_event`: create draft; approve only if employee active, term belongs to employee/store, work date is inside the effective interval, and no prior accrual exists; reverse only with reason and no duplicate reversal.
4. `apply_employee_ledger_entry_sync_event`: post allowed non-accrual movement after atomically checking payable/advance balances and idempotency. Prefer combining posting with its receipt in one transaction.

Every RPC must:
- Require `auth.uid()`, active account entitlement, active membership, and an explicit role. Payroll configuration and approvals should be owner/manager; cashier denied.
- Lock in deterministic order: event receipt/key, employee, pay term, work entry, then ledger/balance rows.
- Recalculate financial constraints from server rows, not accept client-computed balances or deltas.
- Enforce same-key/same-payload replay by returning the exact stored result; same-key/different-hash must fail closed.
- Enforce one approval/accrual per work entry with a unique database constraint.
- Write the domain row, mapping, receipt, audit event, and change-feed revision atomically.

## 4. Durable identity, receipt, and mapping

Use the existing concepts, not client-only success flags:
- Receipt unique key: `(store_id, event_key)`; store `event_type`, entity type, local entity ID, remote entity ID, canonical request hash, full result, actor, created timestamp.
- Mapping unique keys: `(store_id, entity_type, local_entity_id)` and `(store_id, entity_type, remote_entity_id)`.
- Proposed entity type values: `employee`, `employeePayTerm`, `employeeWorkEntry`, `employeeLedgerEntry`. These require an additive migration that expands the current mapping constraint; do not silently reuse another entity type.
- A receipt without its mapping (or a mapping without the expected receipt) is an integrity failure, not a reason to create a duplicate.
- If using `sync_event_receipts`, retain its established event-key semantics and do not mix it with `operation_requests` without a deliberate contract. Payroll events should have one authoritative receipt system.

## 5. Outbox and dependency graph

Create Outbox events only after the local Dexie transaction has committed all related local records. Suggested dependencies:
- employee profile before pay term;
- employee and pay term before work entry;
- work entry before approval;
- employee before manual ledger movement;
- original ledger row before reversal.

The queue must retain event ID, event key, payload, payload version, dependency IDs, retry count, next-attempt time, lease token/expiry, and terminal diagnostic. Claim/renew/ack/defer must preserve event identity and payload. A successful RPC response is not enough: validate returned entity type, local ID, remote ID, and event key before saving mapping and acknowledging. A lost response must replay the same key and payload.

Do not dispatch employee events from the current worker until the complete server implementation and compatibility policy are reviewed. A new event name alone is explicitly insufficient.

## 6. Change feed and snapshots

- Add employee, pay-term, work-entry, and ledger rows to the server snapshot with a stable revision watermark.
- Add corresponding change-feed events with monotonic store revision and deterministic ordering.
- Apply remote changes transactionally and idempotently; reject cross-store references and unknown schema versions.
- Hydrate parent employee and pay term before work/ledger children; preserve local IDs through mapping.
- Prevent a snapshot taken at revision R from overwriting local events newer than R. Reconcile Outbox events and feed cursor before declaring bootstrap complete.
- Do not include sensitive employee notes/phone or payroll details in broad cashier snapshots unless the product's role policy explicitly allows those fields. Prefer server-filtered payload projections.

## 7. Conflict and lifecycle rules

- Employee profile edits: optimistic base version; stale updates return conflict with current server version.
- Pay terms: no overlapping effective intervals; close only after proving no work entry exists after the proposed end date.
- Draft work entries: conflict on stale base version; approved entries are immutable.
- Approved work: only reversal compensates; one reversal per original approval.
- Ledger: append-only; never overwrite a balance or prior movement.
- Employee deactivation: block new work and new terms; retain historical payroll and allow only controlled correction/reversal.
- Store transfer/deletion: not supported by implicit cascade; require explicit export/archive and dependency-preserving migration.

## 8. Acceptance gates before enabling

1. Additive isolated migration with RLS, FORCE RLS, indexes, uniqueness, constraints, grants and pinned-search-path SECURITY DEFINER RPCs.
2. Owner/manager positive tests; cashier/non-member/blocked/expired negative tests.
3. Same-key replay, same-key payload conflict, concurrent approval, concurrent payment/advance, overlapping term, close-term-after-later-work, duplicate reversal.
4. Two-device offline creation/approval/replay and snapshot/feed recovery.
5. Backup/restore and schema-version compatibility.
6. Only then add the event union, Outbox creation, dependency mapping, worker dispatch, and hydration paths in a coordinated client release.

**Current state:** local employee/payroll logic exists in Dexie, but the reviewed migration inventory has no employee server schema/RPC/receipt/mapping/feed/snapshot implementation. Cloud sync remains intentionally disabled. This document is a target contract, not implemented behavior.
