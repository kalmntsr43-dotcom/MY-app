# Phase 10 — Snapshot expiry, idempotency, and completion design

Date: 2026-12-10  
Branch: `feature/phase-10-store-onboarding-2026-12-09`  
Design baseline: `c2b86c04af2eb2f8e47e4986c1d7097e951fe734`

Status: **design only; no migration, application code, SQL test, or live database was changed or executed by this document.**

## 1. Confirmed failure mechanism

The current implementation in `20261208191440_store_incremental_change_feed.sql` deletes every expired row from `public.store_sync_snapshots` before it looks up the unique tuple `(store_id,user_id,request_key)`. The tuple's unique constraint therefore cannot preserve request identity after expiry. A retry using the same key can insert a new snapshot and materialize a different `base_revision`.

This is unsafe for a caller that interprets the request key as a replay identity. A new base revision is not a replay of the original cursor boundary.

The 24-hour expiry is a data-retention/readability boundary, not permission to recycle an idempotency key.

## 2. Target contract

For a given authenticated user, store, and request key:

1. The first accepted call creates exactly one request identity and at most one snapshot.
2. A retry while the snapshot is active returns the exact same snapshot ID, row count, creation/expiry timestamps, and base revision.
3. A retry after the snapshot expires or is explicitly finished returns a stable terminal error (recommended SQLSTATE `P0002`, message `snapshot_request_expired` or a single documented `snapshot_request_unavailable`). It must not create a snapshot and must not allocate or return a newer base revision.
4. A different request key may create a new snapshot and obtain a new base revision.
5. Concurrent first calls for the same tuple serialize and converge on one request identity and one snapshot.
6. A user who no longer has store membership receives the existing authorization error; the idempotency ledger must not become an information-disclosure path.

## 3. Recommended forward-only schema

Do not edit either historical snapshot migration. Add a separately reviewed forward migration only after migration-history reconciliation.

Introduce a private-to-clients request ledger (the exact schema name and RLS/ACL pattern must be reconciled with the existing private-schema design before implementation), with at least:

- `store_id`, `user_id`, `request_key` and a unique constraint over that tuple;
- `snapshot_id` (nullable after data cleanup/finish);
- immutable `created_at`;
- terminal state / `closed_at` / `expired_at` metadata sufficient to distinguish active from terminal requests.

The ledger row is the durable idempotency tombstone. Snapshot payload rows remain subject to the 24-hour TTL and can be deleted independently. Do not cascade-delete the tombstone when the snapshot is removed.

Migration/backfill must preserve every still-present snapshot's tuple and ID before any cleanup is enabled. Existing expired snapshots already deleted by the old function cannot be reconstructed; for such unknown historical keys, a new call cannot prove replay identity. The rollout must document this boundary and ensure the client never silently treats a newly-created snapshot as a replay of an uncheckpointed request.

## 4. begin_store_snapshot transaction algorithm

Within one transaction:

1. Authenticate and authorize store membership first.
2. Validate the request key.
3. Acquire a transaction-scoped advisory lock derived from the full tuple (or use an equivalent row-locking strategy that cannot collide semantically across tenants).
4. Look up the request-ledger tuple **before any cleanup**.
5. If found and state is active, verify the linked snapshot exists and is not expired; return the original snapshot metadata and original `base_revision`.
6. If found but terminal, missing its payload, or expired, mark/retain terminal state and raise the stable terminal error. Never insert a replacement snapshot for that tuple.
7. If absent, insert the ledger identity and create the snapshot in the same transaction. Preserve the existing per-store `store_sync_state FOR UPDATE` lock across materialization and capture `base_revision` under that lock.
8. Link the snapshot ID to the ledger row and return the original metadata.
9. Cleanup may delete expired snapshot rows/payloads only after their tombstone exists. Cleanup must never delete/recycle request identities as part of ordinary snapshot start.

The per-store revision lock remains mandatory: idempotency serialization does not replace the atomic snapshot/change-feed boundary.

## 5. finish_store_snapshot contract

Keep `finish_store_snapshot(uuid)` idempotent from the caller's perspective:

- Authenticate and verify ownership/membership as today.
- Delete or mark the snapshot payload as finished.
- Preserve the request-ledger tombstone and its tuple.
- A repeated finish returns `false` (or another explicitly documented no-op result) without exposing another user's request.
- A subsequent `begin_store_snapshot` with the same tuple fails closed; a new request key is required for a new snapshot.

This prevents a completed restore from accidentally reopening the same request identity at a later cursor boundary.

## 6. Client lifecycle: best-effort finish

