# Phase 15 — Static authorization surface inventory

**Status: SOURCE REVIEW / CATALOG INSPECTOR EXPANDED / NOT A COMPLETE RUNTIME CERTIFICATION.**

## 1. Security layers to reconcile

Authorization is the intersection of:
1. account entitlement (trial/subscription/blocked/expired);
2. active membership in the requested store;
3. role on that membership (owner/manager/cashier);
4. function-specific authorization inside SECURITY DEFINER RPCs;
5. RLS policy and SQL table/column privileges;
6. storage bucket/object policies;
7. Edge Functions and scheduled/background service-role paths.

A client route check or a cached Dexie role is never an authorization boundary.

## 2. Reviewed migration evidence

| Surface | Source-level finding | Remaining proof |
|---|---|---|
| Commercial tables | Phase 9 removes broad tenant-member FOR ALL policy; most operational tables have active-member SELECT policy and client writes are revoked | Final catalog must identify every later table and effective ACL; test REST SELECT/INSERT/UPDATE/DELETE per role |
| Catalog tables | Products/customers/suppliers direct insert/update policies and grants are manager/owner; no direct hard delete in reviewed baseline | Verify later migrations did not widen grants or add policies |
| Memberships | Owner can manage other memberships; self-owner row is protected by policy conditions; manager/cashier cannot administer | Test every operation and last-owner edge cases; verify trigger paths |
| Financial ledgers | Direct client writes are revoked; RPCs are intended write path | Inventory every SECURITY DEFINER RPC and prove auth/tenant/role checks inside each body |
| Sync mappings | RLS enabled and forced; manager/owner read only; authenticated direct writes revoked | Verify all SECURITY DEFINER writers enforce store role and entity ownership |
| App-admin | Admin RPCs check app_admins; system role is separate from store role | Verify all app-admin functions, grants, search_path, and operator recovery |
| Storage | Existing inspector reads storage.objects policies | Need bucket inventory, effective grants, and identity-based read/write/delete tests |
| Employee/payroll | Local Dexie-only model at present; no reviewed server table/RPC | Must not be exposed to cloud or broad snapshots before full server design is implemented |

## 3. Role intent (minimum)

| Operation | Owner | Manager | Cashier | App admin |
|---|---|---|---|---|
| Read operational store data | Allow | Allow | POS-limited | No implicit store access |
| Cash sale | Allow | Allow | Allow | No implicit store access |
| Customer collection | Allow | Allow | Approved workflow only | No implicit store access |
| Supplier settlement | Allow | Allow | Deny | No implicit store access |
| Product/variant maintenance | Allow | Allow | Deny | No implicit store access |
| Purchase/cost and inventory adjustment | Allow | Allow where RPC grants | Deny | No implicit store access |
| Staff/payroll administration | Allow | Allow only by explicit policy | Deny | No implicit store access |
| Membership/ownership/security | Owner-only, protected last-owner transition | Deny | Deny | Separate system scope |
| Subscription/activation admin | Deny unless app_admin | Deny | Deny | Only RPCs explicitly checking app_admins |

This table expresses the minimum intended policy; it is not a statement that every surface has been tested.

## 4. Required final catalog outputs

The read-only SQL inspector now reports:
- all public/storage tables and partitions, RLS enabled/forced state and policies;
- function identity arguments, owner, SECURITY DEFINER, function settings/search_path, anon/authenticated EXECUTE and full definitions;
- storage bucket visibility and storage.objects policies;
- effective table/sequence privileges for anon and authenticated;
- views/materialized views and security-invoker options;
- default privileges affecting future tables/functions.

## 5. Closure conditions

Phase 15 cannot be declared closed until:
- the inspector is run on the final disposable schema after every migration;
- each SECURITY DEFINER function is classified and its auth.uid, entitlement, membership, role, tenant predicate, search_path and grants reviewed;
- every RLS-enabled table and every table without RLS has an explicit access decision;
- storage bucket policies are tested with owner, manager, cashier, non-member and anonymous identities;
- direct PostgREST table operations and direct RPC calls are exercised in independent sessions;
- blocked/expired accounts and suspended memberships are denied;
- the last-admin recovery is exercised through a documented trusted operator process, not a client RPC.

No live database, production account, storage object, or admin membership was inspected or changed. Static source review is not runtime proof.
