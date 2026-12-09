# Phase 10 — Atomic first-link bootstrap contract

Status: DESIGN / IMPLEMENTATION GATE. This document does not authorize SQL execution, a production migration, merge, or deployment.

Target branch: `feature/phase-10-store-onboarding-2026-12-09`

## 1. Existing server primitives verified in this branch

The repository already contains the required building blocks:

- `public.link_pending_store_for_current_user(uuid, uuid, text, text, boolean, integer)` is specified in `docs/drafts/PHASE-10-PART-2-CLOUD-LINK-RPC-MIGRATION-DRAFT.sql`. It reserves the user-scoped idempotency key and creates the cloud store with the caller's stable local UUID in one database transaction. It returns the store UUID, owner identity/membership, YER currency, protocol version, and created/replayed outcome.
- `public.begin_store_snapshot(uuid, text)` exists in the store-snapshot migration. It materializes an immutable snapshot and returns `snapshot_id`, `total_rows`, and (after the incremental-feed migration) `base_revision`.
- The incremental-feed migration adds a per-store revision stream. `begin_store_snapshot` takes the `store_sync_state` row lock while reading `base_revision` and materializing the snapshot. This is the required snapshot/cursor boundary; a separate "read latest revision" call is not equivalent.
- The local Dexie schema has `syncCursors`, durable `syncOutbox` records with stable `idempotencyKey`, and `operations` rows. `completeFirstRun` stores the setup operation with `referenceId = storeId`, `storeId = 'setup'`, and the original setup idempotency key.
- The existing `processStoreSync` deliberately blocks `pending_link` stores and the current no-cursor bootstrap rejects non-empty local stores.

These primitives must be tested together on an isolated Supabase test project/database before app implementation is accepted.

## 2. Required state machine

Use an explicit durable link/bootstrap phase, not a premature `syncStatus = 'linked'` flip:

1. `pending_link`: local store and opening records are authoritative; no normal cloud event push is allowed.
2. `link_requested`: RPC request is in flight. The original setup key and canonical payload are retained.
3. `cloud_linked_bootstrap_pending`: RPC result was validated, but the local store is not yet eligible for normal sync.
4. `bootstrap_checkpointed`: a valid snapshot ID and base revision have been persisted locally.
5. `opening_outbox_draining`: opening outbox is being replayed in dependency order.
6. `catching_up`: opening events are acknowledged; pull changes strictly after the checkpoint and reconcile them without replacing unrelated local opening rows.
7. `linked`: only after the checkpoint, outbox drain, and catch-up commit succeed.
8. `link_recovery_required`: identity conflict, snapshot expiry/inaccessibility before completion, changed canonical payload, or irreconcilable entity conflict. Keep local data and outbox intact.

If adding a new persisted enum is not feasible in this phase, represent these states in a dedicated durable link-bootstrap record/table in Dexie. Do not overload `onboardingCompleted`; it means local first-run setup completed, not cloud sync completion.

## 3. Idempotency identities

- Recover the setup operation from Dexie using the setup operation identity and `referenceId = store.id`; do not use a newly generated key from the wizard or localStorage.
- Call `link_pending_store_for_current_user` with the exact local store UUID and original setup idempotency key, plus the same validated canonical store settings on every retry.
- Treat timeout as unknown outcome. Retry the same RPC with the same key and byte-for-byte equivalent canonical inputs. A changed payload under the same key is a hard conflict.
- Derive a deterministic snapshot request key from the original setup key, e.g. `phase10-link-bootstrap:<setup-key>`, bounded to the snapshot RPC's 8–160 character contract. Persist it before calling `begin_store_snapshot`.
- Persist `snapshot_id`, `base_revision`, `total_rows`, and checkpoint status atomically in Dexie before pushing any opening Outbox event.
- Never generate new Outbox idempotency keys. Every event uses the existing `syncOutbox.idempotencyKey`; retries replay the same event key and payload.

## 4. Atomic snapshot/cursor protocol

After the link RPC has returned and the client has validated the same store UUID, owner UUID, active owner membership, and YER currency:

1. Call `begin_store_snapshot(storeId, snapshotRequestKey)`.
2. Validate that the response store ID matches the local store, `snapshot_id` is a UUID, and `base_revision` is a non-negative safe integer within the client's supported numeric range. Do not silently coerce a PostgreSQL bigint that exceeds JavaScript's safe integer range.
3. The RPC's snapshot contains the cloud store row and all cloud rows visible at its single materialization boundary. For first-link bootstrap, it is a checkpoint source, not permission to overwrite the non-empty local Dexie store.
4. Persist the snapshot ID and base revision as a durable bootstrap checkpoint. Set the local pull cursor to the base revision in the same Dexie transaction that records the checkpoint. Do not set the store's final linked state yet.
5. The snapshot's immutable rows remain available for the snapshot TTL (currently 24 hours). Retries during that window must reuse the same request key and returned snapshot. If the snapshot is expired or unavailable before bootstrap completes, fail closed into recovery; do not silently create a newer snapshot/cursor and skip unseen cloud changes.
6. The snapshot API currently provides a 24-hour expiry. Recovery after expiry must either read/reconcile the immutable snapshot before expiry or use a separately designed server recovery contract that proves no remote changes are skipped. This is a release blocker, not an invitation to reset the cursor.

**Implementation caveat discovered during code integration:** the current `begin_store_snapshot` migration deletes expired snapshot rows before looking up the request key. Therefore, a direct retry after expiry could create a new snapshot under the same key. The client now durably records `requestStartedAt` before making the network request and refuses automatic retry after 20 hours (four-hour safety margin), preserving local data and Outbox. This is a conservative client-side guard, not a substitute for a future server-side tombstone/expiry fix. The server-side fix must be reviewed as a new migration after migration-history reconciliation; do not edit or reapply the historical migration.

