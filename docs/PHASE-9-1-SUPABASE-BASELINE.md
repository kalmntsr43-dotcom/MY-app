# Phase 9.1 — Supabase baseline and active-code audit

Date: 2026-12-07
Branch: development/yer-only-greenfield
Base commit reviewed: 7ac7c0708558ed74ce7e8efe4e712a14e807dfe3

## Scope and evidence

This note records the read-only Supabase SQL results supplied by the project owner in this conversation and the active repository files reviewed at the base commit. No Supabase object or row was changed by this audit.

## Hosted public-schema findings supplied by the owner

The inspected public tables are:
- `public.app_access`
- `public.movements`

### app_access
Columns: `id text primary key`, `device_label text not null default 'جهاز جديد'`, `status text not null default 'pending'`, `trial_days integer not null default 30`, `started_at timestamptz not null default now()`, `created_at timestamptz not null default now()`.

Owner clarified that the six existing rows are their own devices. They are not shop/customer transaction records. Deletion was discussed, but this audit does not assume the DELETE was executed or verified.

### movements
Columns: `id bigint primary key`, `type text`, `title text`, `category text`, `amount numeric default 0`, `time text`, `period text default 'today'`, `created_at timestamptz default now()`. Owner reported zero rows.

### Constraints, indexes, triggers and functions
- Both tables have primary keys.
- No foreign keys were returned for either table.
- Only the primary-key indexes were returned.
- No triggers were returned for these tables.
- The public-functions query returned `Success. No rows`.

### RLS policies
RLS is enabled on both tables; FORCE RLS is false.
- `app_access.access_all`: ALL, roles anon/authenticated, USING true, WITH CHECK true.
- `app_access.allow_anon_insert_app_access`: INSERT, roles anon/authenticated, WITH CHECK true.
- `app_access.allow_anon_select_app_access`: SELECT, roles anon/authenticated, USING true.
- `app_access.allow_anon_update_app_access`: UPDATE, roles anon/authenticated, USING true, WITH CHECK true.
- `movements.movements_all`: ALL, roles anon/authenticated, USING true, WITH CHECK true.

These policies are permissive and provide no row-level ownership predicate. Important qualification: policy definitions alone do not prove that a role can access a table; effective exposure also depends on SQL grants, role membership, and applicable platform behavior. Table/sequence grants still need to be inspected before declaring the exact reachable attack surface.

## Active repository code reviewed

### `src/accessGuard.ts`
- Generates a browser-local device ID under `daftar_device_id_v1`.
- Reads `app_access` by matching `id` to that client-generated ID.
- Selects `status,trial_days,started_at`.
- Inserts a new `pending` row from the browser when no row exists.
- Treats access as allowed when status is `approved` and remaining trial days are greater than zero.
- Device ID is a lookup key, not authenticated identity or proof of ownership.

### `src/App.tsx`
- Runs `getAppAccess()` before rendering the shop workspace.
- The access gate therefore controls entry to the current UI.

### `src/supabaseClient.ts`
- Reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`.
- VITE-prefixed browser environment values are public; only a publishable/anon key may be used here. Never place a service-role key in the client.

### Commercial data path
- `src/data/repositories.ts` defines a repository interface.
- `src/data/dexieRepository.ts` implements it with Dexie.
- `src/data/db.ts` defines the local IndexedDB tables.
- No Supabase-backed commercial repository was found in the reviewed active paths. Supabase is currently used for the device access gate, not as the live source of truth for sales, inventory, debts, cash or reports.

## Engineering conclusions

1. The current `app_access` design is a device approval gate, not a secure identity, subscription, or tenant-membership system.
2. The current broad RLS policies are unsafe design and must not be copied into the target schema. Confirm effective SQL grants before making a final exposure statement.
3. `movements` has no store ownership column or relationships and is not a suitable multi-tenant commercial ledger as currently defined.
4. The live public schema evidenced by this audit is not yet the normalized commercial schema described by the app's domain model.
5. The active application still relies on local persistence for shop operations. A secure Supabase migration must be paired with an explicit data/repository integration plan; adding tables alone will not connect the app.

## Next read-only gate

Inspect effective grants for the two tables and any associated sequences before planning policy changes:

```sql
SELECT
  grantee,
  table_schema,
  table_name,
  privilege_type,
  is_grantable
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('app_access', 'movements')
ORDER BY table_name, grantee, privilege_type;
```

Also inspect sequence grants/default privileges if sequences are found. Do not share secrets or device IDs.

## Safety and execution gates

- Do not execute DDL, DELETE, UPDATE, TRUNCATE, or policy changes against the hosted project during this audit.
- Do not remove the six owner-device rows unless the owner explicitly confirms the intended deletion and its result is verified.
- Design and test migrations in an isolated development Supabase project first.
- Keep the client on a publishable/anon key; privileged operations belong in trusted server/database functions.
- Tenant authorization must be based on authenticated users and store memberships, not client-generated device IDs or client-supplied store IDs.
- Keep production deployment and main-branch merge out of scope without explicit approval.
