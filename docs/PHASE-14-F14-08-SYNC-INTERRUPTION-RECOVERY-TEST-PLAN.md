# F14-08 — Sync interruption recovery and remote-commit/local-ack test plan

**Branch:** feature/phase-14-financial-stock-concurrency-2026-12-10  
**Status:** Source inspection and test design only.

## 1. Core recovery model

The Outbox row is persisted before upload. Claiming adds a processing status and lease, while retaining event identity, payload and idempotencyKey. The worker sends the stored key to the remote RPC. It deletes the Outbox row only after a successful RPC response and a matching, unexpired lease acknowledgement.

If the server commits but the response is lost, the client cannot know whether the operation committed. It must retain and replay the same event with the exact same idempotencyKey and payload. The safety property depends on server-side deduplication and stable replay results. The client-side key by itself does not establish exactly-once execution.

Lease heartbeats reduce overlap, but a suspended browser, terminated process, or RPC that outlives its lease can allow another worker to reclaim and submit the same event. Lease tokens fence local ack/release; they do not lock the remote side effect.

## 2. Interruption matrix

| Interruption | Local durable state | Recovery expectation |
|---|---|---|
| Before claim/RPC | pending Outbox row | Later worker sends original event/key/payload |
| After claim, before RPC | processing row with lease | Expired lease is reclaimed; identity and key stay unchanged |
| Request fails before commit | processing then pending after transient release, or reclaim after lease expiry | Retry same key; no partial server effect |
| Server commits, response lost | processing row remains | Replay same key; server returns original result, no second effect |
| RPC succeeds, process stops before ack | processing row remains | Reclaim/replay same key, then ack |
| Lease expires during RPC | row may be claimed by another worker | Same-key requests may overlap; server dedupe required; stale token cannot ack/release |
| Ack commits but caller loses response | Outbox row is deleted | Next run must not resend it |
| Pull downloaded, local apply not started | cursor unchanged | Download same revisions again |
| Local feed apply fails | rows and cursor transaction rolls back | Retry same revision |
| Feed apply commits, process stops | rows and cursor advanced together | Next pull begins after committed revision |

## 3. Final isolated test matrix

1. **Remote commit then dropped response:** commit one remote event, simulate connection reset before response. Retry same key and assert one logical effect and stable original result.
2. **RPC success then crash before local ack:** stop after RPC success, expire/reclaim lease, replay. Assert event ID, key and canonical payload unchanged, one remote effect, and eventual Outbox deletion.
3. **RPC outlives lease:** pause worker/heartbeat until lease expires, start second worker, and allow overlap. Assert one remote effect and stale lease token cannot ack/release the newer claim.
4. **Ack committed but response lost:** delete Outbox row in its transaction, interrupt caller, then verify next queue pass does not resend.
5. **Transient failure before server commit:** simulate retryable network/5xx without commit; assert pending/backoff and eventual same-key replay.
6. **Business/permanent rejection:** assert durable conflict with original event/key/payload retained and no silent deletion or automatic retry.
7. **Pull interrupted before local apply:** assert cursor unchanged and same remote revision is requested again.
8. **Pull apply fails midway:** inject failure during local row writes; assert transaction rollback leaves both rows and cursor unchanged, then retry successfully.
9. **Pull apply commits before process stop:** assert rows and cursor committed atomically and next pull does not duplicate that revision.
10. **Portable restore during processing:** assert restore normalizes processing to pending and clears device-local lease fields while preserving event ID, key, payload and attempts.

## 4. Assertions

- Preserve event ID, event type, store ID, idempotencyKey and canonical payload across every retry. Never mint a new key for a retry.
- Assert at most one logical server effect per store-scoped key, including invoice/payment/return/debt records, cash/stock movements, balances, audit rows, entity mappings and store revision/change-feed entry.
- Test same-key requests concurrently and after commit/response loss. If an RPC only validates key shape and does not persist/deduplicate it, that path is not safe for automatic replay until separately reviewed.
- Keep transient errors retryable and business/permanent conflicts retained for explicit resolution.
- Verify Change Feed row writes and cursor advancement are one local transaction; no partial rows or cursor advancement on failure.
- Capture event timeline, lease changes, idempotency key, server request/result record, and before/after balances in the disposable environment.

## 5. Current source observations

- Worker order is applyEvent → stop/await heartbeat → verify lease → acknowledge Outbox row.
- A failed/lost acknowledgement can leave the event eligible for later reclaim/replay; exact remote deduplication is therefore critical.
- Outbox claim/release/ack operations fence with lease token and expiry; event ID/key/payload are retained on transient release.
- Change-feed application updates entity rows and cursor inside one Dexie transaction; revision gaps fail closed and already-applied revisions are ignored.
- Pull is gated behind active pending/processing local writes; retained terminal conflicts do not block unrelated feed revisions, and referenced local records are pinned.

## 6. Boundaries and open question

This document does not claim exactly-once or zero-loss behavior until server idempotency is audited for every RPC used by applyEvent. Prove persistent key deduplication, stable replay result, and concurrent same-key serialization in a disposable database. A stable client key alone is insufficient.

No implementation, SQL, production Supabase access, accounting/domain rule change, tests, database sessions, lint, typecheck, build, merge, master update, or deployment was performed. Keep the F14-04 product-variant update/archive fail-closed guard unchanged.
