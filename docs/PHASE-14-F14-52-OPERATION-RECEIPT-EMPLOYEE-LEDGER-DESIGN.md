# F14-52 — Server operation receipt and employee-ledger integrity design

**Status: SCHEMA / RPC DESIGN ONLY — NOT IMPLEMENTED OR EXECUTED.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `8e7d0eb8076a770719fc1393880216475e78f31f`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Purpose

Define the server-side integrity design required before implementing employee synchronization and complete operation provenance. This design builds on the current server concepts:
- `operation_requests`: user/business command idempotency;
- `sync_event_receipts`: device-to-cloud event replay protection;
- `sync_entity_mappings`: local-to-remote identity mapping;
- `audit_logs`: server-side actor/reason/effect audit;
- business tables and the Change Feed.

These are separate responsibilities. Do not collapse all keys into one field or assume one receipt type proves the other.

**No SQL is proposed for immediate application.** Migration history remains unreconciled under F14-51. This document is a design contract only.

## 2. Two receipt layers and their identity scopes

### 2.1 Business operation receipt — `operation_requests`

One record represents one user-authorized business command, such as a sale, payment, employee payment, or reversal.

Current foundation fields include:
- store ID;
- idempotency key;
- operation type;
- request hash;
- result ID;
- status;
- actor;
- created/completed timestamps.

Required logical additions or equivalent receipt projection:
- canonicalization/hash version;
- normalized request fingerprint;
- immutable result type and result ID;
- result fingerprint;
- committed store revision;
- completion timestamp;
- explicit effect-graph version and manifest reference.

Unique key remains `(store_id,idempotency_key)`.

### 2.2 Sync event receipt — `sync_event_receipts`

One record represents one transport event from a device Outbox. Current source already has unique `(store_id,event_key)`, event type, entity type, local/remote IDs, result JSON, request hash, and actor.

Required semantics:
- event receipt is scoped by store and stable Outbox event key;
- same key + same canonical event returns the exact prior result;
- same key + different event type, entity identity, or payload fingerprint fails closed;
- the receipt links to the business operation receipt where the event represents an existing business command;
- receipt insertion, business effects, mappings, audit evidence, and feed revision commit atomically.

A sync event must not create a second business command identity when it merely transfers an already-recorded local operation. The operation key and event key may be equal in some current flows, but their namespaces and meanings must remain explicit.

### 2.3 Do not treat MD5 request hashes as a universal graph proof

Current migration sources use MD5 over selected JSONB arguments for several RPC receipts. This is existing behavior, not proof that every effect or wrapper-only field is included.

Before any migration:
- define canonical payload bytes and version;
- inventory every business argument and wrapper-only identity/base snapshot;
- include all values that can alter business effects;
- exclude transport-only values only when the contract explicitly says they do not affect the result;
- prove changed-payload same-key replay is rejected;
- verify the required hash function/extension on the target schema; do not assume an extension exists.

A matching hash only proves equality of the values included in that hash. It does not prove effect-graph completeness.

## 3. Proposed operation-effect manifest

Use an immutable manifest attached to each completed business receipt. This can be a normalized child table (preferred for queryable reconciliation) or a strictly versioned JSONB structure if atomic cardinality checks are equivalent.

Logical fields per effect:
- store ID;
- business operation receipt ID;
- ordinal;
- effect role (primary, child, cash, stock, debt, allocation, audit, reversal, reference);
- entity type;
- local entity ID where applicable;
- remote entity ID;
- expected content fingerprint;
- whether the effect is mandatory.

Required constraints:
- unique operation + ordinal;
- unique operation + effect role + typed entity identity where the role expects one;
- all referenced entities belong to the same store;
- receipt cannot transition to completed until every mandatory effect is present;
- no effect may be attached to two unrelated operation receipts unless the domain contract explicitly allows shared reference entities;
- effects are append-only after completion; corrections use a new operation/reversal.

The manifest must enumerate the full graph, not only the root invoice. For a sale, for example, it must account for sale, lines, stock movements, optional debt, cash movement where cash was received, and audit evidence as required by the authoritative RPC. For a payment it must account for payment, each allocation, debt balance effects, cash movement, and audit.

## 4. Transaction lifecycle

Proposed state machine:

