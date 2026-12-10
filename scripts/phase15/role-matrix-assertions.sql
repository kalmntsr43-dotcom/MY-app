-- Phase 15: source-classified RPC surface + final-schema catalog preflight.
-- Read-only. Run only on the disposable final schema, never production.
-- This script does not impersonate identities and cannot certify runtime authorization.
\set ON_ERROR_STOP on

\echo '=== Required authorization helpers ==='
select
  to_regprocedure('public.is_current_user_account_allowed()') is not null as has_account_gate,
  to_regprocedure('public.is_store_member(uuid)') is not null as has_membership_gate,
  to_regprocedure('public.current_store_role(uuid)') is not null as has_role_resolver,
  to_regprocedure('public.is_store_manager_or_owner(uuid)') is not null as has_manager_owner_gate,
  to_regprocedure('public.is_current_user_app_admin()') is not null as has_admin_gate,
  to_regprocedure('public.admin_list_account_access()') is not null as has_admin_list,
  to_regprocedure('public.set_account_access_status(uuid,text)') is not null as has_admin_status_rpc;

\echo '=== Source role contract joined to every matching public overload ==='
with role_contract(function_name, access_class, allowed_store_roles, notes) as (
  values
    ('get_my_account_access','account_self','authenticated','Own account entitlement'),
    ('redeem_activation_code','account_self','authenticated','Own account redemption'),
    ('initialize_account_trial','internal_trigger','none','Trigger/internal lifecycle; verify EXECUTE ACL'),
    ('is_current_user_account_allowed','account_helper','authenticated','Boolean entitlement predicate only'),
    ('is_store_member','store_helper','authenticated','Entitlement + active membership predicate'),
    ('current_store_role','store_helper','authenticated','Resolves caller role only'),
    ('is_store_manager_or_owner','store_helper','authenticated','Manager/owner predicate only'),
    ('is_current_user_app_admin','admin_helper','authenticated','Own app-admin boolean only'),
    ('create_store_for_current_user','account_eligible','authenticated','Caller creates own store and receives owner membership'),
    ('link_pending_store_for_current_user','account_eligible','authenticated','New-account store link; existing associations fail closed'),
    ('create_activation_code','app_admin_only','app_admin','Checks app_admins'),
    ('admin_list_account_access','app_admin_only','app_admin','Checks app_admins'),
    ('set_account_access_status','app_admin_only','app_admin','Checks app_admins; self-block protection'),
    ('post_sale','store_roles','owner,manager,cashier','Cashier sale is allowed'),
    ('post_purchase','store_roles','owner,manager','Cashier denied'),
    ('post_payment','conditional','owner,manager,cashier','Cashier only customer collection; supplier settlement owner/manager'),
    ('post_expense','store_roles','owner,manager','Cashier denied'),
    ('post_cash_adjustment','store_roles','owner,manager','Cashier denied'),
    ('post_cash_adjustment_with_policy','store_roles','owner,manager','Policy-aware cash movement'),
    ('post_sale_return','store_roles','owner,manager','Cashier denied'),
    ('post_sale_credit_return','store_roles','owner,manager','Cashier denied'),
    ('post_purchase_return','store_roles','owner,manager','Cashier denied'),
    ('cancel_sale','store_roles','owner,manager','Cashier denied'),
    ('cancel_purchase','store_roles','owner,manager','Cashier denied'),
    ('open_cash_account','store_roles','owner,manager','Opening cash account'),
    ('post_inventory_damage','store_roles','owner,manager','Cashier denied'),
    ('post_stock_count','store_roles','owner,manager','Cashier denied'),
    ('post_inventory_damage_variant','store_roles','owner,manager','Variant-aware damage'),
    ('post_stock_count_variant','store_roles','owner,manager','Variant-aware stock count'),
    ('apply_sale_sync_event','delegated','owner,manager,cashier','Delegates to post_sale'),
    ('apply_purchase_sync_event','delegated','owner,manager','Delegates to post_purchase'),
    ('apply_payment_sync_event','delegated_conditional','owner,manager,cashier','Delegates to post_payment; supplier settlement excludes cashier'),
    ('apply_expense_sync_event','delegated','owner,manager','Delegates to post_expense'),
    ('apply_cash_withdrawal_sync_event','delegated','owner,manager','Delegates to policy-aware cash adjustment'),
    ('apply_sale_return_sync_event','delegated','owner,manager','Delegates to sale-return business RPC'),
    ('apply_purchase_return_sync_event','delegated','owner,manager','Delegates to purchase-return business RPC'),
    ('apply_sale_cancel_sync_event','delegated','owner,manager','Delegates to cancel_sale'),
    ('apply_purchase_cancel_sync_event','delegated','owner,manager','Delegates to cancel_purchase'),
    ('apply_inventory_damage_sync_event','delegated','owner,manager','Delegates to inventory damage'),
    ('apply_stock_count_sync_event','delegated','owner,manager','Delegates to stock count'),
    ('apply_inventory_damage_variant_sync_event','delegated','owner,manager','Delegates to variant-aware damage'),
    ('apply_stock_count_variant_sync_event','delegated','owner,manager','Delegates to variant-aware stock count'),
    ('apply_catalog_sync_event','store_roles','owner,manager','Current canonical function checks manager-or-owner'),
    ('apply_catalog_sync_event_with_conflict_guard','store_roles','owner,manager','Explicit manager-or-owner check'),
    ('apply_opening_debt_sync_event','store_roles','owner,manager','Explicit manager-or-owner check'),
    ('apply_cash_opening_sync_event','delegated','owner,manager','Delegates to open_cash_account'),
    ('apply_product_variant_sync_event','store_roles','owner,manager','Variant create; manager-or-owner'),
    ('update_product_variant_sync_event','guarded_server_gap','owner,manager','Server lacks expected revision + durable replay receipt; client must block'),
    ('archive_product_variant_sync_event','guarded_server_gap','owner,manager','Server lacks expected revision + durable replay receipt; client must block'),
    ('apply_day_close_sync_event','membership_only','active_member','No narrower role gate visible; cashier exposure needs product decision'),
    ('begin_store_snapshot','membership_only','active_member','Active membership; review payload projection'),
    ('read_store_snapshot','snapshot_owner','snapshot_owner','Caller-bound unexpired snapshot; verify role-safe projection'),
    ('finish_store_snapshot','membership_only','active_member','Caller-owned snapshot + active membership'),
    ('read_store_changes','membership_only','active_member','Active membership; review role-safe projection')
)
select p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as identity_arguments,
       rc.access_class,
       rc.allowed_store_roles,
       rc.notes,
       pg_get_userbyid(p.proowner) as owner,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
