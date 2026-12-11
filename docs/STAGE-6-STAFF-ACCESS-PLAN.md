# Stage 6 — Users, employees and permissions
Status: OPEN — baseline and gap audit complete; implementation not yet started.
Date: 2026-12-11. Baseline: f1f79afd335279f5916fba83d956304574125e75. Baseline quality run 48850643016 completed successfully; Stage 5 code acceptance run 48849999601 remains green. Work on master and approved Supabase project yazhaltlreodwbyeclus only; no new branch, live synthetic records, or Vercel deployment. Stage 5 hosted signing/release gates remain deferred, not silently removed.

## Reuse audit
Enumerated 50 repository branches; compared 16 relevant employee, authorization, integration, settings, backup and outbox refs with master. Inspected relevant blob inventories for seven historical refs, read current implementation and read-only live schema/policies. Do not merge an entire diverged branch based on commit counts. Compare changed behavior and tests, not just paths. This is a scoped audit, not an exhaustive diff of every file in all 50 branches or a deployed phone/Arcada audit.

| Ref | ahead / behind master | Decision |
|---|---|---|
| feature/phase-6-employee-ledger-2026-12-09 | 0 / 762 | ancestor; no remerge |
| feature/phase-5-settings-center-2026-12-09 | 0 / 795 | ancestor; no remerge |
| integration/master-development-2026-12-11 | 0 / 311 | ancestor |
| stable/phase-1-complete-2026-12-11 | 0 / 234 | ancestor |
| backup/pre-development-2026-12-07 | 0 / 1173 | ancestor |
| integration/yesterday-work-2026-12-10 | 0 / 767 | ancestor |
| integration/phase12-residual-2026-12-10 | 0 / 774 | ancestor |
| feature/phase-10-isolated-scope-2026-12-10 | 0 / 835 | ancestor |
| development/phase-1-security-2026-12-09 | 334 / 847 | diverged; inspect selectively |
| security/phase-1-hardening-2026-12-09 | 208 / 847 | diverged; inspect selectively |
| development/audit-remediation-2026-12-09 | 335 / 847 | diverged; inspect selectively |
| development/phase-10-auth | 524 / 1173 | diverged; inspect selectively |
| feature/phase-14-f14-76-employee-sync-contract-2026-12-10 | 1 / 830 | contract file present and identical |
| feature/phase-14-f14-77-employee-sync-live-contract-audit-2026-12-10 | 1 / 830 | audit file present and identical |
| feature/phase-14-f14-78-transactional-outbox-2026-12-10 | 4 / 828 | do not duplicate Stage 5 |
| feature/phase-14-f14-79-employee-server-sync-2026-12-10 | 181 / 827 | employee/role inventory: 19 identical, 4 changed, none absent |

Old employee ledger branch: 5 relevant files identical, 7 changed, none absent. Two old design documents not at their original paths on master were inspected at 9c510fcaef91f3cd5a2b68c687932b217d96464c: docs/PHASE-10-32-DATABASE-ROLE-BOUNDARY-REVIEW.md and docs/PHASE-5-SETTINGS-ROLES-UX-2026-12-09.md. They provide historical requirements, not evidence of current implementation. Cost visibility, account binding, and current role enforcement must be evaluated against current contracts. No old code copied or merged in this checkpoint.

## Confirmed existing features — retain and regression-test
- Supabase Auth and existing account access gate, owner bootstrap and active store membership. Keep entitlement/commercial subscription work separate from store authorization.
- Three existing roles owner, manager, cashier in TypeScript and live store_memberships CHECK constraint. Statuses active, invited, suspended; unique store/user membership and foreign keys to Auth and stores. RLS policies permit self/owner reads and owner-only non-owner member insert/update/delete; authenticated direct membership DML grants are present. These are existing primitives, not a complete invitation/admin lifecycle.
- Server helpers current_store_role, is_store_member, is_store_manager_or_owner require active membership/account access. Separate app-admin functions; no self-promotion or owner-to-system-admin shortcut.
- Four payroll tables employees, employee_pay_terms, employee_work_entries, employee_ledger_entries, all RLS enabled. Dedicated online owner/manager RPCs for create/status, pay terms (including idempotent version), work entry/approval, adjustments, cash movements, reversal and bundle. Authenticated direct writes revoked. Payroll not part of generic cashier-visible feed by design. Preserve local-only records; no silent historical upload.
- Existing employee UI for add/status, daily/weekly/monthly wages, approved work units, pay/advance/bonus/deduction/repayment/reversal. Preserve integer YER, accounting and transaction semantics. Employee payroll record is not a login account; suspending one must not silently imply the other until explicitly linked and designed.
- Audit_logs has actor_user_id; RLS owner/manager read, client writes revoked. Existing cash, sale, purchase, stock, return, catalog and report server restrictions and cost redaction. Existing pgTAP files 200 (2 assertions), 220 (5), 270 (2), 280 (21) plus other suites. Do not infer complete coverage from these counts.
- Stage 5 owner-only signed offline lease, queue and backup gates: reuse, no duplicate sync subsystem. Employee cloud payroll remains online-only.