The server snapshot transaction is the authoritative atomic boundary. A cursor read performed after upload, or a cursor fetched independently from a snapshot, is not an acceptable substitute.

## 5. Opening Outbox replay and ordering

Drain only events for this store that were committed by local first-run setup; do not mix later business activity into the opening batch without an explicit ordering rule.

- Preserve existing dependency ordering from `syncDependencies`: catalog entities before dependent opening inventory movements; customers/suppliers before opening debts; cash account/opening cash movement according to the existing cash RPC contract.
- Use the existing event-specific RPC wrappers and original event idempotency keys. Never insert raw rows from the client and never manufacture new remote entity IDs outside the existing mapping contract.
- A successful server RPC followed by a client timeout is retried with the same event key. The server must return the original outcome/mapping without adding a second cash movement, debt, product, or stock movement.
- Mark an Outbox item complete only after validating the RPC result and persisting its entity mapping/acknowledgement locally. Persist mapping and acknowledgement in one Dexie transaction where possible.
- Stop on dependency or payload conflict. Keep later events queued; do not skip a failed financial event to process dependent events.
- The setup operation itself is not a second business event. Do not replay the setup operation as an additional cash/debt/inventory posting.

## 6. Catch-up pull and completion

After the opening Outbox is fully acknowledged:

1. Pull the incremental change feed from the persisted `base_revision` using the existing feed API, in revision/sequence order.
2. Apply changes with the existing entity mapping and conflict rules. Local opening rows must be reconciled by stable entity identity; do not clear tables or hydrate a full snapshot over local data.
3. The client's own uploaded opening writes may appear after the base revision. Applying them must be idempotent and must not create a second financial posting. If the feed representation cannot be safely recognized as the same local entities, stop and extend the protocol before enabling this path.
4. Continue pulling until the server reports no more changes at a stable observed revision. Persist each applied revision/checkpoint transactionally with the corresponding local changes.
5. Only then transition the local store to `linked` and allow ordinary sync scheduling.

A remote write committed after the snapshot boundary has a revision greater than `base_revision`, so it remains visible to catch-up. A write committed before the boundary is represented in the snapshot. The client must not skip either side.

## 7. Recovery matrix

| Failure point | Required retry behavior |
|---|---|
| Link RPC times out | Repeat same link RPC with original setup key and identical payload. |
| Link succeeded, response lost | Same RPC returns exact replay; continue. |
| Snapshot call times out | Repeat same snapshot request key; reuse same unexpired snapshot. |
| Snapshot checkpoint saved, app closes | Resume from saved snapshot ID/base revision; do not create another checkpoint. |
| Outbox RPC succeeded, local acknowledgement lost | Replay same event key; server returns original mapping/result. |
| Some opening events acknowledged | Continue from pending Outbox records; never re-run acknowledged events with new keys. |
| Snapshot expires before catch-up | Enter recovery-required; preserve all local data and Outbox. Do not advance cursor. |
| Remote unexpected business rows exist | Conflict/recovery; do not hydrate over local store or auto-merge financial rows. |
| Catch-up fails | Keep checkpoint and local data; retry pull from last durably applied revision. |
| All steps complete | Mark linked only after final pull checkpoint is durable. |

## 8. SQL test expectation and ACL coupling

The direct INSERT test in `supabase/tests/140_account_access_store_gate.test.sql` currently expects an RLS-policy error. After the separately reviewed migration revokes the effective `INSERT` table privilege from `authenticated`, the test must expect:

- SQLSTATE `42501`
- message `permission denied for table stores`

This assertion must be committed in the same reviewed change set as the ACL migration that establishes the privilege boundary. Do not change the test expectation alone while the migration remains unapplied/unauthorized; do not weaken the expired/blocked-account RPC assertions or the direct UPDATE/RLS checks.

## 9. Required isolated tests before implementation acceptance

### Link RPC
- First link creates exactly one store using the exact local UUID and one active owner membership.
- Exact replay returns the same store and outcome.
- Same key with changed store ID/settings/protocol is rejected.
- Existing or inactive membership/owned-store association is a recovery error.
- Two concurrent identical requests result in one create and one replay.
- Legacy `create_store_for_current_user` retains its UUID result and old-client behavior.

### Snapshot/cursor
- Empty cloud store after link returns an immutable snapshot with a base revision.
- Snapshot rows and base revision describe the same commit boundary under concurrent writes.
- Same request key replays the same unexpired snapshot ID and base revision.
- Page retries are stable; expired snapshot fails closed.
- Change committed after snapshot boundary is returned by feed pull after base revision.

### Outbox and fault injection
- Opening products, customers, suppliers, debts, cash account, and cash movement drain in dependency order.
- Kill/restart after each network boundary: link commit, snapshot commit, checkpoint write, each event RPC, each local ack, and catch-up page.
- Server success/client timeout replays the same idempotency key and produces one business effect only.
- No duplicate opening cash, debt, stock quantity, or inventory movement.
- Entity mapping is durable before dependent events run.
- Local data remains available offline and unchanged on every failed path.

### Acceptance
Run unit tests, SQL tests, typecheck, production build, and end-to-end tests against an isolated non-production Supabase project only. Record exact commands/results. No live project migration list repair, SQL push, merge, or deploy is part of this task.

## 10. Explicit boundaries

- No SQL execution or migration application against the live Supabase project.
- No official migration generation until local/remote history is reconciled and separately approved.
- No merge or deployment.
- No Phase 9 or Phase 11 work.
