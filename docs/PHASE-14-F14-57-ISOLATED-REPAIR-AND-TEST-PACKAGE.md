# F14-57 — Isolated server repair package and acceptance-test execution contract

**Status: DESIGN / TEST SPECIFICATION ONLY — NO IMPLEMENTATION OR EXECUTION.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `b7efa0d3cb2d43968941f7af8ac771b47c490a36`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Related contract:** `docs/PHASE-14-F14-56-VARIANT-SNAPSHOT-FEED-PARITY-CONTRACT.md`

## 1. Purpose and release decision

F14-57 converts the F14-56 findings into an implementation-ready, isolated verification package. It does not close any P1. No migration or application code is created here.

The release decision remains **HOLD** until the server mapping constraint, snapshot union, legacy variant feed backfill, client reference normalization, and isolated concurrency tests all pass.

### Confirmed source facts carried forward

1. The live mapping CHECK omits `productVariant`, while the live variant-create RPC inserts that mapping type.
2. The current effective Phase 10 snapshot function omits `productVariant`; its durable request receipt, idempotency, expiry, row limit, and base-revision behavior must not be regressed.
3. The variant Change Feed trigger uses `capture_store_sync_change()`, which serializes on `store_sync_state`, groups writes by `txid_current()`, and allocates per-revision sequence numbers.
4. The trigger exists for `product_variants`, but it does not retroactively emit feed rows for pre-existing variants.
5. Client snapshot hydration already imports `productVariant` and creates typed mappings, but strict variant-reference checks are missing for stock movement, stock count, and damage records.
6. Incremental apply maps `variantId` in stock movements, but not in damage or stock-count rows. `localReference()` currently falls back to the raw remote ID when a mapping is absent.

## 2. Repair package boundaries

The repair is split into four independently reviewable deliverables. Do not combine all behavior into a single large migration.

| Package | Scope | Depends on |
|---|---|---|
| S1 — mapping type compatibility | Add `productVariant` to the existing mapping entity-type CHECK without removing any supported type | Migration provenance review |
| S2 — effective snapshot correction | Add the variant union arm to the current Phase 10 snapshot function | S1 |
| S3 — legacy variant feed backfill | Emit current variant rows for old cursors using the existing store revision lock | S1; trigger contract review |
| C1 — strict client reference handling | Validate and map all non-null variant references before local writes | S1–S3 server contract |

S1–S3 are server schema changes and must be created as forward-only migrations through the approved Supabase migration workflow. C1 is a separate client change. The implementation must not be activated in production until the full isolated suite passes.

## 3. S1 — Mapping entity-type CHECK repair

### 3.1 Preflight

Before replacing the constraint, an isolated preflight must record:
- the exact current CHECK definition;
- every distinct existing `entity_type` value and its row count;
- all current constraints and indexes on `sync_entity_mappings`;
- RLS enabled/forced state, policies, grants, and table ownership;
- the current mapping writer RPC list and their EXECUTE ACLs.

The preflight must fail if any existing value is outside the proposed allowlist. Do not silently delete, rewrite, or coerce existing mapping rows.

### 3.2 Forward migration behavior

The migration must:
1. preserve every currently allowed entity type;
2. add exactly `productVariant` using the existing camel-case wire identifier;
3. retain store-scoped local identity uniqueness and current remote-alias policy;
4. avoid introducing a global unique constraint on `remote_entity_id`;
5. preserve RLS, policies, grants, ownership, and function ACLs;
6. validate the final CHECK against all existing rows;
7. keep the constraint name stable unless a reviewed reason requires otherwise.

A `NOT VALID` CHECK is not a compatibility workaround: it still rejects new `productVariant` rows. The migration's final state must be validated.

### 3.3 S1 isolated tests

Add assertions to a dedicated pgTAP suite:
- `productVariant` is accepted;
- every previously supported type is still accepted;
- an unknown type is rejected;
- an invalid type cannot be inserted through an authenticated RPC path;
- the existing same-store/local-ID uniqueness rule remains enforced;
- permitted many-to-one remote aliases remain possible where the current contract requires them;
- no new remote uniqueness rule is accidentally introduced;
- RLS and grants are unchanged;
- anon/PUBLIC still cannot execute privileged mapping writers.

