# Phase 10.26 — Inventory sync wrapper integration tests

Date: 2026-12-08

## Purpose

Exercise the inventory-damage and stock-count sync wrappers with deliberately different local and remote product IDs. Verify mapping integrity, replay behavior, and transaction rollback when local expectations do not match the remote ledger.

## Implementation correction

Migration `202612080019_stock_count_sync_replay_guard.sql` removes the pre-RPC comparison between the current product quantity and the expected pre-count quantity.

The previous order rejected a replay because the first successful stock count had already changed the product quantity. The revised wrapper calls the idempotent base RPC first, reads the persisted count result, and then validates the stored system quantity, actual quantity, difference, and cost impact. For a new request, any mismatch raises inside the same transaction and rolls back the base stock-count writes. For a replay, the base RPC returns the existing count without applying it again.

## Verified behavior

- Local product ID resolves through `sync_entity_mappings` to a different remote product ID.
- Damage wrapper validates expected cost and creates damage and stock-movement mappings.
- Replaying damage returns the same remote damage identity without duplicating damage.
- A cost mismatch rolls back the base damage and stock update.
- A conflicting local-to-remote damage mapping is rejected and rolls back the base operation.
- Stock-count wrapper validates the expected system quantity, actual quantity, difference, and cost impact.
- Stock-count wrapper creates count and stock-movement mappings.
- Replaying a successful stock count returns the original remote count identity even though the current product quantity has changed.
- Stale expected system quantity and incorrect cost impact are rejected, with no residual stock count, movement, or quantity mutation.

## CI result

On commit `cf698793525c38977d18e8b7f4fd2fb8887ad58f`:

- All migrations applied from an empty local Supabase database.
- Application tests passed.
- Production bundle build passed.
- Six database test files passed with 150 assertions total.
- Local Supabase stopped successfully.

## Remaining limits

- These tests cover damage and stock-count wrappers. Other sync wrappers still need equivalent end-to-end local Supabase coverage.
- Concurrency races between two devices, interrupted outbox delivery, and complete snapshot hydration are not covered here.
- No production Supabase project has been modified.
