# Phase 14 — financial two-session scenario adapters

**Status: SCENARIO CONTRACTS AUTHORED / BUSINESS RPC ADAPTERS AND EXECUTION STILL OPEN.**

The generic runner `scripts/phase14/run-two-session.sh` launches two independent SQL files. The financial RPC signatures have now been extracted from the repository migrations and cross-checked against `src/data/syncWorker.ts`; see `scripts/phase14/FINANCIAL-RPC-CONTRACT-INVENTORY.md`. The actual isolated-database fixture and barrier contract is still missing.

## Common requirements

Each scenario must run with two distinct authenticated users who have active memberships in one disposable test store. Both sessions need independent PostgreSQL connections and deterministic barriers. Fixtures must be created only in a disposable database and cleaned up by the fixture owner after both sessions finish.

The adapter must emit one machine-readable line per session:
`PHASE14_RESULT scenario=<name> session=<A|B> outcome=<committed|conflict|rejected> operation_id=<stable-id>`

A coordinator must assert both session outcomes and reconcile the complete ledger, not just RPC return values. The SQL below is a session contract; `phase14_test_*` helpers are test-only adapter functions that do not yet exist. Until the adapter/fixture SQL is implemented, these files must not be treated as runnable tests.

## Scenario 1 — last-unit sale

Fixture: one product with quantity 1, negative stock disabled, two eligible cashier/owner test identities, distinct sale keys.

- A and B reach a barrier after reading the same expected stock version.
- Release both to submit sales concurrently.
- Required: exactly one sale commits; the other receives a typed insufficient-stock/stale-base conflict; stock is 0; exactly one stock movement, one cash movement (if cash sale), and one durable operation receipt exist; no negative quantity.

## Scenario 2 — two payments against one debt

Fixture: one open customer debt with remaining balance 100 (minor units are not used; app currency is integer YER), two independent payment intents whose sum exceeds the remaining debt.

- A and B reach a barrier after loading the same debt version.
- Release both payment submissions.
- Required: total applied amount never exceeds 100; debt remaining is nonnegative; each committed payment has exactly one allocation and matching cash movement; rejected payment has no partial ledger writes; party balance and cash balance reconcile.

## Scenario 3 — sale versus purchase, then supplier settlement

Fixture: one product with opening quantity 5, one supplier, two eligible owner/manager identities, cash opening balance 1,000, distinct sale and purchase keys.

- Session A submits a cash sale for one unit while session B submits a purchase receipt for two units with a 100 supplier payable and 100 cash payment.
- Both sessions meet at the committed arrival barrier before either financial RPC begins.
- After `apply_purchase_sync_event` returns its durable supplier-debt mapping, session B submits `apply_payment_sync_event` to settle that newly created payable in full. This settlement is sequentially dependent on the committed purchase; it is not a third concurrent session.
- Required: both sessions commit; final quantity is 6; one sale, one purchase, one supplier payment, and one completed supplier debt; three operation receipts; seven local/remote mappings; two stock movements; three cash movements; audit entries; final cash balance 950.

## Implemented test-only adapter contract

`install-test-adapter.sql` defines `public.phase14_test_run_session(text,text)` and `public.phase14_test_arrive(text,text)` only for a disposable local database. The schedule commits an arrival marker in a separate statement; the runner waits until both different backend PIDs have arrived, bounded at 30 seconds. This avoids relying on uncommitted barrier rows or timing sleeps.

`prepare-fixtures.sql` creates three isolated stores and known product/customer/supplier/debt/cash fixtures. It requires two pre-existing local Auth test users via `PHASE14_USER_A_ID` and `PHASE14_USER_B_ID`; it refuses the same user ID, missing Auth users, a non-`phase14_test_*` database, or a non-local server. It does not create Auth users or delete data.

The adapter establishes the JWT subject/role claims independently in each backend, calls only the confirmed `apply_sale_sync_event`, `apply_purchase_sync_event`, and `apply_payment_sync_event` wrappers, captures SQLSTATE/error outcome, and writes a test-only result row. It does not simulate the business operation. The post-run assertion checks durable `operation_requests`, `sync_entity_mappings`, financial documents, debts, allocations, stock/cash movements, audit rows, and balances.

The helper belongs only in test setup SQL, never in a production migration. Use a fresh disposable database; do not point the scripts at production or shared development data.


## Launcher and current adapter status

Use `bash scripts/phase14/run-financial-two-session.sh <scenario>` to select one of the three A/B pairs. It delegates to the existing local-only runner, which requires a database named `phase14_test_*` on a local PostgreSQL server and never prints the connection URL.

**The test-only adapter is now authored but not executed.** The exact production wrapper and receipt contracts remain those documented in `FINANCIAL-RPC-CONTRACT-INVENTORY.md`. The two-session schedules now have a committed arrival phase, and the supplier settlement is performed after the purchase RPC returns its mapped supplier debt. No test helper is added to production migrations.