## 4. S2 — Effective Phase 10 snapshot correction

### 4.1 Source-of-truth rule

Build the forward migration from the **effective current Phase 10** `begin_store_snapshot` body. Do not restore the older function body from the variant-era migration.

The corrected function must preserve:
- `phase10_private.store_snapshot_requests` durable request tombstones;
- store + authenticated user + request-key identity;
- same-key retry returning the existing snapshot;
- changed or finished request behavior;
- request-key validation;
- expiry and cleanup semantics;
- the 100,000-row maximum;
- `store_sync_state` row lock and exact `base_revision` capture;
- the current snapshot page/read/finish contract;
- current owner, SECURITY DEFINER status, fixed search_path, and EXECUTE ACL;
- existing private-table RLS and grants.

Add only the missing `productVariant` union arm, scoped to the requested store and serialized as `to_jsonb(product_variants)`. Do not change entity names or row shape.

### 4.2 Snapshot assertions

The isolated snapshot suite must verify:
1. A store with at least two variants returns both as `productVariant`.
2. Each row's `entity_id` equals `row_data.id`.
3. Each row belongs to the requested `store_id`.
4. Each variant's `product_id` points to a product in the same store.
5. Variants from another store never appear.
6. Archived variants are represented consistently with the table's existing snapshot semantics; do not silently filter them.
7. The reported `total_rows` includes variants.
8. Existing pagination, maximum page size, row limit, and snapshot immutability remain intact.
9. Same request key returns the same snapshot ID and base revision.
10. Finished/expired request keys retain their current fail-closed behavior.
11. Snapshot authorization and ACL behavior remain unchanged.

## 5. S3 — Idempotent legacy variant feed backfill

### 5.1 Required receipt

The backfill requires a durable receipt keyed by:
- store ID;
- entity family `productVariant`;
- protocol version (for example, integer version 1).

The receipt is operational metadata, not a business movement. It must live in a non-exposed schema, have no client Data API access, and be writable only through the controlled migration/backfill path. Preserve completed receipts permanently unless a separately reviewed retention policy is approved.

### 5.2 Per-store transaction algorithm

For each store, in one PostgreSQL transaction:

1. Acquire the same `store_sync_state` row lock used by `capture_store_sync_change()`. Create the state row first if absent.
2. Check the durable receipt while holding that lock.
3. If a completed receipt exists for this store/protocol, return without allocating a revision or writing feed rows.
4. If the store has no product variants, record a completed zero-row receipt without allocating an empty feed revision.
5. Otherwise increment the store revision exactly once.
6. Insert one `store_sync_transactions` record using the current transaction identity (`txid_current()`).
7. Insert one `upsert` Change Feed row for each current `product_variants` row in the store:
   - `entity_type='productVariant'`;
   - `entity_id=product_variants.id`;
   - `row_data=to_jsonb(product_variants)`;
   - deterministic `sequence_no` ordering by stable variant ID;
   - same store, revision, and transaction identity.
8. Mark the durable receipt complete with the row count and allocated revision.
9. Commit the receipt and all feed rows atomically.

The backfill must include every current variant row using the same inclusion semantics as the snapshot, including archived rows if they remain present in `product_variants`.

### 5.3 Concurrency requirements

The backfill must serialize on the same per-store revision row as the existing trigger. Do not introduce a second revision allocator.

Required two-session outcomes:
- An insert/update committed before the backfill obtains the state lock is represented by its normal feed event and by the backfill's current-row upsert if still present. The duplicate upsert is permitted because it is a master-data replacement, not a financial event; it must not create a second variant or a financial/inventory movement.
- A write whose trigger is waiting for the backfill lock is emitted in a later revision after the backfill commits.
- A write committed after the backfill receives its own later revision.
- No write can be absent from both the backfill and normal feed.
- A failed backfill transaction leaves neither partial feed rows nor a completed receipt.
- Replaying a completed backfill creates no new revision and no duplicate backfill rows.

