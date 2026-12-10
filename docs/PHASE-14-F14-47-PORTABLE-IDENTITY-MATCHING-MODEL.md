# F14-47 — Portable import identity and reconciliation matching model

**Status: DESIGN ONLY — NOT IMPLEMENTED.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Required base:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Precondition HEAD:** `f4f7e9c69c0689d56f7fd8316447516afc4d70e8`  
**Scope:** Read-only source review and protocol documentation. No runtime code, SQL, migrations, Supabase project, production data, `src/domain/`, database schema, sync activation, `master`, or deployment changes.

## 1. Decision

A portable archive needs three separate identity layers. They must never be collapsed into one UUID or one content hash:

1. **Source-record identity** — identifies a row inside the imported archive.
2. **Business-operation identity** — identifies the historical user action and its ledger effects.
3. **Target-cloud identity** — identifies the authoritative row in the selected cloud store.

The recommended source identity is the tuple:

`(import_session_id, source_store_id, entity_type, source_local_id)`

The archive's `source_store_id` and row IDs are provenance labels only. They do not prove ownership, target-store membership, or that a target row is the same record.

The server must allocate or confirm target IDs and return an explicit mapping result. A client must never infer a remote ID from UUID equality, matching names, timestamps, barcode, amount, quantity, or a content digest.

## 2. Existing implementation evidence

Read-only review of the current branch found:

- Portable export contains 26 business/audit/workflow tables and excludes `syncOutbox`, `syncEntityMappings`, `syncCursors`, and `operationIntents`.
- The portable store retains its business `id` but is changed to `pending_link`; source `ownerUserId` and `syncBootstrap` are removed.
- `syncEntityMappings` is keyed by store, entity type, and local ID; lookup by remote ID is also store/entity scoped.
- `saveSyncEntityMapping()` rejects an existing local ID mapped to a different remote ID and rejects a remote ID already mapped to another local ID. It does not make a source archive's omitted mapping recoverable.
- `operations` rows retain business operation metadata including `idempotencyKey`, operation type, and reference ID. That key is valuable provenance, but an archive copy alone does not prove that the target cloud has a matching committed server receipt or that every side effect belongs to that operation.
- The current ordinary Outbox has its own event identity and idempotency key. Those rows are deliberately absent from a portable archive and must not be recreated from historical business rows.
- Existing first-link cloud binding requires the original setup flow and an empty server snapshot. It is not a merge/import contract.

These facts support a strict matching protocol; they do not prove a live cloud match or server-side import capability.

## 3. Identity model

### 3.1 Source-record key

Every staged source row receives a server-side source key:

- `import_session_id`: server-generated, immutable session identifier.
- `source_store_id`: store ID inside the archive, treated as untrusted provenance.
- `entity_type`: allowlisted table/entity family.
- `source_local_id`: row's original local primary key.

The tuple is unique within staging. Re-uploading the same row to the same session is idempotent only when its canonical row digest is unchanged. Reusing the tuple with changed content is a hard conflict.

A different import session is a different source namespace even if the archive repeats the same UUIDs. Session identity must not be replaced by a client-supplied source namespace.

### 3.2 Business-operation key

Financial and stock effects require a separate operation-level identity. Candidate evidence, in descending order of strength:

1. A server-issued import receipt or an existing authoritative server receipt that proves the operation and its committed effects.
2. An exact server-side operation-request identity with matching store scope, operation family, idempotency key, and canonical request fingerprint.
3. A verified source operation record plus a complete, server-validated relationship to every expected invoice, payment allocation, debt, cash movement, stock movement, return, cancellation, or employee-ledger effect.
4. Descriptive similarity only — never sufficient to deduplicate or authorize a merge.

The portable `operations.idempotencyKey` is evidence for investigation, not proof by itself. The current portable archive does not include Outbox events, server receipt rows, source entity mappings, or a trusted source cursor. Therefore it cannot independently establish that a source operation was accepted by the cloud, nor that the cloud has not changed since export.

No new Outbox event may be synthesized from an imported historical operation. No historical key may be replaced with a newly generated key to make a replay succeed.

### 3.3 Target-cloud key

The target identity is:

`(target_store_id, entity_type, target_remote_id)`

It is obtained only from the authenticated server-side reconciliation result. The authenticated user's active owner membership must be checked by the server for every prepare, inspect, stage, validate, approve, commit, and receipt-read action.

The source store ID is not a substitute for target authorization. The archive cannot transfer an owner, role, membership, or device identity.

### 3.4 Mapping contract

