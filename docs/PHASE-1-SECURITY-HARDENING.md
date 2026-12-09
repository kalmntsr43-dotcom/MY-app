# Phase 1 — Security hardening

## Scope
This branch contains proposed, reviewable changes only. It does not modify the live Supabase project, production data, the master branch, or the Vercel deployment.

## Confirmed production findings (read-only checks, 2026-12-09)
- Authenticated store members had direct SELECT grants on `products.last_known_cost` and `products.stock_value`; the product RLS policy grants reads to all active store members, including cashiers.
- Product variants also expose `unit_cost` and `stock_value` through column-level SELECT grants.
- The initial store snapshot RPC materializes full product rows and the snapshot reader previously returned those rows unchanged.
- The latest FK audit found 27 FK constraints without a supporting leading-column index. This differs from the earlier provisional count of 21; the 27-item list is the current query result.

## Changes staged on this branch
1. Revoke direct SELECT on product and product-variant cost/valuation columns for the shared authenticated role.
2. Add `read_product_sync_base`, a SECURITY DEFINER RPC that returns full product sync-base data only to an authenticated store owner/manager.
3. Change the optimistic product-conflict resolver to call that manager-only RPC instead of selecting `products.*`.
4. Redact cost/valuation keys from cashier snapshot responses while preserving numeric defaults required by the existing hydration mapper.
5. Add supporting indexes for FK constraints not already covered by a valid, non-partial index.
6. Add pgTAP coverage for column privileges, cashier denial, cashier snapshot redaction, and owner access.

## Important limits
- These changes are not applied to production. They must pass the isolated database integration workflow and application tests first.
- The snapshot redaction currently covers catalog and line/adjustment cost keys. A separate role-by-role review of every financial entity in the snapshot is still required before treating the whole snapshot as least-privilege.
- The FK index migration is additive but may consume storage and briefly affect write performance while indexes build. Review the generated index list and deployment window before applying it to production.
- Production Supabase Auth setting `Leaked Password Protection` remains a dashboard-level configuration item and is not changed by SQL migrations.
- The broader SECURITY DEFINER inventory and authorization review remains open; this patch does not claim all functions are secure.
- No production data was changed, and no deployment or merge was performed.

## Acceptance criteria
- Application unit tests, lint, and production build pass.
- Local Supabase reset applies all migrations from empty state.
- All pgTAP tests pass, including the new cost-role test.
- Verify with cashier and manager sessions that product screens, sales, catalog conflict resolution, and new-device bootstrap still work.
- Re-run the FK coverage query and confirm zero unindexed FKs.
- Only after approval, apply reviewed migrations to production in a controlled window and verify privileges and behavior again.
