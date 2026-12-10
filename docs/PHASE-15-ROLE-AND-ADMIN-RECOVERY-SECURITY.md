# Phase 15 — store role matrix and system-admin recovery

**Status: SECURITY REVIEW RECORDED / NO ROLE POLICY CHANGED / LAST-ADMIN RECOVERY NOT IMPLEMENTED.**

This review deliberately does not invent authorization behavior or add a self-service privilege escalation path.

## Confirmed repository facts

- The client role union is `owner | manager | cashier` in `src/domain/types.ts`.
- `ShopWorkspace.tsx` checks `is_current_user_app_admin()` and only then exposes the system-admin navigation route. The AdminScreen still relies on server RPC authorization; hiding a route is not a security boundary.
- `202612080001_account_bound_trial_and_activation_codes.sql` checks `app_admins` membership inside `create_activation_code`, `admin_list_account_access`, and `set_account_access_status`. The RPCs are SECURITY DEFINER, owned by postgres, have a pinned search_path, and EXECUTE is granted to authenticated after revoking PUBLIC/anon.
- `set_account_access_status` prevents an admin from blocking their own account. It does not implement app-admin membership changes, admin promotion, or last-admin recovery.
- `202612080023_enforce_account_access_at_database_boundary.sql` checks active account entitlement and active store membership in `is_store_member`; `current_store_role` returns the active membership role. This migration does not, by itself, prove that every business RPC and table policy enforces a per-operation role.
- The AdminScreen client parser validates returned account rows, but server authorization remains authoritative.

## Role matrix — required server-side policy contract

The following is a minimum review matrix, not a claim that the current database enforces it. Each operation must be traced to its exact RPC/table policy and tested with separate authenticated identities.

| Operation family | owner | manager | cashier |
|---|---:|---:|---:|
| Read operational store data | allow | allow | allow, scoped to POS needs |
| Create cash sale | allow | allow | allow |
| Cancel/void a committed sale | allow | allow only if explicitly granted | deny by default |
| Edit/archive product catalog | allow | allow only if explicitly granted | deny |
| Change purchase cost / supplier balances | allow | allow only if explicitly granted | deny |
| Record purchase / stock receipt | allow | allow | deny by default |
| Record customer payment | allow | allow | allow only through approved cashier workflow |
| Adjust stock / approve inventory count | allow | allow only if explicitly granted | deny |
| Manage users and store memberships | allow | deny | deny |
| Change store ownership / security settings | allow | deny | deny |
| Read/export reports | allow | allow | restricted operational view |
| Manage system subscription / app admins | deny unless separately in app_admins | deny | deny |

Before implementing this contract, reconcile it with product requirements and enumerate every privileged surface: direct PostgREST table writes, RLS policies, SECURITY DEFINER RPCs, storage policies, Edge Functions, and background jobs. A client-side route/menu check is never sufficient. Avoid changing existing access until the server-side inventory and regression matrix are complete.

## System administrator bootstrap and last-admin recovery

Current migration has no supported add/remove-admin RPC and no recovery workflow. Do not add a public RPC that lets an authenticated user promote themselves, and do not allow an existing admin to silently delegate admin status through the app UI.

Required controlled recovery runbook for a lost/removed final admin:
1. Verify the operator's identity through the hosting/provider account recovery process and a separately controlled organization owner channel.
2. Freeze routine admin changes while recovery is in progress; preserve an audit record/ticket and two-person approval.
3. A trusted database/platform owner performs a reviewed, one-time membership repair through the provider's secured administrative console or a separately reviewed operator-only procedure. The user-facing app and authenticated client role must not be able to invoke this path.
4. Verify exactly the intended admin membership exists, the recovered account is MFA-protected where supported, and non-admin identities still fail all admin RPCs.
5. Record operator, approver, timestamp, reason, and affected user ID in an external immutable audit trail. Do not log credentials or activation-code plaintext.
6. Remove temporary elevated access and verify a second recovery operator is available.

This is a procedural break-glass design, not an implemented recovery feature. A database migration/RPC should only be added after choosing the platform's trusted operator identity mechanism and audit destination. No production admin membership was inspected or modified.

## Implementation gates

- Build an inventory mapping each sensitive operation to its server RPC/policy and required role.
- Add isolated SQL tests for owner, manager, cashier, non-member, suspended member, blocked account, and expired account.
- Test direct RPC and direct table access, not only UI visibility.
- Confirm role changes are server-authoritative and cannot be changed by editing local Dexie records.
- Implement last-admin recovery only as an operator-controlled process with immutable audit evidence.

No `src/domain/`, SQL migration, database, account/store data, master, or deployment change was made by this review.


## Read-only schema inventory and executable test contracts

Added:
- `scripts/phase15/inspect-authorization-surface.sql`: read-only catalog inventory of RLS-enabled public/storage tables, policies, function definitions, SECURITY DEFINER/search_path/owner/EXECUTE grants, storage.objects policies, and store membership constraints.
- `scripts/phase15/role-matrix-assertions.sql`: preflight for the known account/store/admin helper RPCs plus the required real-identity matrix.

