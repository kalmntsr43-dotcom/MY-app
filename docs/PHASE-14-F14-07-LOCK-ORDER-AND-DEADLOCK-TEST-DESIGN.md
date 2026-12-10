# F14-07 — Unified lock-order proposal and isolated deadlock test design

**Branch:** feature/phase-14-financial-stock-concurrency-2026-12-10
**Required base:** 6fb9c4a05ec6709485b6fbd39ad181248fc30252
**Status:** Design only; no SQL, domain implementation, or database execution.

## 1. Evidence from reviewed RPC paths

| RPC family | Observed resource sequence | Concern |
|---|---|---|
| Sale / purchase posting | operation request → products (ascending product UUID) → debt/party effects → cash | Product locks precede cash effects |
| Payment | operation request → debts (ascending debt UUID) → party → cash | Debt/cash path overlaps invoice operations |
| Sale cancellation | sale header → debt → cash (if refund) → sale lines/products | Cash may be held before product |
| Purchase cancellation | purchase header → debt → products (ascending product UUID) → cash refund | Product may be held before cash |
| Returns | source header → source lines → debt if applicable → products in source-line order → cash settlement where applicable | Product order may differ from global product UUID order |

The opposing cash/product acquisition sequences are a candidate deadlock cycle, not a reproduced PostgreSQL deadlock.

## 2. Proposed canonical hierarchy

This is a proposal for a separately reviewed SQL change, not permission to edit SQL now:

1. Store-scoped operation_requests/idempotency row.
2. Source invoice and return headers, by fixed table rank then UUID.
3. Complete source-line set, by line UUID.
4. Complete distinct debt set, by debt UUID.
5. Customer/supplier party rows, with one documented stable sub-order.
6. Store cash-account row.
7. Complete distinct product set, by product UUID.
8. Complete distinct variant set, by variant UUID; parent product before child variant.
9. Dependent movements, allocations, audit rows, request completion and change-feed effects.

An operation may omit resource classes but must never acquire a higher-ranked class after a lower-ranked class. Lock complete distinct sets before processing invoice lines. Inspect triggers, foreign keys, helper functions and unique-index conflict paths for implicit locks. Retry deadlocks only with the original idempotency key and exact payload. Do not change accounting, allocation, valuation, return or cash policy.

## 3. Isolated two-session test design

### Disposable fixture

Use a disposable local PostgreSQL/Supabase database or separate throwaway project with reviewed migrations. Create one test store, one cash account, products P-A/P-B, and source invoices for cash sale cancellation and cash purchase cancellation/return. Do not use production identifiers, credentials, or data.

### Session orchestration

- Open independent authenticated database connections A and B, each with its own transaction and distinct idempotency key.
- A invokes sale cancellation; B invokes cash purchase cancellation or cash purchase return.
- Use test-only synchronization barriers at the cash/product lock boundary, or harness-level advisory locks that do not modify application tables.
- Arrange controlled overlap, apply statement and overall timeouts, and capture pg_stat_activity, pg_locks, server logs and SQLSTATE.
- Include a non-overlapping control pair to detect false positives.

### Assertions

Before remediation, claim a deadlock only if a controlled run returns SQLSTATE 40P01 and the wait cycle is captured; otherwise report not reproduced. After a future reviewed canonical-order migration, assert bounded completion or documented business rejection, no 40P01, and no partial effects.

Reconcile invoice and return/cancellation status, product quantity and stock value, debt remaining and party balance, cash balance, stock/cash movements, audit records, operation-request result and store revision/change-feed state. An aborted transaction must leave no partial effects. Retry with the same key and byte-equivalent payload; assert at most one logical effect.

## 4. Boundaries

- No production Supabase project, credentials, store IDs, or data.
- No SQL migration or SQL test file is added in this phase.
- No live database session or test execution is performed now.
- Keep the F14-04 fail-closed guard for productVariant.updated and productVariant.archived; do not bypass it.
- Any future migration must review all affected RPCs and implicit lock sources as one coherent change set.

## 5. Verification

Source review and design only. No SQL, database execution, tests, domain implementation, lint, typecheck, build, merge, master update, or deployment.