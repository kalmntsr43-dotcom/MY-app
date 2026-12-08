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

## Subsequent expansion — 2026-12-08

The database behavior suite was expanded after the original 29-assertion run:

### `supabase/tests/30_cancellation_integrity.test.sql` — 30 assertions

- Cashier cancellation denial and no mutation on rejection.
- Sale cancellation reverses stock, stock value, customer debt, customer balance, and cash.
- Sale cancellation replay returns the original result without duplicate ledger or audit rows.
- Purchase cancellation reverses stock, stock value, supplier debt, supplier balance, and cash.
- Purchase cancellation replay returns the original result without duplicate ledger or audit rows.
- Reusing either cancellation key with a changed payload is rejected.

### `supabase/tests/40_return_integrity.test.sql` — 34 assertions

- Credit return offsets the outstanding customer debt and restores stock.
- Cash-mode sale return refunds cash only after the outstanding debt has been offset.
- Sale return replay does not duplicate return, cash, stock, or audit records.
- Mixed purchase return offsets supplier debt first and refunds the remaining amount in cash.
- Purchase return replay does not duplicate records.
- Sale and purchase return quantities cannot exceed their remaining original line quantities.

On commit `e826f50c23f5384770b80b1ab3af48d9399d7270`, CI passed all four database test files with **93 assertions**. The migration reset, application tests, and production build also passed.

## Further expansion — 2026-12-08

### `supabase/tests/50_inventory_cash_integrity.test.sql` — 30 assertions

- Opening cash balance is recorded separately and creates one cash movement.
- Opening cash replay is idempotent and changed-payload reuse is rejected.
- Opening cash cannot overwrite an account after cash activity.
- Inventory damage reduces quantity and stock value at known average cost.
- Damage replay does not duplicate records.
- Negative-stock prevention rejects damage beyond available quantity.
- Stock count reconciles lower, zero, and newly discovered positive quantities.
- Stock count values adjustments using proportional stock cost or last-known unit cost.
- Stock count replay is idempotent; negative actual quantities are rejected.
- Inventory adjustments create stock movement and audit records without changing cash.

On commit `0a3e2a1a0dc7403abf42e00b3df99e4418b39a55`, CI passed **five database test files with 123 assertions**. All migrations applied from an empty local database, application tests passed, and the production build passed.

## Sync wrapper expansion — 2026-12-08

### `supabase/tests/60_inventory_sync_wrappers.test.sql` — 27 assertions

- Local product identity is resolved to a distinct remote product ID.
- Damage and stock movement mappings are created and verified.
- Damage sync replay returns the same remote identity without duplicate writes.
- Expected-cost mismatch and conflicting identity mapping both roll back the base damage and stock mutation.
- Stock-count wrapper validates the expected system quantity, difference, and cost impact.
- Stock-count and stock-movement mappings are created.
- Stock-count replay returns the original remote identity after the product quantity has already changed.
- Stale expected quantity and incorrect cost impact roll back the base stock-count mutation.

Migration `202612080019_stock_count_sync_replay_guard.sql` fixes the replay ordering for the stock-count wrapper. On commit `cf698793525c38977d18e8b7f4fd2fb8887ad58f`, CI passed **six database test files with 150 assertions**. All migrations, application tests, and the production build passed.

## Cash and expense sync expansion — 2026-12-08

### `supabase/tests/70_cash_expense_sync_wrappers.test.sql` — 25 assertions

- Cash withdrawal sync records a movement and local-to-remote mapping.
- Withdrawal replay returns the same movement and does not duplicate it.
- Changed-payload replay and insufficient-cash withdrawals are rejected.
- Expense sync creates the expense and linked cash movement with both identity mappings.
- Expense replay returns the same remote expense without duplication.
- Insufficient-cash expenses are rejected.
- Conflicting expense or cash-movement mappings roll back the cash debit and underlying record.

On commit `4a457802d6a947e222d9f87d9c685c81ce16940e`, CI passed **seven database test files with 175 assertions**. All migrations, application tests, and the production build passed.

## Latest verified suite — 2026-12-08

On commit `1febb3813096a218be7542e18819f8934cf9090e`, CI passed:

- All migrations, including migration 020, applied from an empty local Supabase database.
- Application tests and production build passed.
- Twelve SQL test files passed with **293 assertions**.
- Local Supabase stopped successfully.

Additional wrapper coverage now includes:

### `supabase/tests/80_sale_purchase_sync_wrappers.test.sql`

- Sale and purchase wrappers resolve mapped product, customer, and supplier identities.
- Repeated product lines preserve stable invoice-line IDs.
- Credit sale and purchase debts are mapped.
- Missing debt identity and conflicting invoice mappings are rejected with rollback.

### `supabase/tests/90_payment_sync_wrapper.test.sql` — 20 assertions

- Partial customer payment resolves the remote debt identity.
- Stable payment-allocation IDs are preserved and mapped.
- Debt remainder, customer balance, and cash are checked.
- Replay is idempotent; changed payloads and conflicting payment/allocation mappings roll back.

### `supabase/tests/100_catalog_opening_sync.test.sql` — 25 assertions

- Product create with opening stock movement, product update, and archive.
- Customer/supplier creation with client-generated identities.
- Catalog identity conflicts roll back.
- Opening customer debt replay does not double the balance.
- Cash opening maps the account and conflicting mapping rolls back account creation.

### `supabase/tests/110_return_cancellation_sync.test.sql` — 20 assertions

- Credit sale return resolves sale and debt mappings.
- Mixed purchase return applies supplier debt before any cash refund.
- Return replay preserves remote return identity.
- Sale and purchase cancellation wrappers resolve remote invoice IDs.
- Cancellation replay returns the same remote invoice identity.
- Final stock and cash balances are verified.

## Remaining coverage limits

The 268 assertions are a meaningful behavior gate, not a complete database certification. Still required:

- Full RLS matrix for owner, manager, cashier, suspended member, non-member, and anonymous access across every sensitive table.
- Concurrent sales against the same stock and concurrent payments against the same debt.
- Return permutations after prior partial payments, multiple partial returns, and rounding edge cases.
- Cancellation after prior returns or partial debt settlement.
- End-to-end outbox delivery tests with network interruption, retry, app restart, and server acknowledgement.
- Pull/snapshot, hydration, interrupted restore, and two-device consistency tests.
- Trial/activation-code authorization, expiry, and owner administration tests against Supabase.
- Full backup/restore and ledger reconciliation tests.

Do not infer that cross-device synchronization, every RLS combination, or subscription enforcement is complete from this suite alone.