The general restore implementation in `src/data/storeSnapshot.ts` currently calls `finish_store_snapshot` after all pages have been downloaded and validated. It currently treats a finish error as a restore error; review whether this should remain strict for restore or become cleanup-only after a fully durable local commit. Do not change that behavior without checking the caller's staging/commit boundary.

The first-link path in `src/data/cloudStore.ts` obtains an empty-store proof snapshot. `src/data/syncWorker.ts` then persists the snapshot/base-revision checkpoint, drains opening Outbox events, catches up the incremental feed, and transitions to linked. Add best-effort finish only after all required link/catch-up work has succeeded and the linked/checkpoint state is durable. A finish failure must be logged/retried as cleanup and must not roll a successful link back to pending or discard local rows/Outbox.

Important retry rule: before a durable checkpoint exists, an expired request must fail closed and require explicit recovery/new setup identity; after the checkpoint exists, resume from the persisted snapshot/cursor and never call begin again for that bootstrap operation.

## 7. Required isolated-local SQL verification

The forward migration and tests must run only in the isolated local Supabase CI database. Add coverage for:

- same key, active snapshot: exact same snapshot ID and base revision;
- same key, forced expiry: stable terminal error; no replacement row; unchanged store revision;
- same key after explicit finish: stable terminal error; no replacement;
- new key after expiry/finish: new snapshot allowed with a boundary consistent with the current store revision;
- two concurrent calls with same key: one ledger identity and one snapshot ID;
- concurrent different keys: independent identities and valid revision boundaries;
- payload cleanup: removes expired snapshot rows while retaining tombstones;
- retry after a simulated timeout between server commit and client checkpoint: active retry replays the same snapshot; after expiry it fails closed rather than returning a new cursor;
- tenant isolation and membership revocation;
- `finish_store_snapshot` repeated calls and best-effort client cleanup failure;
- first-link Outbox/catch-up success followed by finish failure: link remains linked and durable local data remains intact.

Tests must assert both snapshot ID and `base_revision`; checking only that an RPC succeeds is insufficient. Use controlled timestamps or direct fixture updates in the local test transaction, not a 24-hour sleep.

## 8. Migration-history gates (source-only evidence)

The existing reconciliation report remains authoritative for the known unresolved source questions:

- `23000` archive filename versus previously recorded live-ledger version/name `23050`: preserve both facts; do not rename or claim deployed SQL body equivalence.
- Recovered archive SQL files prove Git provenance only, not the exact SQL bytes executed against production.
- `090001` and `090002`: no direct matching version in the prior recorded ledger; possible bundled/out-of-ledger effects remain unknown.
- `090014` payroll migration is branch-only and must remain unapplied.
- `090003`–`090013` source blobs match the identified development branch, but that does not prove live applied-body identity.
- The prior 59-entry live-ledger observation is stale historical evidence, not a refreshed current inventory.

Closure requires a separately authorized read-only export of the exact current live migration ledger and authoritative deployed-source mapping, if available. No migration repair, rename, reset, push, or SQL against the live project is allowed.

## 9. Data API gate for private schema

Repository-local `supabase/config.toml` exposes only `public` and `graphql_public`; this does not prove the remote Dashboard configuration.

Before any official migration approval, perform a separately authorized read-only check in Supabase Dashboard:

1. Open Project Settings → API → Data API.
2. Inspect the Exposed schemas list.
3. Confirm `private` is absent.
4. Record the observation date and project reference in the release evidence.
5. Do not add `private` to exposed schemas. The intended client boundary is the public invoker wrapper; private implementation objects remain unexposed.

No remote setting was inspected or changed as part of this design.

## 10. Acceptance gates

- [ ] Forward migration is additive and preserves tombstones independently of snapshot payload cleanup.
- [ ] Same-key expired/finished retry fails closed without a new snapshot or base revision.
- [ ] Same-key concurrent requests converge to one snapshot.
- [ ] Per-store revision lock still spans snapshot materialization.
- [ ] All listed SQL tests pass on isolated local Supabase.
- [ ] First-link finish is best-effort and cannot undo a durable successful link.
- [ ] Restore finish semantics are validated against the local hydration commit boundary.
- [ ] Migration history questions (23000/23050, SQL body provenance, 090001/090002/090014) have authoritative evidence.
- [ ] Remote Data API exposure is checked read-only and private remains unexposed.
- [ ] Legacy deployed-client inventory and compatibility behavior are reviewed.

## 11. Execution boundary

This is a design artifact only. No live Supabase query or change, local database test, migration application, merge, pull request, or deployment was performed. Phase 9 and Phase 11 remain out of scope.
