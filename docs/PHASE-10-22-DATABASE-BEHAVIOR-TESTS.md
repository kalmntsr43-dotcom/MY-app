# Phase 10.22 — Database behavior integration tests

Date: 2026-12-08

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

On commit `8b48bc6308e8b3a2a3ee9e98f165b0c177227a3b`:

- Application tests: passed.
- Production bundle build: passed.
- All migrations applied from an empty local database: passed.
- Supabase database tests: 2 files, 29 assertions, all passed.
- Local Supabase stack stopped successfully.

## Coverage limits — not yet proven

These tests are a first behavioral gate, not a complete database certification. Still required:

- Sale and purchase return settlement, including mixed cash/credit behavior.
- Cancellation behavior and repeated cancellation requests.
- Damage and stock-count adjustment RPCs, including rollback.
- Catalog sync wrappers and entity mapping conflict cases.
- Trial/activation-code authorization and expiry rules.
- RLS role matrix for owner, manager, cashier, suspended member, anonymous user, and cross-tenant access across every sensitive table.
- Concurrent sales against the same stock and concurrent debt payments.
- End-to-end outbox worker tests against the local Supabase RPCs.
- Pull/snapshot and two-device hydration tests.

Do not infer that cross-device synchronization, full tenant isolation for every table, or subscription enforcement is complete from this test suite alone.
