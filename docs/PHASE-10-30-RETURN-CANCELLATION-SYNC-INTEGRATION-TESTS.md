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

The new test file is awaiting GitHub Actions validation against a fresh local Supabase database. The result will be recorded after the complete suite passes.

## Limits

- These tests cover isolated PostgreSQL RPC behavior, not concurrent requests from multiple physical devices.
- Pull/snapshot and new-device hydration remain unimplemented.
- No production Supabase database has been changed; no merge or deployment has occurred.
