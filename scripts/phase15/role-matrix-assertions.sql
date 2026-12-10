-- Phase 15 authorization matrix preflight.
-- Catalog inspection only. This is not a substitute for identity-based tests.
-- Run only on the disposable final schema, never production.

\set ON_ERROR_STOP on

select
  to_regprocedure('public.is_current_user_account_allowed()') is not null as has_account_gate,
  to_regprocedure('public.is_store_member(uuid)') is not null as has_membership_gate,
  to_regprocedure('public.current_store_role(uuid)') is not null as has_role_resolver,
  to_regprocedure('public.is_current_user_app_admin()') is not null as has_admin_gate,
  to_regprocedure('public.admin_list_account_access()') is not null as has_admin_list,
  to_regprocedure('public.set_account_access_status(uuid,text)') is not null as has_admin_status_rpc;

-- Discover actual signatures from pg_proc rather than assuming an overload.
select p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as identity_arguments,
       pg_get_userbyid(p.proowner) as owner,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public'
  and p.proname in (
    'post_sale','post_payment','post_purchase',
    'update_product_variant_sync_event','archive_product_variant_sync_event',
    'apply_product_variant_sync_event',
    'admin_list_account_access','set_account_access_status',
    'create_activation_code','redeem_activation_code',
    'is_store_member','current_store_role','is_current_user_app_admin'
  )
order by p.proname,identity_arguments;

-- Required independent-session authorization cases:
-- Positive: owner sale, purchase, supplier settlement, catalog/variant maintenance;
-- manager sale, purchase, supplier settlement, catalog/variant maintenance;
-- cashier sale and approved customer collection only.
-- Negative: cashier supplier settlement, purchase, catalog/variant mutation,
-- stock adjustment, payroll administration and membership/security mutation;
-- manager ownership transfer and membership/security mutation;
-- non-member and suspended member store reads/writes/RPCs;
-- blocked and expired account store reads/writes/RPCs;
-- non-app-admin direct invocation of each system-admin RPC;
-- anonymous access to all private tables, RPCs and storage objects.
-- Storage tests must cover each bucket separately and include object path tenant
-- isolation, upload, read, update, delete, and public URL behavior.
