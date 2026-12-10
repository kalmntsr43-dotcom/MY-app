# F14-62 — Latest quality gate and release blockers

**Status: CURRENT BRANCH QUALITY GATE PASSED; PRODUCTION RELEASE STILL HOLD.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Verified HEAD:** `f5cbd83eb7940ee8e8d0d61bf99ff8cbf5a5bb36`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**GitHub Actions run:** `48583485448` (run 2058, pull_request)  
**Supabase project:** `yazhaltlreodwbyeclus` (`daftar-al-mahall`)

## 1. Latest automated validation

The complete GitHub Actions run completed with conclusion `success`.

### Application validation
- `npm ci`: passed.
- `npm test`: passed, including the new employee pay-term date validation tests.
- `npm run lint`: passed.
- `npm run build`: passed.

### Isolated database validation
- Supabase CLI local stack startup: passed.
- Full migration replay from an empty local database: passed.
- SECURITY DEFINER privilege diagnostic: passed.
- Database behavior and tenant-isolation tests: passed.
- Concurrent Phase 10 cloud-link retry test: passed.
- Concurrent Phase 14 product-variant create/retry and snapshot-boundary race test: passed.
- Local Supabase shutdown: passed.

The Phase 14 shell harness failure in the preceding run was caused by an escaped shell variable in the DB URL assignment. The harness now reads `SUPABASE_DB_URL` correctly. The subsequent two-session concurrency run passed both variant-first and snapshot-first lock orders.

## 2. Additional local employee validation fix

The current branch contained a malformed regular expression in `createPayTerm()` that rejected valid `YYYY-MM-DD` dates. The expression is corrected and `src/domain/employeeLedger.test.ts` now covers:
1. accepting a valid ISO date;
2. rejecting a malformed date.

This is a local Dexie/domain fix only. It does not implement employee cloud synchronization.

## 3. Live Supabase observations — read-only

The current live project was queried without modifying account/store records:
- 10 Auth users total;
- 5 are anonymous Auth users and 5 are regular Auth users;
- the 5 anonymous users have store memberships and own stores;
- the `anon` Postgres role has no direct SELECT/INSERT access to the sampled tenant tables;
- the relevant RLS policies target `authenticated` and include ownership/store-membership predicates.

Because Supabase anonymous Auth users use the authenticated database role, anonymous sign-in remains a launch decision/security gate. Do not delete these test users or stores as part of a schema repair. If anonymous sign-in is not an intentional product feature, disable it through the supported Auth settings workflow before public launch, after preserving the user's intended test access.

Supabase also reports leaked-password protection disabled. Enable it before public account onboarding.

The broad SECURITY DEFINER advisor warnings require function-by-function review. The live privilege inspection showed the sampled public SECURITY DEFINER functions are not executable by the `anon` role; many are executable by `authenticated`. This is not by itself proof of a vulnerability: each RPC must be checked for `auth.uid()`, store membership, exact role checks, fixed search_path, and function ACL. Do not revoke authenticated EXECUTE wholesale because the application depends on intended RPC entry points.

## 4. Release blockers that remain

1. **Employee cloud synchronization is not implemented.** The four employee/payroll tables are absent from the live public schema and migration ledger. The separate Phase 6 SQL source is not a complete employee RPC/feed/snapshot/apply contract. Keep employee sync disabled until the complete cross-layer implementation is reviewed and tested.
2. **Server operation receipts and audit provenance are not replicated as dedicated feed/snapshot entities.** `operation_requests` and `audit_logs` exist, but the current feed/snapshot contract does not yet provide their safe, append-only projections.
3. **Migration body provenance is unresolved.** The live ledger and current Git migration filenames have documented version/name differences and production-only migration sources. Do not reset, retimestamp, mark-applied, or replay historical migrations to force apparent parity. Use a trusted deployment artifact or SQL/checksum export to reconcile them.
4. **Auth production settings need closure.** Anonymous sign-in intent and leaked-password protection must be resolved before public onboarding.
5. **Vercel deployment availability is separate from code quality.** Earlier Vercel responses reported the free daily deployment limit. Do not interpret that as a failed application build.
6. **Portable relink remains disabled.** Do not activate it until all employee/provenance/feed/snapshot and identity gates are closed.

## 5. Current repository safety

- Branch is ahead of `master`; no behind commits at the time of verification.
- `master` was not modified.
- No PR merge was performed.
- No new Supabase development branch was created.
- No test accounts, stores, sales, inventory, debts, or other production rows were deleted.
- This F14-62 record is an audit note; it does not change production schema or activate cloud sync.

**Disposition: F14-62 QUALITY GATE PASSED / RELEASE READINESS HOLD.**