1. Authenticate actor and authorize role/store membership.
2. Validate request shape, integer amounts, typed references, and stable idempotency key.
3. Canonicalize payload using a versioned server routine.
4. Insert or lock `operation_requests` row scoped by store/key.
5. If completed and hash matches, return stored result and manifest; perform no writes.
6. If same key has a different hash/type, hard conflict.
7. Acquire domain locks in documented stable order.
8. Validate all current state, dependencies, base revisions, and business invariants.
9. Write primary rows and all side effects.
10. Write audit/provenance rows and operation-effect manifest.
11. Write sync event receipt/mappings if the command is arriving from a device Outbox.
12. Ensure Change Feed triggers record all public replicated entities under one committed store revision.
13. Store immutable result and mark operation completed.
14. Commit all steps in one PostgreSQL transaction.

A thrown exception must roll back the entire graph. A lost response after commit must replay from the same receipt. A stale or partial graph must not be acknowledged by the client as successful.

## 5. Employee server schema constraints

The Phase 6 migration source on another branch already contains useful schema controls. Preserve and verify them if that migration is formally reconciled; do not copy or reapply it blindly.

Required employee table family:
- `employees`;
- `employee_pay_terms`;
- `employee_work_entries`;
- `employee_ledger_entries`.

Required database constraints:
1. Store-scoped primary/reference integrity for every employee relation.
2. Unique `(store_id,idempotency_key)` on work entries and ledger entries.
3. Unique `(store_id,work_entry_id)` for the wage-accrual row, with an explicit decision for NULL semantics.
4. Unique partial `(store_id,reversal_of_id)` where reversal target is not NULL.
5. Ledger movement-type checks that bind `amount_yer`, `payable_delta`, and `advance_balance_delta`.
6. Reversal trigger/constraint validates same employee/store, non-reversal original, equal amount, exact opposite deltas, and mandatory reason.
7. Foreign keys use delete restriction; employee history is never cascaded away.
8. Pay-term effective intervals cannot overlap for the same employee. A server transaction must serialize interval changes and validate approved work; an application-only overlap check is insufficient.
9. Money values are bigint safe integers in YER. Work quantities are positive integers with an explicit rounding policy matching the authoritative payroll calculation.

### 5.1 Append-only policy

After insertion, ledger entries cannot be updated or deleted by authenticated clients. Pay-term and work-entry changes must use controlled RPC state transitions. If a ledger correction is required, append a reversal/correction linked to the original.

Employee profile fields and status may be mutable under owner authorization, but changing status cannot delete or rewrite pay terms, work history, or ledger history.

## 6. Employee command RPC contracts

| RPC command | Lock order | Receipt/effect requirements |
|---|---|---|
| create employee | store/employee namespace | operation receipt + employee row + feed revision |
| update employee/status | employee row | base-version CAS + receipt; history unchanged |
| create pay term | employee row, then pay terms ordered by effective date | validate non-overlap; close previous term + insert next term atomically |
| close pay term | employee row, then pay term | base-version CAS; no approved work beyond effective end |
| record work | employee row, pay term row | stable intent; create draft work row once |
| approve work | employee row, pay term row, work row | transition draft→approved and create exactly one wage accrual ledger entry in one transaction |
| post bonus/payment/deduction/advance/repayment/recovery | employee row, then ledger history | stable intent; recompute balances under serialized lock; validate signed deltas |
| reverse ledger entry | employee row, original ledger row | unique one-reversal rule; exact opposite deltas; reason; append-only result |

The lock order must be consistent across all employee commands. If an operation touches multiple employees, sort employee IDs before locking. No command may calculate an available payable/advance balance before acquiring the serialization lock.

### 6.1 Stable idempotency

Every command must use a durable intent key created before the local command begins. Never use:
- employee + description + date + amount as the only key;
- a new random key each time a reversal button is pressed;
- the database row UUID as a substitute for the intent identity.

Two legitimate payments with identical employee, date, description, movement type, and amount must be allowed when they have distinct persisted intent keys. Replaying the same key must return the same ledger entry.

### 6.2 Wage accrual

Approval must validate:
- work is still draft;
- employee is active and belongs to the store;
- pay term belongs to that employee/store;
- work date is within the effective term;
- work unit and quantity are valid;
- the amount calculation and rounding rule are versioned and deterministic.