A committed import must return a complete, typed mapping set:

`source-record key -> target remote ID`

The mapping set must:
- cover every imported row that participates in normal sync or is referenced by another imported row;
- be unique by source key;
- reject one source key mapping to multiple target IDs;
- reject one target ID being assigned to multiple source rows of the same entity family unless the server explicitly proves they are aliases under a separately documented rule;
- preserve entity type and target store scope;
- include mapping disposition: `matched_existing`, `created_new`, or `blocked`;
- include evidence/receipt reference for `matched_existing`;
- be committed atomically with the import receipt and target revision.

A missing, extra, ambiguous, or contradictory mapping blocks local apply and sync activation. The destination must not guess or repair mappings by matching UUID strings.

## 4. Matching classifications

The reconciliation engine must classify each source row and related operation. Classification is descriptive; it is not automatic permission to merge.

| Classification | Meaning | Default action |
|---|---|---|
| `exact_proven_match` | Server evidence proves same source operation/record and same canonical content | Reuse existing target identity; retain proof |
| `same_identity_changed_content` | Same authoritative identity, divergent canonical content | HOLD |
| `source_only` | No authoritative target counterpart found | Stage only; commit requires policy approval |
| `target_only` | Target row has no source counterpart | Preserve target; never delete |
| `possible_duplicate` | Similar business fields, but no shared authoritative identity | HOLD for review |
| `identity_collision` | Same source key or candidate target ID conflicts across rows/entities | Reject session |
| `reference_gap` | A parent/child or ledger reference cannot be mapped unambiguously | Reject commit |
| `unsupported_record` | Unknown schema/entity/movement type or unsupported version | Reject session |
| `history_overlap_unproven` | Financial/stock histories overlap but common origin/order cannot be proven | HOLD |
| `concurrent_target_change` | Target revision changed after reconciliation snapshot | Recompute and re-approve |

### Similarity is not identity

The following fields may help generate review candidates, but never authorize automatic deduplication:

- product name, barcode, category, price, variant attributes;
- customer/supplier name or phone;
- invoice number, date, total, or line composition;
- payment amount/date/debt allocation;
- cash amount, movement type, note, or timestamp;
- stock quantity, movement amount, or product label.

Two legitimate sales can have identical totals and timestamps. Two different products can share a barcode due to data-entry errors. A retry can produce the same operation key only when the original key and server-side fingerprint contract are proven. The matcher must prefer a false-positive HOLD over silently merging distinct financial actions.

## 5. Financial and stock operation graph

The reconciliation unit is not a single row. It is a complete operation graph.

For each source operation, stage and validate:
- operation marker and idempotency key;
- primary document (sale, purchase, payment, return, cancellation, expense, withdrawal, stock count, damage);
- document lines and variants;
- debt creation/settlement and payment allocations;
- cash account and cash movements;
- stock movements and affected product/variant aggregates;
- employee ledger effects where applicable;
- all foreign-key/reference edges and store ownership.

The server must compute a canonical graph digest from normalized, typed data. It must not trust a client-provided digest without recomputing it.

A graph can be classified as an exact duplicate only when authoritative evidence proves the same logical operation and the full effect graph is consistent. Matching the invoice header while a payment allocation or stock movement differs is a conflict, not a partial match.

Balances and aggregates are derived validation outputs, not identity keys. Never add imported balances to cloud balances. Never replay imported movements as new events. Never replace append-only history with a computed opening balance unless a separate, explicitly approved migration defines that transformation and proves it does not coexist with the original history.

## 6. Reconciliation algorithm contract

1. Validate archive version, exact manifest, checksum, table counts, row shapes, source-store consistency, and references locally.
2. Create/reuse a durable server import session scoped to authenticated owner + target store + request key + manifest digest.
3. Upload source rows to isolated staging under source-record keys. Duplicate chunk/row upload is accepted only with identical canonical content.
4. Server independently validates row counts, digests, types, ownership references, safe-integer YER amounts/quantities, operation graph completeness, and allowed entity families.
5. Capture a target revision/snapshot boundary and inspect authoritative target records and receipt evidence.
6. Classify all records and operation graphs. Do not write to live business tables during matching.
7. Produce a deterministic report with per-table counts, exact matches, source-only/target-only records, possible duplicates, divergent rows, operation-graph overlaps, missing references, balance/stock reconciliation deltas, and target revision.
8. Require explicit owner approval bound to the exact report digest, manifest digest, target store, target revision, and protocol version.
9. At commit, enforce revision compare-and-swap or an independently proven target freeze. If target changed, invalidate approval and recompute.
10. Commit the allowed import atomically with a durable receipt and complete mapping set. Same session/key/payload returns the same receipt; changed manifest, report, approval, or payload is rejected.
11. Apply the receipt, mappings, and exact server-issued cursor/baseline locally in one Dexie transaction. If any component fails, leave the imported business database sync-disabled.
12. Enable ordinary sync only after local receipt verification, complete mapping validation, and cursor persistence all succeed.