## Confirmed gaps / next development
1. Authoritative session/role boundary first. ShopWorkspace selects membership store_id only, then reuses local Store.role; SettingsScreen.setRoleForStore writes an arbitrary local role to Dexie. Snapshot hydration accepts returned role and shared cache can retain privileged records after account/duty change. These are concrete client gaps, not proof of a server privilege bypass. Remove local self-role switching for linked stores; validate actual account + membership roles, reconcile role changes/revocation, scope cached data per identity and privilege, prevent privileged data surviving a cashier login or role downgrade, do not allow old queued events to be submitted under another actor. Preserve pending work and fail closed; do not blindly erase a device database. Review pending-link and offline owner lease boundaries.
2. Staff account lifecycle: reuse store_memberships/Auth; build explicit owner-only member list, invitation/acceptance, role update, suspend/reactivate, with server-validated identity and tenant. Separate employee/payroll record from login; optional explicit linking after authorization. Existing direct owner DML needs review for mutable store_id/user_id, auditing, races, owner protection and revocation; design atomic audited RPC and restrict bypass only after migration/test acceptance. No service key in frontend, no anonymous staff enumeration, no owner transfer or app-admin promotion by default.
3. Permission matrix: preserve existing owner/manager/cashier permissions unless an explicit revised policy and tests justify changes. Add stockkeeper/accountant/ordinary employee only after specifying least-privilege operation and data access; no merely cosmetic role names or blanket manager rights. Review discounts, sale price overrides, credit sales, purchasing, stock adjustments, cancellation/return, supplier/customer payments, payroll, reports, export and management. Existing cashier sale/customer collection must not regress. Verify direct RPC, table/column grants, RLS, snapshot/feed, receipt/idempotency replay and client UI. Scope sensitive cost, payroll, profit, contact and audit data.
4. Audit and actor identity: reuse audit_logs, server auth.uid, existing ledger; inspect coverage for staff membership changes, sensitive actions, cancellations, actor/device provenance and denied changes. Design minimal immutable login/session-event evidence where supported, not plaintext credentials/tokens. Provide authorized owner activity view/filter; avoid duplicate ledger.
5. Real multi-account tests: distinct isolated owner/manager/cashier/non-member/suspended/blocked identities, expanded roles once defined; verify permitted writes and rejected calls leave no ledger/mapping changes; same-browser switch and downgrade, cache and queued work isolation; concurrent membership changes/last-owner protection; invite replay/expiry, multi-store isolation, payroll and cash correctness. Test role gates through direct URL and RPC, not visual hiding only. Run all Stage 1–5 regression, lint, build, fresh database migrations and browser tests. Promote tested migrations to approved live project only after isolated pass and read-only parity/privilege verification. No live synthetic identities, no deployment.

## Engineering acceptance
Close only when the account lifecycle, authoritative per-store roles and permission matrix, cache/queue isolation, audit coverage and real distinct-user allow/deny scenarios pass; current payroll and financial behavior remain green. New role semantics and invitation/entitlement policy must be explicit; until then do not claim support for roles beyond the existing three. Physical handset and hosted release checks remain deferred. First implementation is item 1; no redundant employee tables, wage engine, audit table or synchronization architecture.


## Implementation checkpoints (Stage 6 remains open)
- a5dc2b7: remove local role mutation; use the authorized store selection. 73d15bb: verify membership roles at startup and reject identity/role-mismatched cached workspaces. Quality run 48852985265 passed validate, isolated database integration and browser-stage3.
- 7c6ee73: recheck current_store_role and session identity during workspace sync (including focus, online event and periodic polling); stop staff workspace on offline, preserve warm owner offline behavior, defer access-denied leased events without converting them to terminal conflicts. Guarded runtime calls check access around RPC and feed application; access-change tests cover actor and role mismatch. Added guard tests for before claim, before send and after response. Live read-only grant check: authenticated may execute current_store_role; anon may not.
- Limitations: this is incremental client hardening, not complete actor isolation. Guard checks do not atomically bind the network request to a fixed authentication token; old unscoped events need provenance policy, per-user cache storage/rotation and all direct cloud/employee/restaurant routes need review. Existing owner offline behavior remains; no change to commercial entitlement, store quotas, membership invitation lifecycle or live schema. Do not declare Stage 6 closed until full acceptance. New checks pending CI at authoring.
