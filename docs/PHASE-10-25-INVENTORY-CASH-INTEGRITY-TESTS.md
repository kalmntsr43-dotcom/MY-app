# Phase 10.25 — Inventory adjustment and cash opening integration tests

Date: 2026-12-08

## Purpose

Add local Supabase behavior tests for the opening cash account, inventory damage, and stock-count reconciliation RPCs.

## Verified behavior

### Opening cash

- An owner can open a cash account with a nonnegative opening balance.
- The opening amount is stored as both the current balance and the distinct opening balance.
- Exactly one opening cash movement is recorded.
- Replaying the same opening key returns the existing account.
- Reusing the key with a changed amount is rejected.
- Opening a new balance after cash activity is rejected; it cannot overwrite an active account.

### Inventory damage

- Damage reduces product quantity and stock value using the known average cost.
- The damage record stores the calculated cost.
- A replay returns the original damage record without duplicate rows.
- Damage beyond available stock is rejected when the store's negative-stock prevention setting is enabled.

### Stock count

- A count below system quantity removes cost proportionally.
- The recorded count preserves system quantity, actual quantity, and the difference.
- A replay returns the original count record.
- A count can reconcile stock to zero and clears residual stock value.
- A count can add newly discovered stock from zero using last-known unit cost.
- Negative actual quantity is rejected.
- Stock movements and audit events are recorded for adjustments.
- Inventory adjustments do not change the cash balance.

## CI result

On commit `0a3e2a1a0dc7403abf42e00b3df99e4418b39a55`:

- All migrations applied from an empty local Supabase database.
- Application tests passed.
- Production bundle build passed.
- Five database test files passed with 123 assertions total.
- Local Supabase stopped successfully.

## Coverage limits

- These tests exercise the base inventory RPCs, not the complete `apply_inventory_damage_sync_event` and `apply_stock_count_sync_event` wrappers with remote identity mappings and expected-cost guards.
- Concurrent damage/count requests, rollback after mapping conflicts, and multi-device outbox replay remain untested.
- No production Supabase project has been modified.
