# Phase 9.2 — Effective table grants review

Date: 2026-12-07
Branch: development/yer-only-greenfield
Base audit commit: c78d33943c4eea6bdff4da1bb60d7ade001d3970

## Owner-supplied SQL result

For both `public.app_access` and `public.movements`:
- `anon`: DELETE, INSERT, SELECT, UPDATE — not grantable.
- `authenticated`: DELETE, INSERT, SELECT, UPDATE — not grantable.
- `postgres`: broad administrative privileges, including DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE — grantable.
- `service_role`: REFERENCES, TRIGGER, TRUNCATE appear in the supplied output; no direct SELECT/INSERT/UPDATE/DELETE rows were returned by this query.

## Combined interpretation with RLS audit

Both tables have RLS enabled, but not FORCE RLS.
The supplied policies include permissive `USING true` / `WITH CHECK true` policies for `anon` and `authenticated`.

The table grants establish that anon and authenticated have direct table privileges. RLS still applies to these roles; it does not get bypassed merely because a GRANT exists. However, the broad permissive policies allow the granted operations without row ownership predicates. This is an unsafe configuration and should be treated as exposed to those roles unless other platform-level controls are proven to prevent access.

No DDL or data mutation was performed as part of this review.

## Current architectural finding

The active browser access gate in `src/accessGuard.ts` performs SELECT and INSERT on `app_access` using a browser-generated device ID. This is compatible with the observed table grants and broad RLS policies, but it is not a secure identity or tenant authorization mechanism.

Commercial operations still use local Dexie storage through `src/data/dexieRepository.ts`; the active repository paths reviewed do not include a Supabase commercial repository.

## Next inspection before policy redesign

Inspect schema-wide default privileges and grants on sequences/functions, then review auth configuration and whether the app relies on anon-key device registration. Do not remove current privileges until the replacement authentication and access flow is designed and tested, because doing so may block the current app entry gate.

## Decision

Do not keep broad anonymous commercial access in the target design. Replace the device-only gate with authenticated identity and explicit store membership. Keep the existing access gate operational only until a planned migration replaces it; do not make a live policy change during this audit.
