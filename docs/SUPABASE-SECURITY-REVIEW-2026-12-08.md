# Supabase Security Review — 8 December 2026

Project: `daftar-al-mahall` (`yazhaltlreodwbyeclus`)  
Review type: read-only inspection. No production permissions or data were changed.

## Verified facts

1. Supabase Security Advisor reports:
   - `auth_leaked_password_protection`: warning; leaked-password protection is disabled.
   - `authenticated_security_definer_function_executable`: warning; 44 affected findings are reported by the advisor for SECURITY DEFINER functions executable by the authenticated role.
   - `rls_enabled_no_policy`: 10 internal tables are RLS-enabled and have no policies.

2. Read-only SQL inspection of SECURITY DEFINER functions executable by `authenticated` found:
   - Their `search_path` is explicitly set in `proconfig`; observed paths are fixed to `pg_catalog, public` or `pg_catalog, public, extensions`.
   - The inspected exposed functions were not executable by `anon`.
   - Functions implementing write operations either perform an authentication check and/or delegate to protected business operations. Wrapper functions such as `apply_sale_sync_event`, `apply_purchase_sync_event`, `apply_payment_sync_event`, `apply_expense_sync_event`, and `apply_cash_withdrawal_sync_event` delegate to corresponding `post_*` functions. Their full call chains still need systematic negative authorization tests.

3. For all 10 tables reported as RLS-enabled without policies, direct table privileges for both `anon` and `authenticated` were checked. The inspected SELECT/INSERT/UPDATE/DELETE privileges were false for both roles. This supports the interpretation that these are internal tables accessed through controlled database functions, not directly exposed tables.

## Assessment

- The SECURITY DEFINER warning is not, by itself, proof of an exploitable vulnerability. The functions are intentionally used for authenticated workflows and have fixed search paths, but they must enforce caller identity, store membership/role, account entitlement, and input validation through their own logic or a trusted called function.
- Do not bulk-revoke EXECUTE from `authenticated`: that would break sign-in, store setup, sales, purchases, payments, and synchronization.
- Do not add permissive RLS policies to the 10 internal tables merely to silence the advisor.
- No evidence in this read-only check indicates direct `anon` access to the inspected functions or direct table access to the 10 internal tables.

## Remaining security work before public launch

1. Enable leaked-password protection in Supabase Auth dashboard; this is a project Auth setting, not a database migration.
2. Add negative tests for every public SECURITY DEFINER write RPC:
   - unauthenticated caller;
   - authenticated user who is not a member of the target store;
   - member without the required manager/owner role;
   - blocked/expired account where account access is required;
   - cross-store identifiers supplied in payloads.
3. Review the helper functions and delegated call chains, especially wrappers whose own body does not directly call a store-role helper.
4. Review admin-only functions against a non-admin authenticated account.
5. Re-run Security Advisor after the Auth setting and tests; record any remaining warnings rather than hiding them.

## Explicit scope limit

This review queried metadata and function definitions and inspected table privileges. It did not execute destructive operations, change grants, alter RLS policies, modify Auth settings, or delete/modify business data. It is not a full penetration test.