Do not reset cursors, delete feed history, skip revisions, or synthesize sales, purchases, stock movements, cash movements, or debts.

### 5.4 Backfill operational safety

Before running against any production store in a future separately authorized release:
- estimate variant row counts and expected feed growth;
- confirm feed retention will preserve new rows for supported cursors;
- estimate lock duration and transaction size;
- ensure snapshot and pull clients can handle the new entity;
- record per-store receipt counts and allocated revisions;
- prepare an abort plan that does not delete already committed feed history.

The backfill is not approved for production execution by F14-57.

## 6. C1 — Client strict reference handling

### 6.1 Snapshot hydration

Extend validation so every non-null `variantId` in:
- sale lines;
- purchase lines;
- sale-return lines;
- purchase-return lines;
- stock movements;
- stock counts;
- damages

must resolve to one imported variant in the same store, and that variant's `productId` must equal the owning record's `productId`.

A null/absent variant ID remains valid for product-only records. Do not infer or create a default variant.

Validation must complete before the existing single IndexedDB write transaction begins. Invalid snapshot input must leave all destination tables, mappings, cursors, and Outbox rows unchanged.

### 6.2 Incremental Change Feed

For non-null variant references in stock movement, stock count, and damage records:
- require a typed `productVariant` mapping;
- convert remote variant ID to the correct local variant ID;
- verify the mapped variant belongs to the same store and parent product;
- reject missing, ambiguous, wrong-store, or wrong-parent mappings;
- do not fall back to the raw remote UUID.

A failure must abort the entire revision transaction, including staged mappings, business rows, and cursor update. The cursor must remain at the previous revision.

This stricter behavior must be introduced without changing unrelated fallback semantics until those are separately reviewed. However, all required product/variant references must fail closed.

## 7. Isolated test package

### 7.1 PostgreSQL pgTAP suite

Proposed new suite: `supabase/tests/230_product_variant_sync_contract.test.sql`.

It should reuse the repository's existing pgTAP conventions and transaction rollback structure. It must use synthetic users, stores, products, variants, and line records only.

Test groups:
- CHECK constraint compatibility and negative cases;
- variant create RPC success, same-key replay, changed-payload rejection, and atomic rollback;
- snapshot inclusion, identity, store isolation, pagination, and request idempotency;
- feed backfill receipt, revision allocation, row ordering, replay, empty-store behavior, and failure rollback;
- RLS, SECURITY DEFINER, fixed search_path, and EXECUTE ACL parity;
- no duplicate business or inventory effect from duplicate master-data upserts.

The pgTAP suite alone does not prove true two-session concurrency.

### 7.2 Two-session PostgreSQL harness

Use two independent database sessions in an isolated Supabase/PostgreSQL environment. Coordinate with explicit barriers; do not simulate concurrency in one transaction.

Required schedules:
1. Backfill locks store state; variant insert begins and waits; backfill commits; insert trigger writes next revision.
2. Variant insert commits before backfill locks state; backfill sees the row and emits its upsert.
3. Variant update waits behind backfill and is visible in a later revision.
4. Two concurrent backfill invocations for the same store result in one receipt/revision.
5. A transaction abort during backfill leaves no receipt and no partial change-log rows.
6. Two stores backfill independently without sharing revision counters.
7. Snapshot creation races with variant insert/update: the change is either represented at or before the snapshot base, or appears in the feed after that base; never lost between snapshot and pull.

Capture each session's SQL statements, transaction boundaries, lock waits, revisions, transaction IDs, and final ordered feed rows. Do not infer concurrency correctness from sequential pgTAP assertions.

### 7.3 Client tests

