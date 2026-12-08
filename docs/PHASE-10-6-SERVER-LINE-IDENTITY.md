# Phase 10.6 — server invoice-line identity

Date: 2026-12-08

## Implemented in Git

Added append-only migration:

`supabase/migrations/202612080004_sale_purchase_line_identity.sql`

It replaces the `post_sale` and `post_purchase` function bodies without editing earlier migration files.

### Contract changes

- Both RPC line JSON objects now require a client-generated `line_id` UUID.
- The RPC rejects missing or repeated line IDs.
- The RPC allows multiple lines for the same product.
- The supplied line ID is persisted as the primary key of `sale_lines.id` or `purchase_lines.id`.
- Stock movement idempotency keys are now derived per invoice line, rather than per product, so two lines for the same product do not collide on the unique store/idempotency index.

### Sale stock protection

- Referenced product rows are locked in stable product-ID order.
- Before creating the sale or changing stock, the RPC aggregates requested base quantity by product and checks the total against the locked product quantity.
- Existing per-line unit conversion validation and transactional stock updates remain in place.
- The aggregate check prevents a repeated-product invoice from passing a per-line stock check while collectively overselling inventory.

### Compatibility boundary

The local outbox payload currently serializes TypeScript properties such as `lineId` and `productId`; the future RPC adapter must explicitly map these to `line_id` and `product_id`. The migration does not add an upload worker or change local operations.

Return RPCs still require exact original server invoice-line IDs. A return must carry the selected source `lineId`; product-only legacy returns must not be guessed where multiple invoice lines exist.

## Validation status

- Static construction checks confirmed both RPC JSON input definitions include `line_id`, both line inserts persist the supplied ID, duplicate product rejection was removed, duplicate line IDs are rejected, aggregate sale stock validation is present, and stock movement idempotency is line-specific.
- No PostgreSQL server or isolated Supabase test project was used in this step. SQL syntax, permissions, and behavior still require PostgreSQL integration tests before this migration can be applied.
- CI status must be checked on the current branch HEAD separately; GitHub Actions has not yet reported a run for this new commit at the time this document was authored.

## Safety boundary

This migration exists in Git only. It has not been applied to Supabase. No live database, production deployment, or PR merge was performed.

## Follow-up test correction

The first CI run after introducing the repeated-product regression test ran 227 tests: 226 passed and the new test failed during its purchase fixture because it attempted to create a 500-unit purchase with zero cash and zero credit paid. The failure was in test setup, before the sale assertions. The fixture was corrected to open a cash balance and pay the purchase in full. A new CI run for the corrected HEAD has not appeared yet, so the corrected test is not yet verified by CI.
