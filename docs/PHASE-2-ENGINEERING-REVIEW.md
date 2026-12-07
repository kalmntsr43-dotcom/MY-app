# Phase 2 — Engineering and workflow readiness review

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Status: REVIEW STARTED — not complete
- Owner decision: defer all database redesign, SQL, Supabase schema/RLS work and database implementation until the final database phase (Phase 9 in the revised plan).

## Scope of this phase

Phase 2 is now an application/domain engineering review, not database design. It must establish that the business rules and active application workflows are coherent before the final database is designed.

In scope:
1. Review the active application entry point and identify the real screens and data paths used by shop owners.
2. Compare active UI behavior with the domain operations and identify duplicate or inconsistent business logic.
3. Finalize workflow rules for products, sales, purchases, returns, customer/supplier balances, cash, expenses, inventory counts, damage and day close.
4. Identify gaps in validation, idempotency, ledger reconciliation, error handling and role behavior.
5. Define service/repository boundaries and integration sequence without creating or changing database schemas.
6. Record acceptance tests required before each workflow can be considered complete.

Out of scope by explicit owner decision:
- No new Supabase tables, SQL migrations, RPCs or RLS policies.
- No reset, deletion, migration or modification of any hosted database.
- No final database schema design or database cutover.
- No merge to master and no production deployment.

## Verified baseline

- The Phase 1 code-foundation workflow on commit `44ca60e94245e37adf212dc0cd8aac139ff15c27` completed successfully: 14 test files, 71 tests and production build passed.
- The Phase 1 closeout document records this evidence and explicitly lists work transferred to later phases.
- The development branch compares as 236 commits ahead of master and 0 behind at the time of this review. Keep the branch isolated.
- The current branch's latest combined status query showed successful Vercel checks. A GitHub Actions run was not returned for the queried later commit, so do not claim the 71-test workflow ran again on that later commit.
- The active application still loads `src/DaftarAlMahallMobile.tsx`; its main commercial state is persisted in browser localStorage.
- Dexie and domain operations exist, but the active legacy screens are not yet wired to them through a complete application service boundary.
- Supabase is currently used for the app/device access gate; no verified evidence shows that shop transactions are stored centrally or that live RLS has been audited.
- Quantity helpers and normalized gram/piece domain fields have been implemented in the local domain, but active UI coverage for all supported units (including half-kg and quarter-kg) is incomplete.
- No production database or production deployment was changed by this review.

## Phase 2 work order

### P2.1 — Active workflow inventory
Map each active screen, action, state field, validation rule and persistence path. Identify legacy/demo paths and unused feature screens.

### P2.2 — Business-rule consistency
Compare active UI calculations against domain operations. Resolve conflicts in prices, discounts, fractional weight sales, carton conversions, cost basis, debt allocation, returns, cash impact and stock reconciliation.

### P2.3 — Transaction integrity
Define and test expected atomic business outcomes for sale, purchase, payment, expense, return, damage, stock count and day close. No database implementation in this phase.

### P2.4 — Application service boundary
Specify typed commands/queries and repository contracts so UI components do not own accounting rules or write directly to localStorage/Dexie/Supabase. Keep the target adaptable to the owner's later database decision.

### P2.5 — Error and recovery behavior
Define duplicate-tap protection, retry behavior, validation messages, interrupted operations, backup/restore expectations and offline status. Do not claim server-side guarantees before a server exists.

### P2.6 — Phase 2 acceptance
Produce a complete workflow matrix, resolved domain decisions, prioritized implementation backlog and test plan. Phase 2 is complete only when these artifacts agree with the active code and all phase-specific checks pass.

## Critical risks carried forward

1. Active UI and domain behavior are not yet one coherent implementation.
2. The current localStorage persistence path is not a suitable final multi-device SaaS data architecture.
3. The app/device access gate is not user authentication or tenant authorization.
4. Quantity conversion and weight pricing need end-to-end UI verification.
5. Supplier balances, payment source, cash movements and stock purchases need one consistent workflow.
6. Returns and cancellations must preserve links to original documents and reconcile stock, cash and debt.
7. Reports must distinguish revenue, gross profit, operating expenses and cash flow.
8. Backup/restore and offline behavior require real acceptance tests later.

## Phase 2 exit criteria

- Every core shop workflow has a documented active path and expected outcome.
- Active UI and domain rules have no unresolved contradictory calculations.
- Quantity, money, costing and ledger invariants are specified and tested.
- UI-to-domain service contracts are documented and ready for implementation.
- All remaining database-specific decisions are deliberately deferred to Phase 9.
- No unverified claim of production readiness, database security or offline correctness is made.

## Release boundary

This review is documentation only. It does not alter Supabase, hosted data, production settings, or deployment. Do not merge to master or publish a production release as a consequence of this review.
