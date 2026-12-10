# F14-63 — Live provenance and employee-synchronization gap audit

**Status: READ-ONLY AUDIT COMPLETE / IMPLEMENTATION HOLD**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Verified pre-write HEAD:** `2fc8e8db97196e82e8551c4dfc86ffeed59425cc`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Live Supabase project:** `daftar-al-mahall` (`yazhaltlreodwbyeclus`)

## 1. Latest CI gate

GitHub Actions run `48584098939` (run 2059) completed successfully:
- application tests passed;
- lint passed;
- TypeScript + Vite production build passed;
- all 23 SQL test files / 406 database assertions passed;
- empty-database migration replay passed;
- SECURITY DEFINER privilege diagnostic passed;
- Phase 10 concurrent cloud-link idempotency test passed;
- Phase 14 concurrent product-variant retry and both snapshot/variant lock orders passed;
- local Supabase was stopped at the end of the job.

This is validation of the branch's current source and isolated database. It is not a live multi-device acceptance test and does not reconcile the live migration ledger.

## 2. Live provenance audit — read-only

The following live tables exist:
- `operation_requests`;
- `sync_event_receipts`;
- `audit_logs`;
- `store_sync_change_log`;
- `store_sync_snapshots`.

The live schemas show:
- `operation_requests` records a store-scoped idempotency key, operation type, request hash, result ID, status, actor, and timestamps;
- `sync_event_receipts` records store/event identity, event/entity identity, result, request hash, actor, and timestamp;
- `audit_logs` records store, actor, action, entity type/ID, reason, details, idempotency key, and timestamp.

Observed live row counts at audit time:
- `operation_requests`: 0;
- `sync_event_receipts`: 0;
- `audit_logs`: 0;
- `store_sync_change_log`: 6.

No non-internal triggers were present on `operation_requests`, `sync_event_receipts`, or `audit_logs`. The business Change Feed trigger is installed on the supported business entities, but these three provenance/receipt tables are not independently projected into it.

Implication: the existing receipt/audit tables are useful server-side records, but the current schema does not provide a dedicated, replayable provenance mirror for a newly hydrated device. Do not claim operation receipt or audit history is replicated until the projection, snapshot, mappings, RLS, and client apply paths are implemented together.

## 3. Employee ledger — live schema check

None of the following tables currently exist in the live `public` schema:
- `employees`;
- `employee_pay_terms`;
- `employee_work_entries`;
- `employee_ledger_entries`.

The employee ledger remains local Dexie/domain functionality. Its date-validation bug has been fixed and covered by tests, but employee/payroll cloud synchronization is not implemented. Do not enable employee sync or imply employee balances are protected by cloud concurrency until the complete server RPC, immutable ledger, feed, snapshot, mappings, client apply, and backup version contract is delivered.

## 4. Safe next implementation boundary

The next implementation package must be forward-only and must not rewrite historical migration records:
1. Obtain trusted source bodies/checksums for every production-applied migration that is missing or differently named in the current repository.
2. Reconcile the production ledger to the source tree without using `migration repair`, fabricated timestamps, or reapplying historical DDL.
3. Design the provenance projection to expose only completed operation receipts and privacy-reviewed audit fields; never expose intermediate processing rows or raw request payloads.
4. Implement employee tables/RPCs with store-scoped foreign keys, append-only ledger, server-computed deltas, unique idempotency, reversal controls, exact role/RLS, and a consistent employee lock order.
5. Add entity mapping, Change Feed capture, snapshot union, local Dexie v11 mirrors, atomic apply, and backup manifest v2 in one coherent release series.
6. Test same-key replay, changed-payload conflict, concurrent approvals/payments/reversals, pay-term interval races, cross-store rejection, full-revision cursor atomicity, and snapshot/feed parity.

## 5. What was not changed

- No live DDL or DML was executed in this audit.
- No Auth users, stores, sales, inventory, debts, or other business rows were deleted or edited.
- No Supabase branch was created.
- No migration ledger entries were rewritten.
- No employee/provenance sync was enabled.
- No merge to `master` or Vercel deployment was performed.

**Disposition: F14-63 LIVE GAP AUDIT RECORDED. CI QUALITY GATE PASSED; RELEASE READINESS REMAINS HOLD.**
