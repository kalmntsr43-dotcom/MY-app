# Phase 8.2 — Integrated Commercial Acceptance Journeys

## Scope

This phase adds end-to-end domain acceptance coverage for one store across a complete operating day. It exercises the existing local Dexie transaction layer; it does not claim server-side atomicity or production database acceptance.

## Integrated journey

Test file: `src/domain/endToEndAcceptance.test.ts`

The main acceptance test executes, with one shared `storeId` and linked references:

1. Opening cash.
2. A supplier purchase split between cash and credit.
3. A customer sale split between cash and credit.
4. Partial customer debt collection.
5. Partial supplier debt payment.
6. A credit-mode sale return linked to the original customer invoice.
7. A purchase return linked to the original supplier invoice.
8. Stock damage.
9. Physical stock-count reconciliation.
10. Operating expense and owner withdrawal.
11. Report reconciliation.
12. Day close against the expected cash balance.

### Expected reconciliations

- Final product quantity: 4 units.
- Final product carrying value: 400 YER.
- Customer outstanding balance and debt ledger: 50 YER.
- Supplier outstanding balance and debt ledger: 200 YER.
- Cash account and cash movement ledger: 4,550 YER.
- Stock movement ledger: +4 units and +400 YER carrying value.
- Report: gross sales 600, returns 150, net sales 450, cost of goods 300, damage 100, expenses 100, net profit -50 YER.
- Period cash receipts: 400 YER; period cash payments: 850 YER. Opening cash is intentionally excluded from operating receipts.
- Reported product quantity is net units sold after returns (3 units), not on-hand stock; on-hand quantity is asserted independently as 4.
- Day close: expected 4,550 YER, actual 4,550 YER, difference 0.

## Failure / rollback coverage

A second acceptance test verifies that:
- An expense that would make cash negative is rejected without creating an expense or cash movement and without changing the cash balance.
- A sale exceeding available stock is rejected without creating a sale, stock movement, or cash change.

## CI validation

- Commit: `fa327c71bcde6decd7f20142e4b936beb7559473`
- Workflow run: [47885696885](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/47885696885)
- Install dependencies: success.
- Tests: success — 173 tests across 21 test files.
- Production TypeScript/Vite build: success.

## Boundaries and remaining acceptance work

- These are automated domain tests using fake IndexedDB, not tests on real Android devices, camera hardware, USB/Bluetooth scanners, receipt printers, or real user workflows.
- The active commercial data path is still local browser storage; these tests do not establish Supabase tenant isolation, RLS correctness, server RPC atomicity, or multi-device synchronization.
- Manual acceptance on representative phones and browsers, plus the later database/server acceptance phase, remains required.
- No Supabase schema or data was changed. No merge to main/master and no production deployment was performed.
