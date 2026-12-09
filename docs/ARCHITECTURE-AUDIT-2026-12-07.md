# Architecture audit — verified repository findings

- Date: 2026-12-07
- Branch: development/phase-1-data-integrity
- Status: repository-only audit; no live Supabase project access was available.

## Executive result

The application is not yet a verified multi-tenant SaaS accounting system. The active shop interface still stores its principal shop state in browser localStorage. The separate Dexie/domain transaction layer is local-only and is not wired into the active UI. Supabase is used by the entry/access gate, but this repository does not contain a `supabase/` migrations directory or schema/policy definitions from which the live database can be audited.

## Confirmed findings

1. `src/App.tsx` calls `getAppAccess()` before rendering the shop interface. An access-check network failure blocks the UI and offers retry.
2. `src/accessGuard.ts` creates a device identifier in browser localStorage and queries `app_access` using that identifier. Trial elapsed time is calculated in the browser. This is a device-registration gate, not a substitute for authenticated user identity, shop membership, or tenant authorization.
3. `src/supabaseClient.ts` reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`. Any VITE-prefixed value shipped to the browser is public to users. The configured key must therefore be a publishable/anon key protected by strict database policies; a service-role or privileged secret must never be supplied here.
4. `src/data/db.ts` defines a Dexie database with stores for products, customers, sales, purchases, debts, cash, expenses, returns, stock movements and day closes.
5. `src/domain/operations.ts` executes domain operations using Dexie transactions. This gives browser-local atomicity only; it does not provide server-side concurrency control, central multi-device consistency, or tenant security.
6. `src/data/repositories.ts` defines a repository interface and `src/data/dexieRepository.ts` implements it using Dexie. No Supabase-backed implementation was found in the inspected paths.
7. The root repository listing contains no `supabase/` directory. Attempts to read `supabase/config.toml` and a migration file returned not found. This does not prove that the hosted project has no tables; it means the schema and policies are not version-controlled here and cannot be verified from this repository snapshot.

## Required decisions before implementation

- Obtain a read-only view/export of the hosted database schema, constraints, indexes, triggers, functions and RLS policies, without sharing credentials or secret keys.
- Bring the approved schema and policy migrations under version control.
- Define authenticated users and explicit store memberships. Never treat a browser-generated device ID or client-supplied store ID as proof of authorization.
- Define a server-authoritative transaction API for sales, purchases, receipts, returns, payments, expenses, stock adjustments and day close.
- Enforce tenant isolation in database policies and trusted server operations; add automated cross-tenant denial tests.
- Add idempotency and concurrency protection for duplicate taps, retry storms and two cashiers selling the same stock concurrently.
- Keep Dexie as cache/outbox only after defining offline action rules and conflict resolution.

## Implementation order

1. Audit and version the actual Supabase schema and RLS.
2. Design normalized tenant-aware tables and server transaction functions.
3. Test the database in an isolated development project.
4. Add a Supabase-backed repository behind a typed interface.
5. Integrate the active UI one workflow at a time, beginning with POS sales.
6. Add Dexie cache/outbox and reconnect reconciliation.
7. Run end-to-end accounting, tenant-isolation, concurrency, backup/restore and offline acceptance tests.

## Explicit non-claims

- No live Supabase schema or RLS policy has been inspected.
- No production database has been changed, reset or migrated.
- No production deployment has been made.
- CI success proves the checked-in tests and build pass; it does not prove hosted database security, real-device backup/restore, or full business correctness.

---

## Superseding implementation status — 2026-12-09

The findings above are a historical snapshot of the earlier `development/phase-1-data-integrity` branch. They must not be read as a description of the current development branch.

The current development branch now contains a versioned Supabase schema and a substantially expanded offline-first data path:

- Dexie stores the local operational records and the transactional outbox.
- The sync worker uploads supported operation events through server-side RPCs with idempotency keys and local/remote identity mappings.
- Existing devices pull incremental store changes; a new device can hydrate an initial snapshot.
- Purchase lines can store expiry dates. Sale lines and sale-return lines preserve purchase-lot allocations, with FEFO allocation for sales.
- Database migrations define atomic operations for sales, purchases, payments, expenses, cash adjustments, returns, cancellations, inventory damage, stock counts, opening balances and catalog synchronization.
- Database-side checks enforce store membership, operation-specific roles, tenant boundaries, ledger-managed field protections and catalog identity immutability.
- Backup import validates lot references, return allocations, cross-record quantity totals and calendar-valid expiry dates.
- Supporting indexes for frequently used foreign-key paths have been added.

## Current limitations — do not treat as completed

- The current branch's migrations have not been applied to the production Supabase project as part of this remediation work.
- The live hosted schema has not been certified as identical to the branch.
- Full two-device field acceptance, concurrent transaction acceptance and backup restoration on a separate physical device remain outstanding.
- Damage and stock-count adjustments do not yet preserve exact purchase-lot depletion. Lot-level FEFO tracking is currently applied to sales and customer returns.
- Duplicate products in a single sale or purchase payload are supported by the current development-branch RPC definitions in migration `202612090014_expiry_lot_sync.sql`: validation rejects duplicate line IDs rather than duplicate product IDs, each original line is persisted with its own ID, unit, price/cost, expiry and lot metadata, and stock movements use a per-line idempotency key. The earlier duplicate-product rejection in migrations `202612070003` and `202612070004` is superseded by these later `CREATE OR REPLACE FUNCTION` definitions. This is a source-level resolution; it has not been applied to or verified against the hosted database.
- Employee role enforcement has been reviewed at the database-operation boundary, but UI-level employee workflow and invitation lifecycle still require separate acceptance.
- SMS delivery depends on the hosted Supabase phone-auth provider and delivery configuration; source code alone does not establish that OTP delivery works in the user's target countries.

## Current branch and release boundary

- Development branch: `development/audit-remediation-2026-12-09`.
- Production branch: `master`.
- No merge to `master`, production migration, or Vercel deployment is implied by this document.
- Do not use the historical statement that the repository has no Supabase migrations; it is no longer true for the current development branch.

This addendum supersedes only the historical status statements above. The original audit is retained to preserve the reasoning and sequence of the earlier review.


### Inventory-adjustment lot safety — 2026-12-09

Damage and stock-count records still do not identify the exact purchase line(s) whose lots were consumed or adjusted. Until that provenance is implemented end-to-end, purchase cancellation now fails closed when a matching product/variant has a damage or stock-count record dated on or after the purchase date:
- Local guard in `src/domain/operations.ts` prevents offline cancellation from creating an event that the server would reject.
- Database trigger in `202612090018_protect_purchase_lots_after_inventory_adjustments.sql` enforces the same restriction at the database boundary.
- This is a conservative safety guard, not full lot allocation for damage/count. It can block a legitimate cancellation when an adjustment concerns stock from another purchase of the same product/variant. Exact per-adjustment lot allocation remains required to remove that limitation.
- The migration is Git-only and has not been applied to the hosted database.


### Purchase-cancellation transaction boundary — 2026-12-09

The local purchase-cancellation transaction now explicitly includes the `damages` and `stockCounts` tables that its lot-safety guard reads. This keeps those reads inside the Dexie transaction boundary instead of relying on tables that were not declared in the transaction scope. The database guard migration also adds composite indexes for its store/product/variant/date existence checks. Neither change has been exercised against a hosted database; the migration remains unapplied.


### Inventory adjustment variant ownership constraint — 2026-12-09

Added migration `202612090019_inventory_adjustment_variant_product_integrity.sql`. It creates a unique key on `product_variants(store_id, product_id, id)` and adds `NOT VALID` composite foreign keys from `damages` and `stock_counts` to that exact tuple. New/updated adjustment rows therefore cannot point at a variant belonging to a different product or store, while pre-existing rows are not scanned or rejected during migration application. Existing rows still require a separate audit before validating these constraints. Migration is committed to the development branch only and has not been applied to any database.


### Local purchase-lot consumption for inventory adjustments — 2026-12-09

- `DamageRecord` and `StockCount` now optionally store `lotAllocations` referencing the exact purchase and purchase-line IDs. Negative stock-count differences allocate only the removed quantity; positive counts do not manufacture purchase lots.
- Damage and negative-count recording use FEFO over confirmed purchase lots, subtracting confirmed sales, customer returns, supplier returns, and earlier tracked adjustments. Opening stock and quantities whose provenance cannot be established remain unallocated.
- The allocator deliberately refuses to guess provenance when matching legacy sales, returns, damages, or negative counts lack lot references. Such adjustments can still be recorded, but their purchase-lot allocation remains empty.
- Purchase cancellation now blocks when a tracked adjustment consumed that invoice's exact line; unallocated legacy adjustments retain the conservative block. This replaces the previous broad local same-product/date block.
- Backup schema is now version 5 and validates adjustment lot references, store/product/variant ownership, positive integer quantities, duplicate lots, and quantity bounds. Stock-count records now retain their signed `costImpact`, which the sync worker already expects.
- **Cloud limitation:** the existing damage/count sync RPC signatures still do not accept or persist these new allocation arrays. The current cloud-side purchase-cancellation trigger also remains conservative. Therefore this commit set establishes local ledger and backup behavior, but does not claim end-to-end cloud lot-allocation sync or precise cloud cancellation. Do not apply or publish this feature as a completed cloud workflow until the matching RPC/migration/hydration changes are added and exercised against an isolated database.


### Cloud sync and restoration for inventory-adjustment lot allocations — 2026-12-09

- Migration `202612090020_inventory_adjustment_lot_sync.sql` adds JSONB lot-allocation columns to cloud `damages` and `stock_counts`, with array constraints.
- Four backward-compatible RPC overloads accept lot allocations for normal and variant damage/count events. They call the established posting RPCs, then persist the allocation in the same database transaction. The worker maps local purchase and purchase-line IDs to their cloud IDs before calling these overloads.
- The database helper validates each referenced purchase line against store, product, variant and confirmed purchase ownership; rejects duplicate/invalid allocations; locks the referenced purchase line; and checks the requested quantity against the remaining lot balance after confirmed sales, customer returns, supplier returns, earlier damage and negative counts.
- The purchase-cancellation trigger now checks exact consumed purchase-line references. Legacy adjustment rows with no allocation remain conservatively blocking when their product/variant/date overlaps the purchase. Positive stock counts do not consume lots.
- Incremental change-feed hydration maps the allocation purchase and purchase-line references back to local IDs. Initial snapshot hydration uses the remote UUIDs as local IDs and creates identity mappings for those rows.
- The migration was subsequently applied to the hosted Supabase project on 2026-12-09 as `20261209122133_expiry_lot_sync`; see the deployment record below. The authenticated application flow still needs an end-to-end replay test.


- Snapshot hydration now checks damage/count lot allocations against the restored purchase and purchase-line identities, product, variant, store, and movement quantity. Incremental hydration resolves the same references through the local mapping table.
- Cloud RPC retries are idempotent for lot metadata: an already-mapped adjustment excludes its own prior allocation from remaining-lot calculations and rejects a replay if the allocation payload differs. GIN indexes support purchase-line containment lookups across sale, sale-return, damage and stock-count allocation JSON.


- Expiry-balance calculations on the inventory screen and home dashboard now subtract lot quantities consumed by damage and negative stock counts, in addition to sales and supplier returns. The inventory movement list also shows the purchase/expiry source of tracked damage and count consumption.


- Sales FEFO allocation now subtracts tracked damage and negative-count consumption, and excludes purchase lots whose history is ambiguous because of legacy unallocated movements. Supplier returns are also blocked locally and by a cloud trigger when the exact lot was consumed by damage or negative stock count; legacy ambiguous adjustments remain conservatively blocking.


- Follow-up implementation: initial cloud snapshot hydration now parses the JSONB lot-allocation arrays for damage and stock-count rows into the local domain type. Incremental change-feed application now rejects missing purchase/purchase-line mappings, invalid or repeated lot references, non-positive quantities, totals beyond the damage/count movement, and allocations attached to positive counts. The snapshot path uses remote UUID identity mappings for purchase headers and purchase lines on a newly restored device.


### Offline POS recovery and cross-device boundary — 2026-12-09

- Restoring a suspended POS cart no longer deletes its durable local record immediately. The record remains in IndexedDB until the sale is successfully committed; a failed sale, browser close, or interrupted checkout therefore does not silently discard the suspended cart.
- If a referenced product or variant is missing locally, restoration now stops with an explicit error and keeps the original suspended cart intact instead of silently restoring a partial basket.
- Re-suspending a restored basket writes the replacement and removes the prior suspended record in one Dexie transaction. A successful checkout removes the restored cart only after `createSale` has returned successfully.
- The empty-cart checkout guard now releases its synchronous in-flight lock, allowing the cashier to retry normally.
- **Cross-device boundary remains:** suspended-cart and day-close records are present in remote snapshots/change-feed hydration, but this branch does not yet provide authenticated cloud write RPCs/outbox events for creating, updating, or deleting those records. They must not be described as cross-device synchronized until those write paths and database policies are implemented and exercised in an isolated database. Local offline persistence remains available on the originating device.


## Follow-up: cloud persistence for day closes and suspended POS carts (2026-12-09)

- Day closes are now queued in the same Dexie transaction that stores the local close. The outbox worker sends them through `apply_day_close_sync_event`, which requires an authenticated store member, validates the cash arithmetic, and treats retries idempotently. A different close for an already-closed date is rejected rather than overwritten.
- Suspended-cart create/update and delete operations now enter the durable outbox in the same local transaction as the cart change. The worker waits for product, variant, and customer mappings, then writes/deletes only rows scoped to the authenticated member's store in `suspended_carts` (existing RLS applies).
- Change-feed application and first-device snapshot hydration now translate suspended-cart product, variant, and customer references back to the device's local IDs. This is necessary for restored carts containing variants or customers.
- These changes are committed on `development/audit-remediation-2026-12-09`. The day-close SQL migration was applied to the hosted Supabase project; see the deployment record below. No business records were changed by the migration.
- No build or automated test run is claimed for this follow-up. Validate the migration and sync behavior in an isolated Supabase project before production rollout.


- Production database deployment: Supabase migration `20261209084547_day_close_sync` was applied successfully on 2026-12-09. Post-deployment verification confirmed the RPC exists, authenticated execution is granted, tenant-scoped INSERT RLS policy exists, and the function is SECURITY INVOKER. The existing sync-change triggers are present on both `day_closes` and `suspended_carts`.
- Supabase security/performance advisors still report pre-existing warnings (including anonymous-policy lint findings, leaked-password protection disabled, RLS init-plan performance findings, and authenticated access to other SECURITY DEFINER RPCs). These were not modified as part of this migration.


### Production database follow-up — 2026-12-09

- Applied Supabase migrations in order: `20261209122133_expiry_lot_sync`, `20261209122152_foreign_key_supporting_indexes`, `20261209122157_guard_ledger_managed_catalog_fields`, `20261209122200_prevent_catalog_tenant_reassignment`, `20261209122202_protect_purchase_lots_after_inventory_adjustments`, `20261209122204_inventory_adjustment_variant_product_integrity`, and `20261209122206_inventory_adjustment_lot_sync`.
- These add expiry/lot metadata, protect stock and balance fields from direct authenticated writes, prevent catalog tenant reassignment, guard purchase reversals after inventory consumption, add supporting indexes, and validate lot allocations for damage and negative stock-count sync.
- The index migration was corrected before application to remove an index on a nonexistent `suspended_carts.debt_id` column. The lot validation PL/pgSQL record assignment was corrected before application.
- Applied `20261209122328_revoke_trigger_function_public_execute` to revoke direct API execution from trigger-only SECURITY DEFINER functions. Their database triggers remain attached.
- Post-migration SQL inspection confirmed the new columns, RPC overloads, indexes, and relevant triggers exist. No shop, sale, purchase, customer, supplier, or other business rows were modified or deleted.
- The Supabase advisor still reports existing warnings in other areas (anonymous-access policies, leaked-password protection disabled, RLS init-plan performance, and other authenticated SECURITY DEFINER RPCs). The trigger-only function exposure introduced by the lot triggers was specifically closed.
- No Vercel deployment, authenticated end-to-end sync test, build, or automated test run is claimed. The cloud schema is now prepared for these paths, but client/server sync must still be exercised through the app before calling the feature fully verified.


- Sync bootstrap guard follow-up: the legacy-device safety check now counts `productVariants` as well as parent products and all other store-scoped business tables. A device with variant-only local data is blocked before any remote call or snapshot hydration, preventing that data from being silently overwritten. Added a focused regression test.


- Performance/security follow-up: the nine RLS policies flagged for per-row auth evaluation were recreated with scalar subqueries around `auth.uid()`, preserving their roles and predicates. A fresh Supabase performance issue scan returned no remaining performance warnings for this check.
- The remaining security advisor warnings are separate items: 31 anonymous-sign-in/RLS policy findings, leaked-password protection disabled in Auth settings, and 55 authenticated-executable SECURITY DEFINER functions. The app's authenticated RPCs were not mass-revoked because the sync and business workflows depend on them; they require individual authorization review. Four trigger-only SECURITY DEFINER routines added for lot controls have had direct API execution revoked and were verified inaccessible to both `anon` and `authenticated`.