left join role_contract rc on rc.function_name=p.proname
where n.nspname='public'
  and p.prokind='f'
  and (has_function_privilege('anon',p.oid,'EXECUTE')
       or has_function_privilege('authenticated',p.oid,'EXECUTE'))
order by (rc.function_name is null) desc,p.proname,identity_arguments;

\echo '=== BLOCKER: public executable RPCs without a source classification ==='
with classified(function_name) as (
  values
    ('get_my_account_access'),('redeem_activation_code'),('initialize_account_trial'),
    ('is_current_user_account_allowed'),('is_store_member'),('current_store_role'),
    ('is_store_manager_or_owner'),('is_current_user_app_admin'),
    ('create_store_for_current_user'),('link_pending_store_for_current_user'),
    ('create_activation_code'),('admin_list_account_access'),('set_account_access_status'),
    ('post_sale'),('post_purchase'),('post_payment'),('post_expense'),
    ('post_cash_adjustment'),('post_cash_adjustment_with_policy'),
    ('post_sale_return'),('post_sale_credit_return'),('post_purchase_return'),
    ('cancel_sale'),('cancel_purchase'),('open_cash_account'),
    ('post_inventory_damage'),('post_stock_count'),
    ('post_inventory_damage_variant'),('post_stock_count_variant'),
    ('apply_sale_sync_event'),('apply_purchase_sync_event'),('apply_payment_sync_event'),
    ('apply_expense_sync_event'),('apply_cash_withdrawal_sync_event'),
    ('apply_sale_return_sync_event'),('apply_purchase_return_sync_event'),
    ('apply_sale_cancel_sync_event'),('apply_purchase_cancel_sync_event'),
    ('apply_inventory_damage_sync_event'),('apply_stock_count_sync_event'),
    ('apply_inventory_damage_variant_sync_event'),('apply_stock_count_variant_sync_event'),
    ('apply_catalog_sync_event'),('apply_catalog_sync_event_with_conflict_guard'),
    ('apply_opening_debt_sync_event'),('apply_cash_opening_sync_event'),
    ('apply_product_variant_sync_event'),('update_product_variant_sync_event'),
    ('archive_product_variant_sync_event'),('apply_day_close_sync_event'),
    ('begin_store_snapshot'),('read_store_snapshot'),('finish_store_snapshot'),
    ('read_store_changes')
)
select p.proname,pg_get_function_identity_arguments(p.oid) as identity_arguments,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
left join classified c on c.function_name=p.proname
where n.nspname='public' and p.prokind='f'
  and c.function_name is null
  and (has_function_privilege('anon',p.oid,'EXECUTE')
       or has_function_privilege('authenticated',p.oid,'EXECUTE'))
order by p.proname,identity_arguments;

-- Required identity-based tests (not performed by this catalog script):
-- Owner: all owner/manager operations + cash sale and customer collection.
-- Manager: same store-management operations except ownership/system administration.
-- Cashier: cash sale + customer collection only; deny purchase, supplier settlement,
-- catalog/variant maintenance, expenses, cash adjustments, returns, cancellations,
-- stock adjustments, opening balances, payroll and membership/security mutation.
-- App admin: only the three app-admin RPCs; no implicit store read/write access.
-- Non-app-admin: deny direct calls to each app-admin RPC.
-- Non-member/suspended/blocked/expired: deny all tenant reads and writes/RPCs.
-- Membership-only paths (day close and snapshot/feed) require explicit role-projection
-- decisions and cashier tests before commercial launch.
-- Storage tests cover every bucket and object path with all identities.
