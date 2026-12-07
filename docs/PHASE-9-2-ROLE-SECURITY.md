# Phase 9.2 — role security hardening

Status: prepared on the development branch; not yet applied to Supabase.

## What this migration changes

- Removes the broad `FOR ALL` tenant-member policies created in phase 9.1.
- Keeps tenant isolation by requiring an active membership for tenant-scoped reads.
- Limits product, customer, and supplier inserts/updates to store owners and managers.
- Gives cashiers read-only access to catalog and commercial records.
- Allows active members to manage only their suspended carts.
- Restricts audit-log and idempotency-request reads to owners/managers.
- Revokes direct client writes to sales, purchases, payments, debts, cash, stock, returns, expenses, day closes, and audit ledgers.
- Does not change or delete legacy `app_access` or `movements` rows.
- Does not expose a service-role key or grant anonymous access.

## Important operational effect

After this migration, the app must NOT attempt direct browser inserts/updates for sales, purchases, payments, inventory movements, debts, cash movements, expenses, or returns. Those workflows will remain blocked until the trusted, atomic RPC functions are implemented and the application is switched to call them. This is intentional protection, not a completed application integration.

The current app still uses Dexie for commercial data. This migration does not connect Dexie to Supabase and does not migrate local browser data.

## Apply gate

1. Confirm this is the intended development Supabase project and take a backup.
2. Apply `supabase/migrations/202612070002_phase9_role_security.sql` only after confirming phase 9.1 is present.
3. Run the verification SQL in `docs/PHASE-9-2-VERIFICATION.sql`.
4. Do not apply to production until role tests and RPC workflows pass.

## Not included yet

- Atomic sale/purchase/payment/return RPC functions.
- Authenticated account onboarding and store creation UX.
- Supabase repository implementation and Dexie synchronization/outbox.
- Automated multi-user tests against a real Supabase test project.