Extend the existing hydration and incremental-apply test suites:
- valid snapshot with variants and all seven reference families succeeds;
- missing variant reference fails before any IndexedDB writes;
- wrong parent product fails;
- cross-store variant fails;
- damage variant is normalized to local ID;
- stock-count variant is normalized to local ID;
- stock-movement variant continues to normalize correctly;
- missing mapping aborts the whole revision;
- cursor remains unchanged after failure;
- staged mappings and partial entity writes are rolled back;
- replay of a successful revision is idempotent;
- legacy product-only records with null variant ID remain valid.

## 8. Test and rollout gates

A release candidate cannot advance unless all gates pass with recorded evidence:

| Gate | Required evidence |
|---|---|
| G1 mapping schema | Validated CHECK includes all supported types and productVariant |
| G2 variant create | Success, same-key replay, changed-payload rejection, atomicity |
| G3 snapshot | Every current variant present with correct store/entity/parent identity |
| G4 feed backfill | One durable receipt per store/protocol and no replay duplication |
| G5 revision serialization | Two-session concurrency proof |
| G6 snapshot/feed boundary | No missing changes across base_revision |
| G7 hydration | Strict validation before local writes |
| G8 incremental apply | Typed mapping and parent validation for every variant reference |
| G9 rollback | Failed revision leaves no partial rows or cursor advancement |
| G10 security | RLS, owner, search_path, ACLs and non-exposed receipt table verified |
| G11 compatibility | Supported client versions and stale-client behavior documented |
| G12 regression | Existing snapshot, feed, identity, return, inventory, and financial suites pass |

Any failure leaves variant sync and portable relink disabled.

## 9. Rollback and recovery policy

- S1 rollback must not delete existing mapping rows. If the CHECK repair is rolled back, do so only after variant writes are disabled and after confirming no `productVariant` mapping rows exist; otherwise preserve the forward-compatible constraint.
- S2 rollback must not restore the old pre-Phase-10 function. The old function lacks current request-tombstone guarantees. If the new function fails, keep the current Phase 10 function or apply a corrected forward replacement.
- S3 rollback must never delete committed Change Feed rows or decrement revisions. Disable further backfill invocations and fix forward. A completed receipt is the replay barrier.
- C1 rollback must not re-enable unsafe raw-remote-ID fallback for non-null variant references while variant sync is enabled. If client behavior must be rolled back, disable variant sync/relink first.
- Never manually advance or reset a device cursor to bypass a failed revision.
- Never rebuild historical balances from current product quantities or prices.

## 10. Required implementation order

1. Reconcile F14-54 migration provenance and retain current live migration ledger.
2. Create and review S1 migration through the official Supabase migration workflow.
3. Add and pass S1 pgTAP assertions in an isolated database.
4. Create S2 forward snapshot migration preserving the current Phase 10 function contract.
5. Add and pass snapshot tests.
6. Design and implement S3 durable receipt/backfill; prove with two independent sessions.
7. Implement C1 strict local reference validation/normalization.
8. Run all PostgreSQL, client, IndexedDB, security, and regression suites in isolation.
9. Review client-version compatibility and supported deployment order.
10. Only after all evidence is complete, request separate approval for production migration and activation.

No historical migration may be renamed, retimestamped, marked applied, or replayed to repair the current schema. New migration filenames must be generated by the approved Supabase CLI workflow; do not hand-invent timestamps or migration versions.

## 11. Explicit non-claims and scope

F14-57 is a source-based implementation and test specification only. No migration file, SQL, TypeScript, test code, or runtime code was created. No SQL was executed against production for this task. No database object, data, project setting, store, account, cursor, or feed row was changed.

No tests, lint, typecheck, build, local Supabase, isolated PostgreSQL, IndexedDB, browser, multi-tab, or device execution occurred. No changes were made to `src/domain/`, `src/data/`, `supabase/migrations/`, stores/accounts, `master`, or Vercel. F14-04 remains unchanged. Variant sync and portable relink remain **HOLD**; Phase 14 remains **NOT VERIFIED / HOLD**.

**Disposition: F14-57 ISOLATED SERVER REPAIR PACKAGE AND ACCEPTANCE-TEST CONTRACT RECORDED — IMPLEMENTATION AND PRODUCTION ACTIVATION NOT AUTHORIZED.**
