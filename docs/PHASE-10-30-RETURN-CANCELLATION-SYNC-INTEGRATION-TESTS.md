# Phase 10.30 — Return and cancellation sync integration tests

Date: 2026-12-08

## Coverage added

The isolated database suite now includes `supabase/tests/110_return_cancellation_sync.test.sql`.

It exercises all four server wrappers used by return and cancellation outbox events:

- Credit sale return resolves both the original sale and customer debt mappings.
- Purchase return in mixed mode applies supplier debt before issuing any cash refund.
- Return totals are read from the server records and replay returns the original identity.
- Sale cancellation resolves the local invoice identity and delegates to the idempotent cancellation RPC.
- Purchase cancellation resolves the local invoice identity and delegates to the idempotent cancellation RPC.
- Replaying either cancellation returns the same remote invoice identity.
- Final stock and cash balances are checked after returns and cancellations.

## Validation status

Verified by GitHub Actions on commit `90cbd22c4161344497409e2e5b672e97eca3db91`:

- All migrations applied from an empty local Supabase database.
- Application tests and production bundle build passed.
- Eleven database test files passed with 268 assertions total.
- Local Supabase stopped successfully.

The first test attempt exposed a test-fixture mistake: the assertions assumed local invoice/debt IDs were the server IDs. The corrected test now resolves remote IDs through `sync_entity_mappings`, preserving the intended local/remote identity boundary.

## Limits

- These tests cover isolated PostgreSQL RPC behavior, not concurrent requests from multiple physical devices.
- Pull/snapshot and new-device hydration remain unimplemented.
- No production Supabase database has been changed; no merge or deployment has occurred.