Then insert one wage-accrual ledger entry whose `work_entry_id` references the approved work row and whose idempotency key is linked to the approval intent. Update work status in the same transaction. If a duplicate approval arrives, return the original ledger entry; never insert another.

### 6.3 Ledger movement and reversal

For every movement type, the server computes signed deltas from an explicit ruleset; the client does not submit arbitrary signed deltas. Under the employee lock, validate current balances and policy before insertion.

For reversal:
- lock employee and original entry;
- reject missing, cross-store, cross-employee, or reversal originals;
- reject if a reversal already exists;
- calculate exact opposite deltas;
- validate the resulting balances;
- insert reversal with a stable intent key and original linkage;
- preserve the original row unchanged.

## 7. RLS and RPC security

- All employee tables use RLS and appropriate store/role predicates.
- Direct client INSERT/UPDATE/DELETE/TRUNCATE on ledger, work entries, and pay terms remains denied.
- Prefer SECURITY INVOKER where feasible.
- If SECURITY DEFINER is necessary, set a fixed safe search_path, validate `auth.uid()`, check membership and exact role inside the function, revoke PUBLIC/anon EXECUTE, grant only to authenticated, and verify function owner/ACL after migration.
- Do not trust user-editable metadata as an authorization source.
- Every operation receipt and audit row records actor from authenticated server context, never a client-supplied actor ID.
- Receipt/effect tables are not directly exposed for arbitrary authenticated writes or reads; access through narrowly scoped RPCs or a validated feed projection.

## 8. Audit and feed projection

Server receipt and audit evidence must be immutable and retrievable by authorized store members through a bounded projection. Do not expose internal request payloads or private fields wholesale.

For each committed operation, feed projection should carry enough data to reconstruct:
- operation type and identity;
- receipt identity and commit revision;
- mandatory effect identities and cardinalities;
- audit action/reason reference;
- reversal relationships.

The feed projection may redact sensitive request details, but must preserve stable identifiers and a verifiable content fingerprint. Snapshot and incremental feed must have the same entity schema/version and coverage.

## 9. Acceptance fixtures

Before implementation can be accepted, isolated tests must prove:
1. same operation key + same payload returns same result and effect manifest;
2. same operation key + changed payload fails;
3. same event key + changed entity ID fails;
4. transport replay does not create a second business operation;
5. business receipt and event receipt commit atomically;
6. missing mandatory effect prevents completed receipt;
7. lost response after commit replays exact prior result;
8. two concurrent employee payments with different keys serialize and preserve valid balances;
9. same-key employee payment replay inserts one ledger entry;
10. identical-value distinct employee payments with different keys both persist;
11. two concurrent work approvals create one wage accrual;
12. work approval with stale pay term fails without partial work/ledger update;
13. two concurrent reversals create exactly one reversal;
14. reversal with changed payload/key mismatch fails;
15. invalid movement-type signed deltas rejected by DB;
16. pay-term overlap racing across sessions cannot commit;
17. employee/pay-term/work/ledger cross-store references rejected;
18. employee feed revision contains all required typed mappings;
19. missing mapping blocks the complete affected revision;
20. receipt/audit projection is complete and authorized;
21. snapshot and feed reproduce the same operation/effect graph;
22. all money values remain integer YER.

## 10. Dependency gates

F14-52 does not resolve the migration history mismatch identified in F14-51. Before any implementation:
- obtain authoritative current migration ledger;
- identify whether payroll migration was applied, excluded, or replaced;
- recover trusted source/body/checksum for every relevant migration;
- reconcile day-close migration presence;
- establish target PostgreSQL version/extensions and current schema state through separately authorized read-only inspection;
- update all source, feed, snapshot, mapping, RLS, and tests together on an isolated branch.

No official migration filename, timestamp, SQL body, or applied status may be invented.

## 11. Explicit non-claims and scope

This is a logical schema/RPC contract, not a migration. No database connection, SQL execution, DDL, source code, `src/domain/`, `src/data/db.ts`, Supabase project, production records, store/account data, `master`, or Vercel was changed. No tests/lint/typecheck/build/browser/device execution was performed.

F14-04 remains unchanged. Portable relink remains disabled.

**Disposition: F14-52 RECEIPT + EMPLOYEE LEDGER DESIGN RECORDED / IMPLEMENTATION HOLD. Phase 14 remains NOT VERIFIED / HOLD.**
