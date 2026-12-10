# F14-21 — Pending operation draft restoration and safe dismissal

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Starting point:** `9669e3f747bd70f914949695e9c4a0d9587380ef`  
**Scope:** Restore already-persisted operation intents into the matching UI forms after screen remount/reload; allow explicit local dismissal. No domain accounting changes.

## Implemented

### Recovery surface
- Added `src/components/PendingOperationIntents.tsx`, a shared notice listing pending intents and their operation type/time.
- Dismissal requires an explicit confirmation. The confirmation warns that deleting the local key may prevent safe replay if a previous attempt actually committed but its response was lost.
- Added `discardPendingOperationIntent(id)`; it deletes only the selected local intent row.
- After completion or dismissal, screens refresh their pending list and rehydrate the next remaining intent where applicable.

### Screen restoration
- **Quick sale:** restores customer, product/variant cart lines, quantities, units, unit prices, discount and cash/credit split. It refuses partial restoration if any product/variant reference is unavailable or belongs to another store.
- **Purchase:** restores supplier, purchase lines, variants, quantities, units, unit costs and cash paid. It validates product/variant ownership before populating the draft.
- **Payment:** restores party type/ID, amount, channel and note.
- **Cash:** restores expense or withdrawal amount/category/note and prevents submitting the recovered draft as the other operation type.
- **Returns/cancellations:** restores invoice selection, original line index, quantity, refund mode or cancellation reason. It validates invoice ownership and prevents switching to a different pending action type before resolving the current one.
- **Inventory:** restores product/variant, counted quantity or damage quantity/note; validates product/variant ownership and prevents switching between count and damage while a pending intent is active.

### Tests
Updated `src/data/operationIntents.test.ts` to cover explicit dismissal of one pending intent while preserving another intent's original ID and idempotency key. Existing tests also cover failed attempt persistence, database close/reopen, identical-key retry, changed-payload separation, success cleanup and store isolation.

Tests were authored but **not run**, consistent with the standing instruction to defer execution until final verification.

## Important boundaries

- Recovery applies to intents already created when a submit attempt began. Unsubmitted form edits that were never submitted are not durable drafts in this increment.
- The registry remains local to the same browser/device Dexie database; this is not cross-device recovery.
- The most recent pending intent for a screen is hydrated into its form. Other pending records remain visible in the recovery notice and can be resolved/dismissed individually.
- Dismissing an intent is only a local deletion. If an earlier request may have reached the server, the user must verify its result before discarding its retry identity.
- No portable backup inclusion was added for pending intents; cross-device replay remains intentionally out of scope.

## Safety and unchanged boundaries
- No `src/domain/` files changed.
- No SQL/migrations, Supabase calls, database sessions or production changes.
- F14-04 product-variant update/archive fail-closed guard remains active.
- No master update, merge or Vercel deployment.
- No changes to the eight existing stores or ten accounts.
- No tests, lint, typecheck, build or practical verification run.

**Phase 14 remains NOT VERIFIED / HOLD.**


## F14-22 follow-up

F14-22 supersedes the initial dismissal behavior described above. Successful local operations now remain in `completed` state until the user acknowledges receipt of the result; the intent is not retired merely because the domain promise resolved. Local deletion is restricted to a caught `needs_review` attempt with no matching Outbox event and no matching local operation marker. See `docs/PHASE-14-F14-22-LOST-CONFIRMATION-IDEMPOTENCY.md`.
