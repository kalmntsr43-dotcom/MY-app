# Phase 14 — verified financial RPC and cloud receipt contracts

**Evidence source:** repository migrations and the existing client sync worker on branch `feature/phase-14-f14-79-employee-server-sync-2026-12-10`. This is a source-code contract inventory, not a claim about the currently deployed/live database. The read-only catalog query is `scripts/phase14/inspect-financial-rpc-contracts.sql`; it has not been run.

## Confirmed RPC signatures

### Atomic business RPCs

- `public.post_sale(p_store_id uuid, p_date_key date, p_subtotal bigint, p_discount bigint, p_total bigint, p_cash_paid bigint, p_credit_paid bigint, p_idempotency_key text, p_lines jsonb, p_customer_id uuid default null) returns uuid`
  - Source: `202612070003_phase9_atomic_sales_rpc.sql`.
  - Locks product rows in stable product-ID order, checks available quantity, then writes sale, lines, stock movements, customer debt/balance, cash movement, audit log, and operation request in one transaction.
- `public.post_purchase(p_store_id uuid, p_date_key date, p_total bigint, p_cash_paid bigint, p_credit_paid bigint, p_idempotency_key text, p_lines jsonb, p_supplier_id uuid default null) returns uuid`
  - Source: `202612070004_phase9_atomic_purchase_rpc.sql`.
  - The purchase document and inventory/cash/supplier-debt effects are server-side atomic writes.
- `public.post_payment(p_store_id uuid, p_date_key date, p_party_type text, p_party_id uuid, p_amount bigint, p_idempotency_key text, p_allocations jsonb, p_channel text default null, p_note text default null) returns uuid`
  - Source: `202612070005_phase9_atomic_payments_rpc.sql`, later extended in `202612080010_payment_sync_identity.sql`.
  - Locks target debts in stable ID order, validates each allocation against remaining debt, and writes payment, allocations, debt/party balance, cash movement, audit log, and operation request atomically. Supplier payments are restricted to owner/manager by the server function.

### Client-to-cloud sync wrappers actually called by `src/data/syncWorker.ts`

- `public.apply_sale_sync_event(p_store_id uuid, p_local_sale_id uuid, p_local_debt_id uuid, p_date_key date, p_subtotal bigint, p_discount bigint, p_total bigint, p_cash_paid bigint, p_credit_paid bigint, p_event_key text, p_lines jsonb, p_customer_id uuid default null) returns jsonb`
- `public.apply_purchase_sync_event(p_store_id uuid, p_local_purchase_id uuid, p_local_debt_id uuid, p_date_key date, p_total bigint, p_cash_paid bigint, p_credit_paid bigint, p_event_key text, p_lines jsonb, p_supplier_id uuid default null) returns jsonb`
  - Both are defined in `202612080009_sale_purchase_sync_wrappers.sql`; they call the atomic `post_sale` / `post_purchase` RPCs, then preserve stable local-to-remote mappings for the document, lines, and any credit debt.
- `public.apply_payment_sync_event(p_store_id uuid, p_local_payment_id uuid, p_event_key text, p_date_key date, p_party_type text, p_party_id uuid, p_amount bigint, p_allocations jsonb, p_channel text default null, p_note text default null) returns jsonb`
  - Defined in `202612080010_payment_sync_identity.sql`; the client passes mapped remote party/debt IDs and stable local allocation IDs. The wrapper delegates to the atomic payment operation and records payment/allocation mappings.

## Durable idempotency and receipt records

There is **no separate `cloud_receipts` or `financial_receipts` table** in the reviewed migrations. The durable operation receipt is represented by:

- `public.operation_requests`: unique `(store_id, idempotency_key)`, with `operation_type`, `request_hash`, `status`, `result_id`, `created_by`, and completion timestamp. Atomic RPCs use this row to reject same-key/different-payload reuse and return the prior `result_id` for completed replay.
- `public.sync_entity_mappings`: stable `(store_id, entity_type, local_entity_id) -> remote_entity_id` identity records for documents, lines, debts, payments, and payment allocations. These mappings are not a replacement for the operation request receipt.
- Business ledger rows: `sales`, `sale_lines`, `purchases`, `purchase_lines`, `payments`, `payment_allocations`, `debts`, `stock_movements`, `cash_movements`, `cash_accounts`, and `audit_logs`.

## Scenario-to-contract map

1. **last_unit_sale:** each independent session calls `apply_sale_sync_event` with its own local sale/debt IDs and distinct `p_event_key`; wrapper forwards that key to `post_sale.p_idempotency_key`. Product row locking plus the quantity check should permit at most one sale of the final unit. Reconcile `operation_requests`, sale/line rows, stock movements, product quantity, and cash/debt effects.
2. **concurrent_debt_payments:** both sessions call `apply_payment_sync_event` with distinct event keys and allocations to the same mapped debt. The underlying payment RPC locks debt rows in stable order and rejects any allocation exceeding the post-lock remaining amount. Reconcile payments, allocations, debt remaining, party balance, cash movements, and operation requests.
3. **sale_vs_purchase_settlement:** session A calls `apply_sale_sync_event` while session B calls `apply_purchase_sync_event` against the same product. After the purchase wrapper returns its mapped supplier debt ID, session B calls `apply_payment_sync_event` with `p_party_type='supplier'`; this settlement is sequentially dependent on the committed purchase, not a third concurrent session. The fixture uses an owner and manager because supplier settlement is owner/manager-only under `post_payment`.

## Adapter implementation status

The test-only adapter is authored in `install-test-adapter.sql`, with fixture seeding in `prepare-fixtures.sql`, committed arrivals in `phase14_test_arrive(text,text)`, and post-run ledger reconciliation in `assert-financial-scenario.sql` / `phase14_test_assert_scenario(text)`. It invokes the three verified sync wrappers and never duplicates business logic. The helper is explicitly excluded from production migrations and guarded to local databases whose names begin with `phase14_test_`.

The fixture seeder requires two already-provisioned local Auth identities. It creates generated PHASE14 stores and records for all three scenarios. The sale-versus-purchase case runs sale and purchase concurrently, then settles the supplier payable sequentially in the purchase session after the wrapper returns the remote debt mapping.

**Important verification boundary:** the scripts are authored only. The SQL has not been installed or executed, so syntax, local Supabase Auth claim behavior, RPC execution, barrier behavior, and all ledger assertions remain unverified. A successful code commit is not a concurrency pass. The first actual execution must be against a fresh disposable local database after applying the repository migrations; Phase 14 remains **NOT VERIFIED / HOLD**.
