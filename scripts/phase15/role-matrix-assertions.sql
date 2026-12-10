-- Phase 15 authorization matrix test contract.
-- Catalog inspection only; no application writes. Identity/RLS behavior requires
-- separate authenticated sessions with provisioned fixtures and must not be
-- simulated by changing request.jwt.claim.sub inside a privileged DB session.

\set ON_ERROR_STOP on

select
  to_regprocedure('public.is_current_user_account_allowed()') is not null as has_account_gate,
  to_regprocedure('public.is_store_member(uuid)') is not null as has_membership_gate,
  to_regprocedure('public.current_store_role(uuid)') is not null as has_role_resolver,
  to_regprocedure('public.is_current_user_app_admin()') is not null as has_admin_gate,
  to_regprocedure('public.admin_list_account_access()') is not null as has_admin_list,
  to_regprocedure('public.set_account_access_status(uuid,text)') is not null as has_admin_status_rpc;

-- Expected test cases for a future isolated runner:
-- owner: allowed only for operations explicitly assigned to owner.
-- manager: denied owner-only membership/ownership/security operations.
-- cashier: allowed POS sale workflow; denied catalog/cost/stock adjustment/admin.
-- non-member: denied every store-scoped read/write/RPC.
-- suspended membership: denied every store-scoped read/write/RPC.
-- blocked account and expired account: denied despite active store_memberships row.
-- app non-admin: denied admin_list_account_access, create_activation_code,
--                and set_account_access_status through direct RPC invocation.
-- app admin: allowed only the explicitly authorized system-admin RPCs.
-- For each case test direct table REST/RPC access and storage object access,
-- not only client navigation visibility.


-- Source-level preflight only. These checks do not prove per-role execution
-- behavior; the isolated identity matrix must invoke the real RPCs separately.
select
  to_regprocedure('public.post_sale(uuid,date,bigint,bigint,bigint,bigint,bigint,text,jsonb,uuid)') is not null as has_atomic_sale,
  to_regprocedure('public.post_payment(uuid,date,text,uuid,bigint,text,jsonb,text,text)') is not null as has_atomic_payment,
  to_regprocedure('public.update_product_variant_sync_event(uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric)') is not null as has_variant_update_rpc,
  to_regprocedure('public.archive_product_variant_sync_event(uuid,uuid,text)') is not null as has_variant_archive_rpc;

-- Expected negative cases to execute later with independent authenticated
-- sessions: cashier supplier settlement; cashier variant update/archive;
-- manager ownership transfer/membership administration; non-member access;
-- inactive membership; blocked/expired account; non-app-admin admin RPC calls.
-- Expected positive cases: cashier cash sale/customer collection; manager
-- purchase/variant management where the target RPC grants it; owner store
-- management; app-admin activation/account RPCs only.
