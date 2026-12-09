# Phase 10.32 — Database role-boundary review

Date: 2026-12-09  
Scope: role enforcement for the authenticated store-operation RPCs and their local-sync wrappers. This is a source review of the development branch; it is not a live-database verification.

## Confirmed role matrix

| Operation | Allowed roles enforced in the database | Enforcement point |
|---|---|---|
| Sale creation | owner, manager, cashier | `post_sale` |
| Purchase creation | owner, manager | `post_purchase` |
| Customer payment | owner, manager, cashier | `post_payment` |
| Supplier payment | owner, manager | `post_payment` party-specific check |
| Expense | owner, manager | `post_expense` |
| Cash deposit/withdrawal adjustment | owner, manager | `post_cash_adjustment` / `post_cash_adjustment_with_policy` |
| Sale return (cash or credit) | owner, manager | `post_sale_return` / `post_sale_credit_return` |
| Purchase return | owner, manager | `post_purchase_return` |
| Sale cancellation | owner, manager | `cancel_sale` |
| Purchase cancellation | owner, manager | `cancel_purchase` |
| Inventory damage | owner, manager | `post_inventory_damage` |
| Stock count | owner, manager | `post_stock_count` |
| Opening debt | owner, manager | `apply_opening_debt_sync_event` |
| Cash opening | owner, manager | `apply_cash_opening_sync_event` |
| Catalog sync (products/customers/suppliers) | owner, manager | `apply_catalog_sync_event` |

## Wrapper-to-operation delegation

The reviewed sync wrappers call the protected operation before writing local-to-remote identity mappings. A role rejection from the underlying operation aborts the same PostgreSQL transaction, including wrapper mapping writes:

- `apply_sale_sync_event` → `post_sale`
- `apply_purchase_sync_event` → `post_purchase`
- `apply_payment_sync_event` → `post_payment`
- `apply_expense_sync_event` → `post_expense`
- `apply_cash_withdrawal_sync_event` → `post_cash_adjustment_with_policy`
- `apply_sale_return_sync_event` → `post_sale_return` or `post_sale_credit_return`
- `apply_purchase_return_sync_event` → `post_purchase_return`
- `apply_sale_cancel_sync_event` → `cancel_sale`
- `apply_purchase_cancel_sync_event` → `cancel_purchase`
- Inventory damage and stock-count wrappers → their corresponding protected inventory RPCs.

The opening-debt, cash-opening, and catalog wrappers perform an explicit owner/manager check themselves.

## Important boundaries

- Store membership and account-access checks remain separate from role checks. A valid role does not bypass the account-access gate in `is_store_member` / `current_store_role`.
- Cashier access to sales and customer collections is intentionally retained; do not replace the role matrix with a blanket manager-only rule.
- This review does not certify employee UI visibility, invitation lifecycle, or every future RPC added after this review.
- The review does not prove that the migrations currently applied to the hosted Supabase project match this branch.
- No migration was applied to Supabase, no production data was changed, and no deployment or merge was performed.
- No build or test suite was run as part of this source review.

## Next implementation target

The next role-security increment should be an integration test that attempts each operation as owner, manager, cashier, and a non-member against an isolated PostgreSQL/Supabase test database. It should verify both allowed and denied outcomes and confirm that denied operations leave no ledger rows or identity mappings behind.
