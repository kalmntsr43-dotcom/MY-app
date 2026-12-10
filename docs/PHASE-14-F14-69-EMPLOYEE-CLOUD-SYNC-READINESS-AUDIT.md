# F14-69 — Employee cloud-sync readiness and payroll migration safety audit

**Status: SOURCE RECONCILED / SECURITY AND SYNC GAPS CONFIRMED / NO LIVE EMPLOYEE DDL**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Pre-write HEAD:** `7196abddb31df9cccd4f06f3b1f0b720455ad235`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Recovered Phase 6 implementation source

The employee feature is not a blank design. The repository contains a prior implementation branch:
`feature/phase-6-employee-ledger-2026-12-09`, commit `2ae034303fe1b93bfadeaab43353056d88916271`.

That branch includes:
- `supabase/migrations/202612090014_phase6_employee_payroll_ledger.sql`;
- local Dexie tables and employee domain service;
- owner-only employee screen;
- backup/restore support and local unit tests.

The Phase 14 working branch already includes the local employee domain, types and Dexie tables, but it does not include the Phase 6 employee SQL migration. Live Supabase catalog checks from F14-63 found no employee/pay-term/work/ledger tables.

## 2. Why the Phase 6 SQL must not be applied unchanged

The recovered migration is a useful schema baseline, but its own comments explicitly defer trusted atomic RPC workflows and sync integration. Inspection also confirms:
- RLS is enabled, but not FORCE RLS on the four employee tables;
- the ledger is protected from direct authenticated INSERT/UPDATE/DELETE, but no complete owner-authorized command RPC family is present in this migration;
- employee profile INSERT/UPDATE is granted to authenticated with owner policies, while the more sensitive pay-term/work/ledger tables are read-only to authenticated;
- no Change Feed/snapshot entity projection or typed sync mappings are added;
- no employee operation-receipt contract is implemented;
- the reversal trigger validates basic original/amount/delta/reason consistency, but does not make the ledger immutable against privileged mutation nor serialize balance-sensitive business operations;
- no exclusion constraint or serialized RPC protects pay-term effective-date intervals from concurrent overlap.

Therefore applying this file to production now would create tables that appear available but cannot support the required cross-device payroll workflow safely. It would also risk exposing incomplete security semantics as a finished feature.

## 3. F14-68/F14-69 local ledger corrections

F14-68 changed employee movement identity:
- independent identical-value movements receive distinct generated keys;
- explicit stable keys replay the exact prior row;
- changed payload under the same key is rejected.

F14-69 adds reversal retry parity:
- retrying a reversal with the same original movement and same reason returns the already committed local reversal;
- attempting to reuse the original with a different reason is rejected;
- two new tests cover both outcomes.

These are local Dexie semantics only. They do not claim server-side idempotency or multi-device serialization.

## 4. Required implementation order before enabling employee cloud sync

1. Create a new forward-only employee schema migration from the recovered schema, after migration-history reconciliation.
2. Add forced RLS and exact table/column grants; deny all direct authenticated writes to pay terms, work entries and ledger.
3. Add a server-authoritative operation receipt/idempotency layer and narrowly scoped RPCs for profile/status, pay-term transitions, work recording/approval, movements and reversals.
4. Serialize all balance-sensitive operations under one documented employee lock order; server computes signed deltas and wage calculations.
5. Enforce append-only ledger semantics and one-reversal-per-original, with exact same-employee/store linkage and reason.
6. Add employee entity types to Change Feed, snapshots, mapping allowlists, dependency ordering, strict hydration and incremental apply.
7. Add local Outbox producers with durable intent keys created before command submission and exact retry behavior.
8. Extend export/import/backup schema validation and restore tests.
9. Add pgTAP, client tests and real two-session concurrency schedules; prove snapshot/feed parity and cross-store isolation.
10. Only then enable the employee sync feature for real stores.

## 5. Explicit hold

- No employee migration was applied to live Supabase.
- No production employee table or row was created.
- No existing store, account, sale, purchase, debt, stock, cash, or employee local data was deleted or rewritten.
- No Supabase development branch was created.
- No merge to `master` and no Vercel deployment.

**Disposition: F14-69 EMPLOYEE SYNC CONTRACT AND LEGACY MIGRATION AUDITED / SAFE SERVER IMPLEMENTATION REQUIRED / PHASE 14 HOLD.**