These scripts are authored but not executed. The migration review confirms the account-boundary helpers and admin RPC grants described above, but it does not prove complete role enforcement across all operational tables or storage. The full inventory must be collected from the final isolated schema and reviewed operation-by-operation.

The final-admin runbook above is operator-only and explicitly excludes app RPCs, browser clients, self-promotion, and reusable elevated credentials.


## Financial RPC role evidence from the migration source

The financial contract extraction also confirms that authorization is enforced inside the atomic RPCs, not just in the UI:
- `post_sale` permits active store roles owner, manager, and cashier.
- `post_payment` permits those roles for customer collections, but supplier payments are restricted to owner/manager.
- `apply_sale_sync_event`, `apply_purchase_sync_event`, and `apply_payment_sync_event` are SECURITY DEFINER sync wrappers whose effective authorization must be reviewed together with their delegated business RPC and active membership checks. A wrapper's EXECUTE grant alone is not proof of role authorization.
- The Phase 14 supplier-settlement scenario must therefore use an owner/manager identity; a cashier attempt should be an explicit negative authorization case, not a successful settlement fixture.

This is source-level evidence only. The read-only authorization inventory and role matrix SQL have not been executed against an isolated final schema, and the complete operation-to-role map remains open. Do not infer that all purchase, inventory, cash, return, cancellation, storage, or admin surfaces are fully covered by these three functions.


## Phase 14 harness identity and role assumptions

The authored financial fixture seeder requires two distinct pre-existing local Auth identities. It assigns the first identity as store owner and the second as manager. This is deliberate: purchase and supplier settlement are owner/manager operations in the verified RPCs; the last-unit sale and customer debt-payment scenarios use roles permitted by their server-side RPCs. The fixture seeder does not create Auth users or touch account entitlement data. Actual role/claim behavior remains unverified until the isolated harness is run.


## F14-88 — Explicit role evidence and unresolved authorization surfaces

The role names are not interchangeable with account entitlement. An active account still needs an active membership in the target store, and each privileged RPC/table policy must enforce its own operation boundary.

### Source-level evidence presently established

| Surface | Evidence from repository source | Current conclusion |
|---|---|---|
| Sale posting | post_sale checks the active store role and permits owner, manager, cashier | cashier sale is supported by this RPC |
| Customer payment | post_payment permits the store roles for customer collections | cashier customer collection is permitted by this RPC; workflow constraints still need review |
| Supplier payment | post_payment restricts supplier settlement to owner/manager | cashier must be denied |
| Variant update/archive | update_product_variant_sync_event and archive_product_variant_sync_event require owner/manager and active membership | source-level role gate exists; update/archive sync remains blocked for missing CAS/receipt semantics |
| System-admin RPCs | activation/admin RPCs check app_admins inside SECURITY DEFINER functions | app-admin is a separate system role, not a store role |
| Account/store boundary | is_store_member and current_store_role incorporate active account entitlement and membership | necessary boundary, not proof every RPC/table is covered |

### Required minimum matrix (policy intent, not a universal enforcement claim)

- **Owner:** full store operations, catalog, purchasing, supplier settlement, inventory adjustment, staff management, membership/role administration, and store security/ownership.
- **Manager:** operational management and catalog/purchasing/inventory actions only where the specific RPC grants it; no ownership transfer, membership administration, or system-admin powers.
- **Cashier:** POS sale and approved customer-collection workflow; no supplier settlement, purchase/cost maintenance, catalog mutation, stock adjustment, staff/payroll administration, membership/security administration, or system-admin operations unless a separately reviewed narrow workflow explicitly grants an action.
- **App admin:** only the system account/activation RPCs that explicitly check app_admins; this does not grant owner/manager/cashier membership in any shop.
- **Non-member, inactive membership, blocked account, expired account:** deny protected store operations regardless of a locally cached role.

### Administrator bootstrap and last-admin recovery

No authenticated self-promotion, client-callable add-admin RPC, or app-based last-admin recovery is authorized. The documented break-glass path remains operator-controlled: verify the provider/organization owner, dual approval, freeze routine changes, perform a reviewed one-time repair through trusted provider administration, verify MFA and negative access cases, preserve an external immutable audit record, remove temporary elevation, and verify a second recovery operator. This is a runbook, not an implemented feature.

### Remaining evidence gates

The role matrix SQL and authorization inventory are authored but not executed. The complete mapping of every SECURITY DEFINER RPC, direct PostgREST table write, RLS policy, storage policy, Edge Function, and background job to owner/manager/cashier/app-admin permissions remains open. Phase 15 cannot be marked closed until this inventory is reviewed against the final isolated schema and direct-RPC/direct-table negative tests pass for member and non-member identities, active/inactive roles, and blocked/expired accounts. No role grants or production admin memberships were changed in F14-88.
