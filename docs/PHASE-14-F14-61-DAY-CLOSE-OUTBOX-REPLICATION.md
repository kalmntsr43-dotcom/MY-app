# F14-61 — Day-close Outbox replication and live server verification

**Disposition: IMPLEMENTED / LIVE RPC + FEED + SNAPSHOT SMOKE VERIFIED / CI GREEN.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `3f1a7b7f1a6e563402aa3b713b0d9dd5a25c2220`  
**Implementation HEAD:** `f5ccf45a09eba063840455408eab41275b28218c`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Supabase project:** `daftar-al-mahall` (`yazhaltlreodwbyeclus`)

## 1. Gap closed

F14-49 identified that `dayCloses` existed in the portable archive and Change Feed/apply contract, and the server already had an `apply_day_close_sync_event` RPC, but the local Outbox had no day-close event producer. A device could close a day locally without uploading the close record.

## 2. Client implementation

- Added `day_close.created` to the typed Outbox event contract and worker allowlist.
- `closeDay()` now writes the day-close row and queues the matching Outbox event in the same Dexie transaction.
- Existing/replayed day-close calls enqueue the original stored record using its original idempotency key; a new caller key is not allowed to rewrite the prior close identity.
- The worker validates store identity, event key, signed expected cash, non-negative actual cash, and the arithmetic invariant `difference = actualCash - expectedCash`.
- The worker invokes `apply_day_close_sync_event`, requires the server to return the same day-close ID, and intentionally does not create a sync-entity mapping because this RPC preserves the client UUID as the authoritative row ID.
- Added local-domain and worker tests for atomic enqueue, idempotent same-day reuse, exact RPC payload, acknowledgement, and absence of an unnecessary mapping.

## 3. Migration source

Added `supabase/migrations/20261209084547_day_close_sync.sql` to the Phase 14 branch from the existing `development/audit-remediation-2026-12-09` source branch, preserving its original version/name. This migration was **not applied again** to the live project because it is already present in the live migration ledger.

## 4. Live Supabase verification

Read-only catalog inspection confirmed:
- `apply_day_close_sync_event` exists with the expected arguments and body;
- it is SECURITY INVOKER with `search_path=public`;
- it checks `auth.uid()` and `is_store_member(p_store_id)`;
- EXECUTE is denied to anon and granted to authenticated;
- `day_closes` has RLS enabled and forced;
- authenticated insert policy is membership-scoped and the read policy is tenant-membership-scoped;
- enabled `trg_capture_store_sync_change` captures day-close insert/update/delete into the Change Feed.

A rollback-only live smoke transaction then:
1. invoked the day-close RPC with a synthetic future date and stable UUID/key;
2. replayed the same request and confirmed the same remote ID;
3. verified exactly one `dayClose` Change Feed upsert;
4. created a snapshot and verified exactly one matching `dayClose` snapshot row;
5. rolled the entire transaction back.

Post-rollback counts were zero for the test day-close row, test feed row, and test snapshot request. No existing business data was changed.

## 5. CI result

GitHub Actions run `48578551535`, commit `f5ccf45a09eba063840455408eab41275b28218c`:
- 45 test files passed;
- 387 tests passed;
- lint passed (45 warnings, 0 errors);
- TypeScript + Vite production build passed;
- database integration passed: empty-database migration replay, SECURITY DEFINER privilege reporting, database behavior/tenant isolation tests, concurrent Phase 10 cloud-link retry test, and local Supabase teardown.

The cloud-link concurrency job is not the same as the still-required two-session product-variant concurrency schedules in F14-57.

## 6. Remaining release holds

F14-61 closes only the day-close producer gap. Phase 14 remains **NOT VERIFIED / HOLD** because:
- operation/audit provenance still has no reviewed Change Feed/apply replication contract;
- employee/pay-term/work-entry/employee-ledger tables are local/portable but the live project has no employee schema or migration; employee cloud sync must remain disabled until a complete server contract exists;
- customer/supplier update events remain absent;
- product-variant update/archive remain behind the F14-04 fail-closed guard;
- the true two-session variant and financial concurrency acceptance matrix has not yet run;
- portable transfer/relink still needs a complete authoritative reconciliation protocol;
- live migration ledger/source provenance is still divergent (see F14-54). F14-54 recorded 62 live vs 53 branch migrations; after F14-60 and adding the already-applied day-close migration, the expected inventory is 63 live vs 55 branch files, with 10 live-only migration identities, 14 same-name/version mismatches, and 2 branch-only variant migration identities. Do not push/replay the current branch migration tree to the live project until this is reconciled with trusted deployment artifacts.
- Vercel production deployment has not been completed; recent deploy attempts were rate-limited.

No master merge, production deployment, account/store deletion, or employee migration was performed.
