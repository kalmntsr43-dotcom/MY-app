# F14-65 — Canonical variant migration replay and Auth/security gate

**Status: ISOLATED MIGRATION REPLAY PASSED / PRODUCTION RELEASE HOLD**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Pre-write HEAD:** `be0a9a4690590ceab755a11cbc5a2f329c2b7139`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**CI run:** `48586160613` (run 2063, pull request #9)  
**Live Supabase project:** `daftar-al-mahall` (`yazhaltlreodwbyeclus`)

## 1. Canonical product-variant foundation

The current migration tree previously contained two local-only files:
- `202612090001_product_variants_foundation.sql`;
- `202612090002_variant_transaction_links.sql`.

Neither version appeared in the live Supabase migration ledger, although the corresponding table, columns, indexes, constraints, RLS, and policies already existed in the live catalog. Keeping these as unexplained local-only versions made the migration history misleading.

They have been replaced in the working branch by one idempotent canonical foundation migration:
- `202612080018_product_variants_canonical_foundation.sql`.

It is ordered after the base store/catalog schema and before migration `202612080019` and all subsequent variant-aware functions. It creates the variant table and optional transaction-line references on a clean database, adds the store-scoped foreign keys and indexes, and installs the intended RLS policies. It uses `IF NOT EXISTS` / catalog checks so the same definitions are safe against a database where the structures already exist.

The live catalog was read-only inspected before this change:
- the product-variant table and expected columns exist;
- the product/variant store-scoped foreign key exists;
- transaction tables already have variant columns and the expected store-scoped variant FKs;
- variant indexes and the three intended member/manager policies exist;
- RLS is enabled;
- `anon` has no direct SELECT privilege on `product_variants`, while `authenticated` does.

No live DDL was applied. The live migration ledger was not edited. This change repairs the repository's replayable migration chain; it does not imply that a new production schema change was needed.

## 2. CI run 2063 — passed

GitHub Actions run `48586160613` completed with conclusion `success`.

### Application validation
- unit tests: passed;
- lint: 0 errors (44 existing lint warnings remain);
- TypeScript and Vite production build: passed.

### Database validation
- local Supabase startup: passed;
- all migrations replayed successfully from an empty database, including the new canonical `202612080018` migration;
- SECURITY DEFINER privilege report: passed;
- 23 SQL test files / 406 assertions: passed;
- Phase 10 concurrent same-key cloud-link retry: passed (one creation + one replay);
- Phase 14 concurrent variant retry: passed;
- changed-payload / changed-identity conflicts: rejected;
- both snapshot-first and variant-first lock orders: passed with complete revision boundaries;
- local Supabase stack stopped successfully.

## 3. Anonymous trial sign-in is intentional product behavior

The current `AuthScreen.tsx` explicitly calls `auth.signInAnonymously()` for the “دخول مجاني مباشر” 30-day trial. Therefore, disabling anonymous sign-ins as a blanket response to the Supabase advisor warnings would break a deliberate user-facing onboarding path.

The live project has 5 anonymous Auth users and 5 regular Auth users. Anonymous users are still assigned the Postgres `authenticated` role; access is intended to be restricted by account status, `auth.uid()`, store membership, and role checks. The existing SQL suite covers expired/blocked account gates, cross-store RPC rejection, cashier restrictions, and admin-only operations.

Do not disable anonymous sign-in or delete anonymous trial users until the product owner explicitly chooses to remove the direct-trial flow. Instead, retain the account/store authorization checks and add dedicated anonymous-user acceptance tests before public launch.

## 4. Security advisor triage

The live security advisor reports:
- 55 SECURITY DEFINER functions executable by `authenticated`;
- anonymous-access-policy warnings on tenant tables;
- RLS-enabled tables without direct policies, including internal sync tables;
- leaked-password protection disabled.

These are not all equivalent findings:
- The SECURITY DEFINER RPCs are intentionally used by the app to perform atomic writes. Their EXECUTE grants must be reviewed alongside function bodies, fixed `search_path`, caller identity, store membership, role checks, and existing authorization tests. Do not revoke all authenticated EXECUTE grants globally.
- Anonymous-policy warnings are expected while the direct anonymous 30-day trial remains enabled, but they require explicit acceptance tests proving that anonymous accounts can access only their own active store and cannot bypass trial/blocked status.
- RLS enabled with no policies on internal sync tables can be safe only when direct table privileges are absent and access occurs through reviewed RPCs. Verify privileges before changing those policies.
- Leaked-password protection is disabled. The currently connected Supabase tool set does not expose the Auth password-security setting. It must be enabled in the Supabase Auth dashboard before public email/password onboarding.

## 5. Remaining release gates

1. Employee/payroll cloud ledger is still not implemented end-to-end.
2. Operation receipt and audit provenance are not yet included as a dedicated replicated projection/snapshot contract.
3. Anonymous trial-specific acceptance tests are still required.
4. Leaked-password protection must be enabled in Auth settings.
5. SECURITY DEFINER grants and all advisor findings need a function-by-function final review; no blanket revoke.
6. Production deployment and real two-device acceptance remain pending.

## 6. Safety

- No Supabase development branch was created.
- No live schema or migration ledger was modified.
- No accounts, stores, sales, inventory, debts, or other business data were deleted or edited.
- `master` was not modified or merged.
- No Vercel deployment was made.

**Disposition: F14-65 CANONICAL VARIANT MIGRATION REPLAY PASSED / RELEASE HOLD REMAINS.**
