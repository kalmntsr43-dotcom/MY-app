# Phase 10.22 — Database behavior integration tests

Date: 2026-12-08

Update: 2026-12-08 — expanded to include cancellation retry coverage in Phase 10.23.

## Purpose

Add executable PostgreSQL/Supabase behavior tests to the isolated database CI job. The existing migration reset proves that the schema can be created from an empty database; these tests additionally exercise selected transactional RPC behavior and tenant boundaries.

## Test execution

The `database-integration` GitHub Actions job now runs, in order:

1. Start an isolated local Supabase stack.
2. Run `supabase db reset` to recreate the database and apply every migration from an empty state.
3. Run `supabase test db` against the local stack.
4. Stop the local stack, including on failure.

No production Supabase project is contacted or modified by this workflow.

## Test files and verified behavior

### `supabase/tests/10_sale_integrity.test.sql` — 11 assertions

- A sale can contain the same product on multiple invoice lines with distinct line identities and prices.
- The combined quantity is deducted from stock.
- Stock value is reduced by the combined line cost.
- Each invoice line produces its own stock movement.
- Cash is posted once for the sale total.
- Replaying the same idempotency key returns the original sale and does not create another sale.
- Reusing an idempotency key with a different payload is rejected.
- RLS hides another store's product catalog.
- The sale RPC rejects a product belonging to another store.

### `supabase/tests/20_purchase_payment_integrity.test.sql` — 18 assertions

- A purchase can contain repeated product lines.
- Purchase quantity and stock value increase by the aggregate line quantities and costs.
- Mixed cash/credit purchase settlement updates cash and supplier debt separately.
- Supplier balance reflects the unpaid portion.
- Replaying a purchase idempotency key returns the original purchase without duplication.
- Supplier partial payment allocates against the supplier debt.
- Supplier debt, supplier balance, and cash balance are updated by the payment amount.
- Payment allocation preserves its stable client-generated ID and allocation order.
- Replaying a payment idempotency key returns the original payment without duplication.

## CI result

On commit `3b7289c6003324f2ca8d0648717c15fc8b458713`:

- Application tests: passed.
- Production bundle build: passed.
- All migrations applied from an empty local database: passed.
- Supabase database tests: 3 files, 59 assertions, all passed.
- Local Supabase stack stopped successfully.

### `supabase/tests/30_cancellation_integrity.test.sql` — 30 assertions

- Cashier role is denied sale cancellation.
- A rejected cancellation leaves the sale confirmed.
- Owner sale cancellation reverses stock, stock value, customer debt, customer balance, and cash.
- Retrying sale cancellation with the same key returns the original result without duplicate ledger or audit rows.
- A changed sale cancellation payload under the same key is rejected.
- Owner purchase cancellation reverses stock, stock value, supplier debt, supplier balance, and cash.
- Retrying purchase cancellation with the same key returns the original result without duplicate ledger or audit rows.
- A changed purchase cancellation payload under the same key is rejected.

## Coverage limits — not yet proven

These tests are a first behavioral gate, not a complete database certification. Still required:

- Sale and purchase return settlement, including mixed cash/credit behavior.
- Cancellation after returns, after partial debt payments, and with insufficient cash/stock; basic cancellation and replay behavior are now covered.
- Damage and stock-count adjustment RPCs, including rollback.
- Catalog sync wrappers and entity mapping conflict cases.
- Trial/activation-code authorization and expiry rules.
- RLS role matrix for owner, manager, cashier, suspended member, anonymous user, and cross-tenant access across every sensitive table.
- Concurrent sales against the same stock and concurrent debt payments.
- End-to-end outbox worker tests against the local Supabase RPCs.
- Pull/snapshot and two-device hydration tests.

Do not infer that cross-device synchronization, full tenant isolation for every table, or subscription enforcement is complete from this test suite alone.
