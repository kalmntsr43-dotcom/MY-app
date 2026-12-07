# Phase 2 — Canonical data contract

- Status: Draft for engineering review; not an applied database migration.
- Scope: Shared contract between the active application, domain services, Supabase/Postgres and the Dexie offline cache.
- Safety: This document does not modify Supabase, production data, deployment settings or the existing access policies.

## 1. Non-negotiable architecture rules

1. Supabase/Postgres is the canonical source of truth for commercial records.
2. Dexie is a local read cache and durable pending-operation queue. It is not a second accounting authority.
3. The active UI must call typed application services/repositories. It must not write commercial records directly to localStorage, Dexie or Supabase tables.
4. Money is stored as integer Yemeni rials (YER) only. No SAR amounts, exchange rates or decimal currency values belong in the commercial ledger.
5. Quantities may require fractional precision for weight-based products. Quantity precision and unit conversion must be explicit and consistent; do not round fractional stock quantities to integers.
6. All financial and stock-changing commands are authorized and executed atomically on the server.
7. Every tenant-owned record is scoped to a shop. The server derives allowed shop access from authenticated membership, never from a client-supplied storeId alone.
8. Posted financial and stock events are immutable. Corrections use linked returns, reversals or adjustment events, not destructive edits/deletes.
9. Every write command has a stable idempotency key scoped to the shop and operation. Retried requests must not post twice.
10. No service-role key or other privileged secret may be shipped to the browser.

## 2. Identity and tenant boundary

### Required entities

- `profiles`: application user profile keyed to the authenticated Supabase user.
- `stores`: shop identity and shop-level configuration.
- `store_memberships`: user-to-shop membership, role and membership status.
- `devices` (if device approval remains a product requirement): device registration and approval metadata. Device approval is not a substitute for user authentication or shop membership.

### Authorization rules

- A user can access a shop only through an active membership.
- Roles are enforced on the server for each command; hiding a UI control is not authorization.
- A user may belong to more than one shop.
- Every tenant-owned table must have RLS enabled and policies based on authenticated membership.
- Anonymous access must not permit reading, inserting, updating or deleting shop commercial data.
- The existing `app_access` device/trial gate must remain separate from commercial data authorization until its replacement is designed and tested.

## 3. Commercial entities and ownership

| Area | Canonical records | Ownership / key relationships |
|---|---|---|
| Catalog | `products`, `categories` (if needed) | Each product belongs to one shop; barcode uniqueness is scoped to shop |
| Parties | `customers`, `suppliers` | Each party belongs to one shop |
| Sales | `sales`, `sale_lines` | Sale belongs to shop; lines reference products in same shop |
| Purchases | `purchases`, `purchase_lines` | Purchase belongs to shop; lines reference products in same shop |
| Inventory | `stock_movements`, optional `stock_balances` projection | Every movement references a shop, product and source operation |
| Customer/supplier debt | `debt_entries`, `payments`, `payment_allocations` | Entries and allocations remain within one shop and one party |
| Cash | `cash_accounts`, `cash_movements`, optional daily snapshots | Every cash movement is linked to its originating business operation |
| Expenses | `expenses` | Shop-owned; cash impact is represented by a linked cash movement |
| Returns | `sale_returns`, `sale_return_lines`, `purchase_returns`, `purchase_return_lines` | Must reference original confirmed document and enforce remaining returnable quantities/amounts |
| Loss / stock count | `damages`, `stock_counts` | Append-only adjustment events with reason, actor and linked stock movement |
| Closing | `day_closes` | Shop and business date; closing cannot silently rewrite posted events |
| Reliability | `operation_requests` or equivalent idempotency log, `audit_logs` | Unique idempotency scope; actor and outcome recorded |

Names above are logical names, not a finalized SQL migration. Existing domain types are inputs to this contract, not proof that all required constraints already exist.

## 4. Money, quantity and costing

### Money

- Store all YER monetary values as integer minor units of one rial (no decimal places).
- Use PostgreSQL `bigint` or a carefully bounded integer type, and validate safe range at API boundaries.
- The server computes line totals, discounts, invoice totals, debt balances, cash effects and report totals. Do not trust client-supplied totals.
- Use one shared display formatter for the Arabic label `ر.ي`.
- Reports and exports must identify YER consistently.

### Quantity

- Define a canonical base unit per product and an explicit conversion rule for piece, carton, kilogram and gram.
- Store quantities in a fixed-precision numeric representation (proposed `numeric(18,3)`, subject to real product requirements); do not use floating-point arithmetic for authoritative stock calculations.
- Reject invalid precision and invalid conversion factors.
- Test piece/carton and kg/gram sales, returns, purchases and stock counts end to end.

### Costing

- Preserve purchase line unit cost and historical cost at the time of sale.
- Define weighted-average cost updates on purchase and stock adjustment.
- Record cost impact on each stock movement so historical gross profit does not change when later purchases change the average cost.
- Treat unknown/estimated cost explicitly; never present it as verified profit.

