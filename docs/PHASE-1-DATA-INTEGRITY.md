# Phase 1 — Data integrity notes

## Active application path

The active React entry still renders the legacy `src/DaftarAlMahallMobile.tsx` workflow. The newer Dexie domain operations are not yet wired into the live cashier and ledger screens. Passing tests for the domain layer must not be interpreted as proof that the active UI uses those operations.

## Changes made in the development branch

- Financial expense and supplier records are now voided instead of physically removed. The original records remain in local app data with a void marker and timestamp.
- Voided expenses no longer contribute to expense summaries or cash/profit calculations.
- Voided supplier records no longer contribute to supplier totals and cannot be edited or receive further payments.
- Paid supplier amounts are now deducted from the combined available-cash estimate. Owner withdrawals remain cash outflows but are excluded from operating profit.
- Expense and supplier money inputs now require safe, positive integer amounts; optional payment additions may be zero but cannot be negative, fractional, or exceed the safe integer range.
- Sale and purchase return operations now validate aggregated quantities and safe monetary totals, reject product references crossing store boundaries, and reject credit refunds that would otherwise create an incorrect customer debt. Credit refunds are accepted only when the original sale has enough outstanding customer debt to absorb the full return.
- The active legacy UI's untracked quick-restock controls were disabled with an explanatory warning. Existing-product restocking must be rebuilt as a proper purchase/stock transaction that records product cost and payment source.
- Supplier payment updates reject overpayment instead of silently capping the paid amount.
- Purchase posting now verifies that any selected supplier belongs to the same store before changing stock or balances, and rejects unsafe resulting stock quantities/values.
- Cash opening now requires a non-negative safe integer and cannot reset an existing cash balance after any cash movement has been recorded; replaying the same idempotency key remains safe.
- Added unit tests for record retention, active-record filtering, and safe money validation.

## Still unverified / not yet solved

- Supplier bills remain a separate supplier-balance register; they are not yet connected to stock purchases or product quantities. The form does not identify the payment account, so paid supplier amounts are not safely reflected in cash balances yet; this must be designed with an explicit payment source rather than guessed.
- The active legacy UI does not yet provide a fully audited return/cancellation workflow for sales and purchases. The safer return operations exist in the separate domain layer, but are not yet wired to the live screens; do not expose them to production users until the UI is connected and end-to-end tested.
- Expenses and most active UI records are still stored in browser localStorage. The newer IndexedDB/Dexie architecture is not yet the active persistence path.
- The live Supabase schema, Row Level Security policies, and backend authorization have not been audited because no authenticated database inspection has been performed.
- Real-device backup/restore, offline behavior, and data migration have not been field-tested.
- Production has not been changed; these changes exist only on the development branch.

## Safety rule

Do not merge this branch into `master`, publish a production deployment, or run a destructive migration without a separate explicit approval and a verified data backup.

## Phase 1 closeout — 2026-12-07

**Phase status: CLOSED as an audit and code-foundation phase.** This does not mean the product is production-ready or that the remaining architecture work is complete.

### Verified CI evidence

- Branch: `development/yer-only-greenfield`
- Verified code commit: `44ca60e94245e37adf212dc0cd8aac139ff15c27`
- GitHub Actions workflow: `Quality checks`, run `47839341702`
- Result: success; all workflow steps completed.
- Tests: 14 test files passed, 71 tests passed, including `ledgerReconciliation.test.ts` (2) and `setup.test.ts` (2).
- Production build: `npm run build` succeeded, including TypeScript build and Vite production bundle.

The CI dependency installation reported 4 moderate severity npm audit vulnerabilities. They are recorded for the security/dependency review; the workflow did not run `npm audit` as a failing gate.

### Explicitly transferred to later phases

These are not silently marked complete:

1. **Phase 2 — database design:** finalize canonical quantity/unit and costing rules, tenant-aware schema, payment allocations, cash accounts and business-date/timezone rules.
2. **Phase 3 — database implementation:** inspect the actual hosted Supabase schema and RLS read-only first; version approved migrations; implement server-authoritative atomic operations and tenant-isolation tests in an isolated development project.
3. **Phase 4 — engineering integration:** extract domain operations from direct Dexie coupling and connect the active UI through typed services/repositories. The active legacy screen still uses localStorage; Dexie domain code is not yet the active persistence path.
4. **Phases 5–7 — product workflows:** integrate and end-to-end test the redesigned UX, POS, purchases, inventory, debts, expenses, returns, cash and reports.
5. **Phases 8–9 — security and acceptance:** authentication/membership, RLS, dependency review, backup/restore, offline synchronization, concurrency and real-device testing.

### Release boundary

- No live Supabase schema or RLS inspection is claimed.
- No production database, access policy or deployment was changed by this closeout.
- Do not merge this branch into `master` or publish it as production until the later-phase acceptance criteria are met and a separate release decision is made.
- Vercel checks previously reported a `build-rate-limit` restriction. This is separate from the successful GitHub Actions test/build workflow and is not evidence of a source-code test failure.
