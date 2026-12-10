# Phase 15 — RPC authorization classification (source-level)

**Status: COMPLETE STATIC CLASSIFICATION OF REPOSITORY-DEFINED RPC SURFACE / NOT RUNTIME CERTIFICATION.**

This inventory classifies public functions intended for PostgREST/RPC use from the committed migration source on the working branch. The catalog inspector remains the authority for the exact deployed overloads, effective grants, SECURITY DEFINER owner/settings and any schema drift. Trigger helpers and private implementation functions are identified separately. A function's being callable by `authenticated` does not mean every store role may perform its business action.

## 1. Role vocabulary and interpretation

- **Owner / Manager**: explicit store role gate is `owner` or `manager`.
- **Owner / Manager / Cashier**: explicit store role gate permits all three.
- **Conditional**: one RPC has different permissions by operation subtype (notably customer collection versus supplier settlement).
- **Active member**: the function checks account entitlement and active membership but does not itself narrow to a store role. This is not equivalent to owner/manager.
- **App admin only**: the function independently checks `app_admins`; store roles do not confer this privilege.
- **Account-self / authenticated**: reads or changes the caller's own account/activation state; no store role is implied.
- **Internal / trigger**: not an application RPC permission. Must not be exposed as a general client RPC.
- **Guarded / disabled**: callable server function may exist, but the client intentionally refuses dispatch until a safer contract exists.

The app-admin identity is orthogonal to store roles. An app admin without an active membership has no implicit store data access. Likewise, owner/manager/cashier status does not grant app-admin operations.

## 2. Account, store bootstrap and role helpers

| Public function | Classification | Source-level behavior / restriction |
|---|---|---|
| `get_my_account_access()` | Account-self / authenticated | Returns the caller's own entitlement state. |
| `redeem_activation_code(text)` | Account-self / authenticated | Redeems for the authenticated account; code row is locked and redemption constraints apply. |
| `initialize_account_trial()` | Internal / trigger path | Account trial initialization; not a store-role permission. Verify effective EXECUTE and trigger-only exposure in catalog. |
| `is_current_user_account_allowed()` | Authenticated helper | Boolean entitlement predicate; grants no store role. |
| `is_store_member(uuid)` | Authenticated helper | Requires allowed account and active membership. |
| `current_store_role(uuid)` | Authenticated helper | Resolves only the caller's active membership role while account is allowed. |
| `is_store_manager_or_owner(uuid)` | Authenticated helper | Boolean owner/manager predicate for one store. |
| `is_current_user_app_admin()` | Authenticated helper | Reports the caller's app-admin status; it is not an admin-management RPC. |
| `create_store_for_current_user(text,text,boolean)` | Account-eligible authenticated caller | Creates a store for the current eligible account; the caller becomes owner through the database membership path. |
| `link_pending_store_for_current_user(uuid,uuid,text,text,boolean,integer)` | Account-eligible authenticated caller, no existing store association | Public invoker wrapper; private implementation performs the guarded new-store link and owner membership verification. Existing memberships/owned stores fail closed. |
| `add_store_owner_membership()` | Internal / trigger helper | EXECUTE was revoked from PUBLIC, anon and authenticated in the security closure; not a supported client RPC. |

## 3. System administration RPCs

| Public function | Classification | Restriction |
|---|---|---|
| `create_activation_code(integer,integer,timestamptz)` | **App admin only** | Checks caller in `app_admins`; creates hashed activation code. |
| `admin_list_account_access()` | **App admin only** | Checks `app_admins` inside the SECURITY DEFINER body. |
| `set_account_access_status(uuid,text)` | **App admin only** | Checks `app_admins` inside the SECURITY DEFINER body; self-block protection applies. |

Do not classify `get_my_account_access`, `redeem_activation_code`, or `is_current_user_app_admin` as app-admin-only; they serve the authenticated account's own flow or expose a boolean predicate.

## 4. Atomic business RPCs

| Public function | Classification | Evidence / delegated rule |
|---|---|---|
| `post_sale(...)` | Owner / Manager / Cashier | Explicit role allow-list in sale RPC. |
| `post_purchase(...)` | Owner / Manager | Explicit role allow-list. |
| `post_payment(...)` | Conditional | Customer collections: Owner / Manager / Cashier. Supplier settlements: Owner / Manager only. |
| `post_expense(...)` | Owner / Manager | Explicit role allow-list. |
| `post_cash_adjustment(...)` | Owner / Manager | Explicit role allow-list. |
| `post_cash_adjustment_with_policy(...)` | Owner / Manager | Explicit role allow-list; internal policy-aware cash movement path. |
| `post_sale_return(...)` | Owner / Manager | Explicit role allow-list. |
| `post_sale_credit_return(...)` | Owner / Manager | Explicit role allow-list. |
| `post_purchase_return(...)` | Owner / Manager | Explicit role allow-list. |
| `cancel_sale(...)` | Owner / Manager | Explicit role allow-list. |
| `cancel_purchase(...)` | Owner / Manager | Explicit role allow-list. |
| `open_cash_account(...)` | Owner / Manager | Explicit role allow-list. |
| `post_inventory_damage(...)` | Owner / Manager | Explicit role allow-list. |
| `post_stock_count(...)` | Owner / Manager | Explicit role allow-list. |
| `post_inventory_damage_variant(...)` | Owner / Manager | Variant-aware maintenance operation; role check in underlying RPC. |
| `post_stock_count_variant(...)` | Owner / Manager | Variant-aware maintenance operation; role check in underlying RPC. |

## 5. Sync and catalog RPCs

These wrappers inherit the authorization of the underlying atomic RPC where stated. Wrapper EXECUTE grants are not a substitute for checking the delegated operation.