## 5. Atomic server commands

Each command below must run in one database transaction and either commit all related records or none:

- `post_sale`: validate membership/role, product ownership, stock policy, quantities, prices and discount; create sale and lines; post stock movements; post cash receipt; create customer debt for unpaid balance; update projections.
- `post_purchase`: validate supplier/products and values; create purchase and lines; post stock movements; post cash payment and supplier payable; update cost projections.
- `record_party_payment`: validate party and outstanding entries; allocate payment deterministically; post cash movement; update debt projections.
- `record_expense`: create expense and corresponding cash movement where paid from cash.
- `post_sale_return` / `post_purchase_return`: validate original document and remaining returnable quantity; reverse relevant stock/cost/debt/cash effects with linked events.
- `record_damage` / `record_stock_count`: record reason and actor; create stock movement and cost effect.
- `close_business_day`: calculate expected balances from posted movements and record counted values/difference; prevent accidental duplicate close.

Every command must accept an idempotency key. A repeated key with the same request returns the original result; a repeated key with a different payload must be rejected.

## 6. Derived balances and reports

- Product on-hand quantity, stock value, customer balance, supplier balance and cash balance are projections derived from immutable movements/entries.
- If projections are stored for performance, update them in the same transaction as the source events and provide a reconciliation procedure.
- Reports must use posted server records and a documented business timezone/date-key rule.
- Profit reporting must distinguish revenue, discounts, cost of goods sold, expenses and cash flow. Cash received is not the same as profit.
- Day-close reconciliation must be reproducible from the movement ledger.

## 7. Offline and synchronization contract

- Dexie stores cached server records plus a durable outbox of pending commands.
- Each queued command contains a stable operation ID/idempotency key, shop context, command type, validated payload, client-created timestamp and sync status.
- Server acknowledgement stores the canonical server record/result and marks the command complete.
- Retry after timeout must reuse the same idempotency key.
- Conflicts must be visible and recoverable; never silently overwrite server-confirmed financial or stock events.
- Offline stock is provisional. The UI must clearly communicate stale stock and must not promise that an offline sale is centrally confirmed until the server accepts it.
- Define and test which actions are allowed offline before enabling offline posting in production.

## 8. Required automated security and accounting tests

### Tenant isolation
- Shop A cannot select, insert, update or delete Shop B records.
- A user without membership cannot access a shop by guessing its ID.
- Cashier cannot invoke owner-only commands by bypassing the UI.
- Anonymous requests cannot access commercial tables.
- Cross-shop product/customer/supplier references are rejected by server constraints and command validation.

### Accounting and stock
- Cash and credit split equals the server-calculated invoice total.
- Customer/supplier balances reconcile to debt entries minus allocations.
- Cash balance reconciles to opening balance plus/minus cash movements.
- Stock balance reconciles to opening stock plus/minus stock movements.
- Return quantities and refunds cannot exceed the original remaining refundable amount.
- Concurrent sales cannot oversell when the shop disallows negative stock.
- Duplicate command retries do not duplicate invoices, debt, cash or stock movements.
- A failed command leaves no partial writes.
- Historical sale cost and gross profit remain stable after later purchases.

### Operational
- Backup and restore are exercised against a non-production environment.
- Offline queue survives app/browser restart and reconnects without duplicate posting.
- CI runs typecheck, lint, unit tests, migration tests and production build.

## 9. Gaps to resolve before writing SQL migrations

1. YER-only is an approved product decision: all new commercial records, screens, reports, exports and database monetary columns use Yemeni rials only. Legacy SAR records, if any, are quarantined for review/export and are never silently converted or mixed into YER totals.
2. Decide the exact quantity precision and supported units/conversions.
3. Confirm whether multiple cash drawers/accounts per shop are required or one default drawer is sufficient initially.
4. Define opening stock, opening customer debt and opening supplier balances as explicit opening events.
5. Define the exact business timezone and day-close boundary.
6. Map legacy localStorage records and Dexie domain records into the canonical entities; identify fields that have no reliable equivalent.
7. Decide whether device approval/trial subscription remains in scope and how it relates to authenticated accounts.
8. Inspect the live Supabase schema, functions, triggers, grants and RLS in read-only mode before any migration is executed.

## 9A. Approved product decisions

- Currency: YER only (`ر.ي`). No SAR transaction mode, exchange-rate field, currency conversion or multi-currency ledger is part of the target product.
- Money: integer Yemeni rials; no fractional currency values.
- Weight-based stock quantities remain fractional-capable and must not be confused with money precision.
- Existing legacy SAR fields are migration exceptions only. They must be inventoried and archived/exported separately; never reinterpret an SAR amount as YER or convert it using a guessed rate.

## 10. Current implementation boundary

This document is a design contract only. It does not create tables, policies, functions or credentials. No SQL has been run against Supabase. No production data, production access policy or deployment has been changed. The next engineering task is to reconcile this contract against the complete domain types and active UI workflows, then draft migrations for an isolated development database.
