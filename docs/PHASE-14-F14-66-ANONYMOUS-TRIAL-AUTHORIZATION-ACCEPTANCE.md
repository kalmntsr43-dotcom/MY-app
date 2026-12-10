# F14-66 — Anonymous trial authorization acceptance

**Status: CI PASSED / AUTH TRIAL PATH VERIFIED IN ISOLATED POSTGRES**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Pre-write HEAD:** `9999b7ae774bceb0764e9a4241757eaa0d5f6955`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**CI run:** `48586994777` (run 2064, pull request #9)

## 1. Why this test was required

The live `AuthScreen.tsx` intentionally offers “دخول مجاني مباشر” and calls Supabase `signInAnonymously()`. Disabling anonymous sign-ins would break the intended 30-day no-email trial. Advisor warnings about anonymous access therefore need product-aware verification rather than a blanket disable.

## 2. Added isolated database test

Added `supabase/tests/240_anonymous_trial_access.test.sql` with eight assertions covering:
1. fixture is stored as a true Auth anonymous user;
2. Auth user creation triggers an active account trial;
3. trial duration is 30 days;
4. anonymous trial is authorized while active;
5. guarded store-creation RPC permits its first store;
6. owner membership is created and scoped to that anonymous user;
7. expired anonymous trial loses account authorization;
8. expired anonymous trial loses store membership authorization.

The test uses a synthetic Auth user and rolls back all fixtures. No live Auth user or store was touched.

## 3. CI run 2064 — passed

GitHub Actions run `48586994777` completed successfully:
- application tests, lint, TypeScript and production build: passed;
- all migrations replayed from an empty database: passed;
- SECURITY DEFINER privilege diagnostic: passed;
- 24 SQL test files / 414 assertions: passed;
- Phase 10 concurrent cloud-link same-key replay: passed;
- Phase 14 variant exactly-once retries and changed-payload conflicts: passed;
- both variant/snapshot lock orders: passed;
- local Supabase stack stopped successfully.

## 4. Remaining Auth setting

The live advisor still reports leaked-password protection disabled. The current Supabase integration exposes no Auth configuration mutation action, so this setting was not changed from the chat. Enable it in Supabase Dashboard → Authentication → Settings → Password Security before public email/password registration.

## 5. Safety

- No Supabase development branch was created.
- No live database DDL/DML was executed.
- No production accounts, stores, or business rows were changed.
- No anonymous trial sign-ins were disabled.
- No master merge or Vercel deployment was performed.

**Disposition: F14-66 ANONYMOUS TRIAL AUTHORIZATION VERIFIED IN ISOLATED DATABASE / PRODUCTION RELEASE HOLD.**