| Public function | Classification | Underlying rule / note |
|---|---|---|
| `apply_sale_sync_event(...)` | Owner / Manager / Cashier | Delegates to `post_sale`. |
| `apply_purchase_sync_event(...)` | Owner / Manager | Delegates to `post_purchase`. |
| `apply_payment_sync_event(...)` | Conditional | Delegates to `post_payment`; cashier only for customer collection, not supplier settlement. |
| `apply_expense_sync_event(...)` | Owner / Manager | Delegates to `post_expense`. |
| `apply_cash_withdrawal_sync_event(...)` | Owner / Manager | Delegates to `post_cash_adjustment_with_policy`. |
| `apply_sale_return_sync_event(...)` | Owner / Manager | Delegates to sale-return business path. |
| `apply_purchase_return_sync_event(...)` | Owner / Manager | Delegates to purchase-return business path. |
| `apply_sale_cancel_sync_event(...)` | Owner / Manager | Delegates to `cancel_sale`. |
| `apply_purchase_cancel_sync_event(...)` | Owner / Manager | Delegates to `cancel_purchase`. |
| `apply_inventory_damage_sync_event(...)` | Owner / Manager | Delegates to inventory-damage business path. |
| `apply_stock_count_sync_event(...)` | Owner / Manager | Delegates to stock-count business path. |
| `apply_inventory_damage_variant_sync_event(...)` | Owner / Manager | Delegates to variant-aware damage path. |
| `apply_stock_count_variant_sync_event(...)` | Owner / Manager | Delegates to variant-aware stock-count path. |
| `apply_catalog_sync_event(...)` | Owner / Manager | Current canonical catalog implementation checks `is_store_manager_or_owner`; applies supported product/customer/supplier catalog event types. |
| `apply_catalog_sync_event_with_conflict_guard(...)` | Owner / Manager | Explicit manager-or-owner check for product update/archive conflict-guard path. |
| `apply_product_variant_sync_event(...)` | Owner / Manager | Variant create path checks active member and owner/manager role. |
| `update_product_variant_sync_event(...)` | Owner / Manager, but **client guarded** | Current server RPC has role/row locks but lacks expected revision and durable replay receipt. |
| `archive_product_variant_sync_event(...)` | Owner / Manager, but **client guarded** | Current server RPC has role/zero-stock checks but lacks expected revision and durable replay receipt. |
| `apply_opening_debt_sync_event(...)` | Active member; role gate requires catalog/runtime confirmation | The wrapper is not the source of an owner/manager guarantee. Do not broaden access until its full body and underlying table/RLS path are verified. |
| `apply_cash_opening_sync_event(...)` | Active member; role gate requires catalog/runtime confirmation | Treat as membership-gated only until exact final definition and table constraints are verified. |
| `apply_day_close_sync_event(...)` | Active member | Source checks authenticated active store membership; no narrower role allow-list is visible in the function body. Review intended cashier access before launch. |

## 6. Snapshot and feed RPCs

| Public function | Classification | Restriction |
|---|---|---|
| `begin_store_snapshot(uuid,text)` | Active member | Checks authentication and active membership; creates caller-bound snapshot request. |
| `read_store_snapshot(uuid,bigint,integer)` | Snapshot owner / authenticated | Reads only the caller's unexpired snapshot session; final-schema catalog and role-projection review still required. |
| `finish_store_snapshot(uuid)` | Active member + snapshot owner | Requires caller-owned snapshot and active store membership before cleanup. |
| `read_store_changes(uuid,bigint,integer)` | Active member | Checks active membership; review payload field filtering by role before exposing sensitive fields. |

## 7. Non-RPC database functions and private implementation

| Function | Classification |
|---|---|
| `capture_store_sync_change()` | Trigger function; not a client RPC. |
| `seed_snapshot_identity_mappings()` | Trigger function; not a client RPC. |
| `private.link_pending_store_for_current_user_impl(...)` | Internal SECURITY DEFINER implementation called by the public invoker wrapper; keep the private schema unexposed and EXECUTE restricted to the intended role. |

## 8. Explicit authorization gaps / cautions

1. The membership-only opening-debt, cash-opening and day-close paths need an explicit product decision and independent cashier tests. Do not assume every active member should be able to post them.
2. Snapshot and feed functions are membership-gated; verify cashier data projections and ensure they do not expose management-only or employee/payroll fields.
3. Some wrapper authorization is delegated to another RPC. The final catalog and direct RPC tests must confirm that no wrapper bypasses its underlying authorization.
4. SECURITY DEFINER is not authorization by itself. Every function requires review of actor check, account entitlement, membership, tenant predicate, role, pinned search_path, owner and effective EXECUTE grants.
5. The catalog query must report all public executable overloads. Any public authenticated-executable function not listed here is a classification blocker, not an implicit allow.
6. No source-only inventory proves runtime behavior, RLS correctness, inherited privileges, storage isolation, or actual deployed schema equivalence.

## 9. Phase 15 closure gate

Phase 15 source classification is prepared for every repository-defined public RPC family listed above. Runtime closure still requires:
- a fresh disposable database built from the reconciled complete migration history;
- inspector output for every callable public overload, all RLS tables, policies, effective table/column/sequence grants, storage buckets/policies, views and default ACLs;
- direct RPC and PostgREST table tests using owner, manager, cashier, non-member, suspended, blocked, expired, app-admin and non-app-admin identities;
- proof that app_admin does not imply store membership and that store roles do not imply app_admin;
- review of the three membership-only business paths above and snapshot/feed field projections;
- operator-controlled final-admin recovery evidence.

No database, SQL, test, application source, production data, migration or deployment was changed or executed by this document.
