# F14-22 — Lost confirmation, idempotent replay, and verified intent retirement

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Starting point:** `b56b52a2ff671eb73925aa4148f5c719993a1326`  
**Audit type:** Client source trace, local persistence hardening, focused test authoring and documentation.  
**Status:** Implemented in source; tests and live server verification remain deferred.

## 1. End-to-end outcome trace

### A. Local business transaction and operation intent

The targeted financial/inventory domain operations were reviewed read-only. The operation families integrated with F14-20/F14-21 write their local business rows, `db.operations` idempotency marker and Outbox event inside the same Dexie read/write transaction:

- Sale and purchase
- Customer/supplier payment
- Expense and withdrawal
- Sale/purchase return and cancellation
- Inventory damage and stock count

The local operation marker uses `[storeId+idempotencyKey]`. A retry with the same key reaches the existing-operation branch and returns the already-created result after operation-specific identity/payload checks, rather than applying the local financial/stock effect again. The Outbox enqueue uses that same key and is part of the same transaction, so a committed local operation has both its operation marker and its Outbox event atomically.

### B. Local confirmation can be lost before the UI receives it

F14-21 previously removed an intent as soon as the domain promise resolved. That left a small but important gap: the local transaction could have committed while the UI had not yet displayed its success state. If the app stopped in that gap, the original command key could be lost from the intent registry.

F14-22 closes that gap:
- `executeWithOperationIntent` atomically creates/claims an intent as `executing` before invoking the domain operation.
- A caught rejection changes it to `needs_review`; an app interruption leaves it `executing`, which is deliberately not deletable.
- A resolved local operation changes it to `completed` instead of deleting it.
- Completed intents remain visible in the six screens until the user acknowledges that the result was received.
- `acknowledgeCompletedOperationIntent` deletes only a `completed` intent with a matching local `db.operations` marker.
- Completed intents are not rehydrated as editable forms. If the app restarts after local commit but before the user sees the result, the completed notice remains visible and prevents accidental resubmission as a new command.
- If the app stops after local commit but before the intent is marked completed, the intent remains `executing`; retrying the exact command reuses the same key and the domain operation's existing-operation path returns the existing result.

The UI acknowledgement means **the local result was acknowledged by the user**. It does not mean that cloud synchronization has finished. Outbox state remains independently durable and visible to the sync process.

### C. Cloud RPC success followed by a lost response

The worker path was traced:
1. Claim the existing Outbox row under a lease.
2. Pass `event.idempotencyKey` as `p_event_key` to the selected sync RPC.
3. Require a successful RPC response with `result.ok === true`.
4. Acknowledge/delete the Outbox row only after the response and lease checks succeed.
5. If the RPC errors, throws, or its response is lost, release the same Outbox row. A transient failure returns it to pending while preserving event ID, event type, store ID, idempotency key and payload; the attempt count/backoff changes.
6. The next claim resends the same RPC arguments and same event key. If the server committed before the response was lost, server-side durable receipt/replay logic must return the previous result instead of applying a second effect.

The existing `syncWorker.test.ts` scenario `replays a committed RPC after its response is lost using the exact same event key and payload` models this using an in-memory receipt map. It asserts two identical RPC calls, one logical effect, one receipt and eventual Outbox acknowledgement. This is a client/contract simulation, **not a live PostgreSQL/Supabase concurrency test**.

## 2. Server-side evidence classification

The committed source/migration audit in F14-09/F14-17 remains the boundary for server claims:

- 18 event paths have static receipt/request-fingerprint replay evidence (with the previously documented product update/archive base-snapshot fingerprint caveat).
- `productVariant.created` is partial: an existing mapping can be returned, but full durable event fingerprint/result replay is not established.
- `productVariant.updated` and `productVariant.archived` remain blocked by F14-04. Their server contracts do not establish the required atomic compare-and-swap plus durable request receipt.
- Static migration inspection and mocked tests do not prove live concurrent RPC serialization, commit/response-loss behavior, transaction rollback or receipt retention.

**Do not remove F14-04.** The two variant maintenance event types must remain blocked until a separately authorized server migration and isolated database proof establish CAS and durable idempotency.

## 3. Verified deletion policy

`discardPendingOperationIntent(id)` now performs one Dexie transaction over the intent, operation marker and Outbox tables. It deletes only when all of the following hold:
- The intent is explicitly in `needs_review` (a caught failed attempt). Legacy records with no state and crash-left `executing` records are not deletable.
- No Outbox event exists for the same store and idempotency key.
- No local operation marker exists for the same store and idempotency key.

Any Outbox row blocks deletion, including pending, processing and conflict rows. An operation marker also blocks deletion even if the Outbox row has already been acknowledged/removed. The user-facing button is enabled only for `needs_review`, asks for confirmation, and displays any failed evidence check. A blocked intent must be retried with its original key or investigated; it must not be deleted to clear the screen.

The proof relies on the reviewed invariant that each targeted domain transaction writes the operation marker and Outbox row atomically. No database or domain code was changed.

## 4. Tests authored, not run

Updated `src/data/operationIntents.test.ts` to cover:
- Original key persistence and reuse after close/reopen.
- Changed payload separation and store isolation.
- Successful local result remains `completed` until explicit acknowledgement.
- Acknowledgement requires the local operation marker.
- Safe deletion when a caught failed attempt has neither operation marker nor Outbox row.
- Deletion is blocked by an Outbox event, by a local operation marker after Outbox acknowledgement, and by a crash-left `executing` state.
- Same key reuse after simulated local commit + app interruption before intent retirement, with one operation marker and one Outbox event.

Existing `syncOutbox.test.ts` and `syncWorker.test.ts` already cover key/payload preservation across release/reclaim and a mocked committed-RPC/lost-response replay. No test was executed in this increment.

## 5. Boundaries and remaining proof

- No `src/domain/` file changed; domain functions were inspected only.
- No SQL/migration, Supabase RPC, production database, or production data was modified or queried.
- No Dexie schema version bump was needed; the optional execution-state field is stored on existing version-9 intent records.
- No changes to the eight stores or ten accounts.
- F14-04 remains active.
- No tests, lint, typecheck, build, live two-device test, disposable database concurrency test, merge, master update or Vercel deployment was performed.
- Server-side live proof for the receipt-backed RPC families, partial variant creation, and blocked variant maintenance remains open.

**Phase 14 remains NOT VERIFIED / HOLD.**

### Completed-command duplicate guard

A command whose exact store/type/fingerprint already has a `completed` intent is rejected until that result is acknowledged. This prevents an identical new sale/payment/stock action from accidentally reusing the prior completed key and silently returning the old operation. After explicit acknowledgement removes the completed intent, a genuinely new identical command receives a new key. A crash-left `executing` intent remains retryable with the original key.
