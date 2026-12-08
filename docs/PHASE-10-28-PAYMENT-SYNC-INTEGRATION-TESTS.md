# Phase 10.28 — Payment sync wrapper integration tests

Date: 2026-12-08

## Coverage added

The isolated Supabase test suite now exercises `apply_payment_sync_event` against a real local PostgreSQL database.

- A credit sale creates a debt and a local-to-remote debt mapping.
- A partial customer payment resolves the remote debt ID and posts one payment.
- Client-generated payment allocation IDs are preserved in `payment_allocations`.
- Payment and allocation identity mappings are created together.
- The debt remainder, customer balance, and cash balance are checked after settlement.
- Replaying the same payment event returns the original remote payment and does not duplicate it.
- Reusing an event key with a changed amount is rejected.
- A conflicting payment identity mapping rolls back the payment, debt mutation, and cash movement.
- A conflicting allocation identity mapping also rolls back the complete payment operation.

## CI

The test is included as `supabase/tests/90_payment_sync_wrapper.test.sql` and runs through `supabase test db` after all migrations are applied to a fresh local Supabase database.

Verified by GitHub Actions on commit `82fdcf30ac592c92d8b913d161105b384e46856a`:

- All migrations applied from an empty local Supabase database.
- Application tests and production bundle build passed.
- Nine database test files passed with 223 assertions total.
- Local Supabase stopped successfully.

## Limits

- This validates the payment RPC and wrapper against isolated local PostgreSQL, not a production Supabase project.
- It does not validate simultaneous concurrent requests or two-device outbox delivery.
- Pull/snapshot and new-device hydration remain unimplemented.
- No production database has been changed; no merge or deployment has occurred.
