# Phase 14 — financial two-session scenario adapters

**Status: SCENARIO CONTRACTS AUTHORED / BUSINESS RPC ADAPTERS AND EXECUTION STILL OPEN.**

The generic runner `scripts/phase14/run-two-session.sh` can launch two independent SQL files. The actual financial write RPC names and their argument contracts must be taken from the server implementation; they are intentionally not guessed here.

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

## Scenario 3 — sale versus purchase/settlement

Fixture: one product, known opening stock/value, one supplier, one customer/cash account, distinct sale and purchase keys.

- A submits a sale while B submits a purchase/stock receipt against the same product.
- A separate settlement schedule races the purchase payable/payment against the resulting supplier debt.
- Required: final quantity/value equals opening balance plus committed stock movements; purchase and sale each affect their own source documents once; supplier debt/payment allocation and cash movements reconcile; no duplicated settlement or orphan movement.

## Adapter interface still required

Implement test-only fixture functions and RPC adapters that:
- establish authenticated JWT claims independently in each session;
- call the exact current production RPC signatures (no test-only replacement of business logic);
- expose deterministic barriers with bounded lock/statement timeouts;
- capture SQLSTATE and stable operation keys;
- assert counts and aggregate balances after both sessions finish;
- always roll back fixture setup or discard the entire disposable database.

Do not create fake pass results by simulating business logic in test helper functions. Do not point the scripts at production or a shared development database.


## Launcher and current adapter status

Use `bash scripts/phase14/run-financial-two-session.sh <scenario>` to select one of the three A/B pairs. It delegates to the existing local-only runner, which requires a database named `phase14_test_*` on a local PostgreSQL server and never prints the connection URL.

**The SQL function `public.phase14_test_run_session(text,text)` is not implemented yet.** The schedules fail closed before any business write when it is absent. This is deliberate: the current reviewed migration set does not define the real sale, debt-payment, purchase, settlement, receipt, or idempotency RPC contracts needed to safely call and reconcile them. The client-side Dexie Outbox is not a server RPC and cannot stand in for it. Implementing a fake helper or inventing RPC signatures would create false confidence.

Next adapter prerequisite: inspect the final isolated schema's `pg_proc` definitions and the server migration history, then bind each scenario to the exact existing business RPCs and their stable request/receipt identifiers. Only after that should the test-only adapter implement fixture setup, two-session barriers, and post-run reconciliation of actual stock, debt, cash, movement, and receipt rows.