## 7. Identity strategy decision still required

This design deliberately does not silently choose between two materially different import products:

- **Continue the existing cloud store:** requires proof of common history and a server revision relationship. Because portable export omits source cursor and mappings, many archives will be impossible to reconcile safely. HOLD is the default.
- **Create a separate cloud store from archive:** requires a dedicated import operation that assigns a new store identity and maps every imported record into that namespace. It must preserve history without generating duplicate operational effects. This is a separate product path, not ordinary linking.

Recommended default for a first implementation: do not merge a portable archive into a populated cloud store. First support only an explicitly selected, empty, newly created target store through a dedicated server-side ledger import contract, if and only if its full history and mapping invariants can be proven. Even this path remains unimplemented and unauthorized until separately reviewed.

## 8. Failure and recovery rules

- Prepare/upload/validate timeout: retry the same session and request key; do not create a new key after an uncertain result.
- Same source key + changed row digest: reject and mark session `needs_review`.
- Concurrent prepare or commit: one durable session/receipt; all identical callers read the same result.
- Target revision changed after approval: invalidate report/approval and re-run matching.
- Partial staging: resume idempotently or expire staging; never expose partial rows in live tables.
- Commit succeeded but response was lost: read the same immutable receipt; never recommit under a new key.
- Local Dexie apply failed: leave imported rows intact but sync disabled; retry applying the same receipt and exact mappings.
- Missing mapping, receipt, cursor, or protocol version: fail closed.
- No automatic rollback by deleting committed ledger history. Any post-commit correction must use a separate audited compensating operation.

## 9. Required isolated acceptance tests

### Identity and mapping
- Same source tuple + same row digest is idempotent.
- Same source tuple + changed digest is rejected.
- Same UUID in two import sessions does not imply same source identity.
- Same UUID across entity types does not collide silently.
- Local-to-remote mapping cannot be changed after creation.
- Remote-to-local mapping cannot alias another source row without an explicit server proof.
- Missing, duplicate, extra, cross-store, or wrong-entity mapping blocks local apply.
- UUID equality alone never creates a `matched_existing` classification.

### Operation graph and duplicate prevention
- Same operation key + same authoritative request fingerprint resolves to one logical operation.
- Same operation key + changed fingerprint is rejected.
- Similar invoice/payment/stock movement with different authoritative identity is classified as possible duplicate/HOLD, not silently merged.
- Partial graph match (invoice matched, payment or stock movement unmatched) blocks commit.
- Every imported financial/stock row is accounted for by exactly one validated operation graph or an explicit documented non-operation classification.
- No imported historical row generates a normal Outbox event.

### Concurrency and recovery
- Concurrent prepare, row upload, validation, approval, and commit are idempotent.
- Target mutation after report generation invalidates approval through revision CAS or proven freeze.
- Commit/lost response returns the same receipt.
- Local apply interruption leaves destination unchanged or in a clearly sync-disabled recovery state.
- No push/pull occurs before receipt + complete mappings + server cursor are atomically applied.

### Ledger invariants
- Sales, purchases, returns, cancellations, payments, allocations, debts, cash movements, stock movements, variants, and employee ledger entries reconcile exactly.
- Cash, debt, inventory quantity/value, and employee balances do not change merely because the same historical graph is recognized as already present.
- No duplicate financial/stock effects under repeated or concurrent commit.
- YER amounts and quantities remain safe integers under server validation.

## 10. Open gates and explicit non-claims

F14-47 does not implement an identity matcher, staging tables, import RPCs, server receipts, ID allocation, mapping creation, local apply, or sync activation. It does not establish that the current cloud database has the necessary receipt evidence or a safe way to reconstruct missing source mappings.

No test, lint, typecheck, build, browser IndexedDB, isolated database, Supabase, or device test was run. The document is a design contract only.

**Disposition:** F14-47 design recorded; implementation and proof remain HOLD. Keep portable imports local-only. Do not bypass `pending_link`, create setup markers, push historical rows, invent a cursor, or merge into a populated cloud store.
