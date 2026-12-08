# Phase 10.29 — Catalog and opening sync integration tests

Date: 2026-12-08

## Coverage added

The isolated database suite now includes `supabase/tests/100_catalog_opening_sync.test.sql`.

It exercises the RPCs used by the catalog, opening-debt, and opening-cash events:

- Product creation with an opening stock movement and stable product/movement identities.
- Product update and archive behavior without physically deleting the product or replacing stock.
- Customer and supplier creation with client-generated identities.
- Rejection of a conflicting catalog identity mapping without creating a duplicate product.
- Opening customer debt creation after the customer mapping exists.
- Opening debt replay without doubling the customer balance.
- Opening cash account creation and stable local-to-remote mapping.
- Cash opening replay without creating a second account.
- Conflicting cash-account mapping rejection with transaction rollback.

## Validation status

Verified by GitHub Actions on commit `7d110f2285f37b8db25c908f2a2779cfdc973517`:

- All migrations applied from an empty local Supabase database.
- Application tests and production bundle build passed.
- Ten database test files passed with 248 assertions total.
- Local Supabase stopped successfully.

## Limits

- Local isolated PostgreSQL tests do not prove production deployment readiness.
- Concurrent multi-device writes and full outbox delivery are not covered by this test.
- Pull/snapshot and new-device hydration remain unimplemented.
- No live Supabase database has been changed; no merge or deployment has occurred.
