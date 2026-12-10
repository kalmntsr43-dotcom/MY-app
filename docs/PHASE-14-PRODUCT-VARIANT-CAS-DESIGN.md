# Phase 14 — Product variant update/archive CAS and idempotency design

**Status: DESIGN SPECIFICATION ONLY / ZERO-RPC GUARD MUST REMAIN / NO MIGRATION APPLIED.**

## 1. Current source contract and gap

The existing `update_product_variant_sync_event` and `archive_product_variant_sync_event` functions:
- Require an authenticated user, active store membership, and owner/manager role.
- Lock the variant row with `FOR UPDATE`.
- Update editable attributes/prices or archive only when quantity and stock value are zero.
- Accept an event key but do not persist a request hash/receipt or replay the original result.
- Do not accept an expected base version and therefore cannot reject a stale client edit.

The create path is stronger: `apply_product_variant_sync_event` uses event/local-identity advisory locks, `sync_event_receipts`, a canonical request hash, and a durable mapping. That create contract is a pattern to adapt, not a reason to remove the update/archive guard.

The worker currently rejects update/archive before RPC because the server contract lacks expected-base/version semantics. Preserve that behavior.

## 2. Version model

Add a monotonic `revision bigint NOT NULL DEFAULT 1` to `product_variants` in a future additive migration, backfilled to 1. Increment exactly once for every accepted editable mutation and archive transition. Never derive the version from a client timestamp.

Expose the current revision in:
- snapshot row and change-feed payload;
- local product-variant record and edit form's captured base;
- update/archive Outbox payload as `expectedRevision`.

The client must retain the exact expected revision captured when the user began editing. It must not refresh the expected revision silently at retry time.

## 3. Proposed RPC contracts

- `apply_product_variant_update_sync_event(store_id, local_variant_id, remote_variant_id, event_key, expected_revision, editable_payload)`
- `apply_product_variant_archive_sync_event(store_id, local_variant_id, remote_variant_id, event_key, expected_revision)`

Both RPCs run in one database transaction and:
1. Validate authenticated actor, active entitlement, active store membership, owner/manager role, identifiers, payload shape and event-key bounds.
2. Acquire deterministic event-key advisory lock, then local entity identity lock; load and tenant-check mapping and remote row.
3. Compute canonical server-side hash over event type, store, local/remote IDs, expected revision, and normalized editable payload.
4. Look up receipt by `(store_id,event_key)`. If found and type/entity/local ID/hash match, return the exact stored result. Any mismatch is an idempotency conflict.
5. Lock target variant row and compare `revision = expected_revision`. A mismatch returns a stable conflict error including current revision and a safe current snapshot; no row, receipt, mapping, feed, or audit mutation occurs.
6. Validate parent product, immutable identity, SKU/barcode uniqueness, numeric ranges, and stock constraints.
7. Update only editable fields and set `revision = revision + 1`; archive additionally requires `quantity = 0 AND stock_value = 0`, and sets archived once.
8. Insert receipt, audit record, and change-feed revision atomically. Return local/remote IDs, event key, new revision and canonical server state.

## 4. Idempotency and conflict matrix

| Request | Required result |
|---|---|
| Same key + same normalized payload + same expected revision | Return original stored result; no second revision increment |
| Same key + different payload / entity / expected revision | Reject idempotency conflict; no mutation |
| Different key + stale expected revision | Reject stale-base conflict; return current revision; no mutation |
| Different key + current expected revision | Apply once and increment revision exactly once |
| Archive replay with same key | Return original archive result |
| Archive with stale revision or nonzero quantity/value | Reject; no archive |
| Mapping missing or points to another tenant/entity | Fail closed; never create a new mapping during update/archive |

## 5. Mapping, feed, and ordering

Updates and archives must use the existing canonical `productVariant` mapping; they must not create a new remote variant or overwrite mapping identity. Change-feed rows carry remote ID, local ID where safe, revision, event key, actor, and updated snapshot. Feed application ignores duplicate revisions/events and rejects revision gaps until a fresh snapshot/reconciliation repairs them.

Outbox dependencies require variant creation/mapping to be acknowledged before update/archive. Multiple local edits can be coalesced only before an event is claimed; after claim, the claimed payload and event key are immutable. A stale event is not silently rewritten: the user must reload the latest server state and explicitly reapply the intended edit.

## 6. Migration and rollout order

1. Add revision column and backfill in an isolated migration.
2. Add receipt-aware RPCs and revoke old update/archive RPC execution from authenticated only after the new worker contract is deployed compatibly.
3. Add conflict/result parser and snapshot/feed revision support.
4. Add event payload version, expectedRevision, Outbox dependency checks and worker dispatch.
5. Add isolated concurrency/replay/stale-base/role tests.
6. Only after acceptance, remove the zero-RPC guard in a separate reviewed change.

No production migration or existing guard should be changed as part of this design-only unit.
