# F14-20 — Durable local operation-intent registry

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Starting point:** `7a4551b10f938bb457a683c936af2111d5c8670f`  
**Implementation scope:** local Dexie persistence, UI-to-domain idempotency-key handoff, focused lifecycle tests. No financial business-rule changes.

## Implemented

### Local durable registry
- Added `operationIntents` to Dexie schema version 9 with store/type/fingerprint lookup.
- Added `src/data/operationIntents.ts`.
- The registry stores the store ID, operation type, canonical command fingerprint, exact command payload, generated idempotency key and timestamps.
- The intent record is written in a Dexie transaction before the domain function is invoked.
- A rejected domain call leaves the record untouched. A successful result retires the record.
- An identical command retried against the same local database resolves to the same key, including after closing and reopening the database.
- A materially changed command has a different fingerprint and receives a different key.
- Added `listPendingOperationIntents` and `findPendingOperationIntent` for pending-command recovery and inspection.

### UI integration
The following submit handlers now call `executeWithOperationIntent` and pass its persisted key into their existing domain APIs:
- Quick sale
- Purchase
- Customer/supplier payment
- Expense and withdrawal
- Sale return and purchase return
- Sale cancellation and purchase cancellation
- Stock count and inventory damage

The existing domain API contracts are used; no accounting or inventory calculation code was changed.

### Focused tests added
`src/data/operationIntents.test.ts` covers:
1. Persisting the key after a failed attempt and reusing it after database close/reopen.
2. Creating a different key when the command payload changes.
3. Retiring an intent only after a successful result.
4. Store isolation for identical commands.

Tests were authored but **not run**, per the standing instruction to defer execution until the planned final verification stage.

## Important recovery boundary

The command snapshot and key are durable, and the data layer exposes pending records for recovery. However, this increment does **not yet automatically rehydrate every screen's visible form/cart from a pending record on page reload**. A user must reconstruct/resubmit the exact same command for the matching key to be reused. A dedicated UI resume flow that restores the saved payload into each form remains a follow-up before claiming full restart UX.

The registry is local to this browser/device database. It is not a cross-device intent coordinator. Pending intents are intentionally not included in portable business backups; copying a pending command to another installation could cause an unintended replay.

## Safety and unchanged boundaries
- No files in `src/domain/` changed.
- No SQL/migrations, Supabase calls, database sessions or production changes.
- F14-04 product-variant update/archive fail-closed guard remains unchanged.
- No changes to master, no merge, no Vercel deployment.
- No changes to the eight existing stores or ten accounts.
- No tests, lint, typecheck, build or practical device verification run.

**Phase 14 remains NOT VERIFIED / HOLD.** F14-20's durable key registry and targeted integrations are implemented; automatic UI draft restoration remains open.
