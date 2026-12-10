# Phase 16 — Final Commercial Readiness Audit

**F16-01 status: SOURCE-LEVEL COMMERCIAL JOURNEY AUDIT COMPLETE / SAFE UI REMEDIATION APPLIED / RELEASE NOT APPROVED.**

Baseline reviewed: `a084c11e494697b5176d4289bc9bb91f35dc7cf5` on `feature/phase-14-f14-79-employee-server-sync-2026-12-10`.

This is a source inspection and preparation record. It is not a live product acceptance, production database certification, or proof that the user journey works on a real device. No SQL, tests, build, lint, browser/device run, production database action, merge, or Vercel deployment was performed for F16-01.

## 1. Executive disposition

The application has the main merchant workflow surfaces in place: authentication, first-store setup, products, purchases, inventory, quick sale, returns, customer/supplier debts, cash/expenses/day close, reports, settings and an app-admin screen. Local-first persistence, an Outbox/sync worker, snapshot hydration, operation-intent recovery and two backup formats are also present in the source.

However, the app is **not yet commercially launch-ready**. The main blockers are not missing screen shells; they are unverified operational continuity and security boundaries:

1. Cold-start account access is cloud-verified. When offline, the app must not bypass the subscription/entitlement gate; the current user-facing failure message did not clearly explain this. F16-01 improves that message without weakening the gate.
2. Once the workspace is open, sync work is paused while offline and resumes on connectivity/visibility/periodic wake-up. This does not prove every operation is safe offline or that every operation family is supported by the sync worker.
3. A new device needs remote membership and snapshot access. Offline first-run draft persistence is not equivalent to a completed, cloud-linked shop.
4. Backup/restore code has substantial integrity protections, but real browser download/import behavior, large-file memory pressure, restore recovery and cross-device relink remain unverified.
5. The Reports screen has no dedicated CSV/export/download action identified in the reviewed screen source. The full-device and portable JSON backup are not substitutes for a merchant-friendly report export.
6. Phase 14 employee cloud sync and variant update/archive CAS remain intentionally incomplete and guarded. Phase 15 still requires catalog/RLS/storage and independent identity tests. Those are release blockers for the affected capabilities.

## 2. Merchant journey status

| Journey step | Source-level status | Readiness decision / remaining gate |
|---|---|---|
| Sign up / sign in | Implemented in `AuthScreen`: email/password, anonymous trial entry, input validation and Arabic common-error mapping. | Verify email-confirmation settings, anonymous-user conversion/ownership, rate limits, password recovery and duplicate account behavior in isolated auth tests. |
| Trial / subscription access | `App.tsx` checks authenticated session and calls `getAppAccess`; expired/blocked states and activation-code redemption are surfaced. | Keep fail-closed. Verify trial start/expiry, blocked accounts, code replay/limits, timezone edges and account conversion. Offline cold start remains unavailable until entitlement can be safely verified. |
| Create first shop | `FirstRunWizard` persists an idempotent setup draft, validates name/opening cash and calls `completeFirstRun`; initial inventory/debts are empty. | Verify interrupted creation, retry with same identity/key, pending cloud link, and no duplicate opening cash or store. UI copy must distinguish saved draft, local completion and cloud linkage. |
| Switch / add shops | Workspace selects among available local/remote memberships; Settings has a local add-shop path. | Audit whether locally added shops are intentionally local-only or must be linked to a cloud owner. Do not present a local-only shop as multi-device/cloud-ready until a secure linking flow exists. |
| Product catalog | Product screen and catalog sync/conflict flow exist; search/barcode lookup and product variants are present. | Verify create/edit/archive, barcode uniqueness, image/variant edge cases, role restrictions and outbox replay. Variant update/archive CAS remains guarded; do not release those actions as cross-device safe. |
| Purchases / suppliers | Purchase screen and supplier debt/payment paths exist. | Verify stock/cost/cash/debt reconciliation, supplier payment permissions, and replay/concurrent purchases on an isolated database. |
| Inventory / stock count | Inventory screen, damage and stock-count operations exist. | Verify negative-stock prevention, unit conversions, variant identity, concurrent stock adjustments and report parity. |
| Quick sale | POS screen, cart helpers, barcode lookup, suspended carts, cash/credit and receipt workflow exist. | Highest-priority device acceptance: rapid touch flow, duplicate taps, scanner input, suspended cart recovery, printer output, stock boundary, cash/debt atomicity and lost-response replay. |
| Returns / cancellations | Returns screen and sale/purchase cancellation paths exist. | Verify original-document linkage, quantity/value reversal, append-only ledgers, permissions and repeated request behavior. |
| Customer / supplier debts | Debt screen, payment allocations and pending-operation recovery are present. | Verify partial payments, allocation totals, customer-vs-supplier permission split, same-party/store references and concurrent payment rejection. |
| Cash / expenses / withdrawals | Cash screen uses local ledgers and durable operation intents for selected actions. | Verify no-negative-cash rules, duplicate submission, pending intent recovery and cash movement reconciliation. |
| Day close | Cash screen calls `closeDay` and displays the current-day close record. | Verify local date boundary for Yemen, repeated close, actual-vs-expected cash, correction policy and server replication. Server day-close RPC is membership-gated in source; cashier scope remains an explicit Phase 15 review item. |
| Reports | Reports screen builds period/custom-range report cards, product quantities and category profitability; unknown costs are warned. | Add/decide a user-facing report export/print path. Verify every figure against ledgers, returns, opening balances and day close. No dedicated CSV/download action was found in the reviewed screen source. |
| Backup / restore | Settings exposes same-device recovery JSON and portable offline JSON, with validation/preview/confirmation; portable restore intentionally leaves sync disabled. | See section 4. Must perform actual export/import/restore drills on representative Android and desktop browsers before launch. |
| App administration | Admin screen calls app-admin RPCs for account list, activation codes and block/unblock. | Verify direct RPC denial for non-admins and ensure app-admin does not imply store membership. No client-only admin check is security authority. |

## 3. Offline and connectivity behavior

### What the source currently supports
- Local data is stored in Dexie; the workspace's sync loop checks `navigator.onLine` and skips push/pull while offline.
- When connectivity returns, the worker is triggered by the `online` event; it also runs on visible-tab wake-up and a periodic interval.
- The sync flow pushes local Outbox events before pulling remote changes and keeps local data/outbox intact when sync errors occur.
- First-run form values are persisted as a local draft with stable store/event identity so the user can retry after interruption.
- Pending operation intents are surfaced in the sale/debt/cash workflows for recovery.

### Boundaries that must remain explicit
- `App.tsx` performs account entitlement verification before mounting the merchant workspace. A cold start without network can therefore stop before the local workspace is reached. This is intentional fail-closed behavior until a secure cached-entitlement design is reviewed; do not bypass it as a quick offline fix.
- An open workspace may continue local work, but that does not prove every business event has an implemented cloud handler. Unsupported events must remain visibly pending/blocked, never silently treated as synchronized.
- A new device cannot safely infer membership from a local backup. Portable restore explicitly suspends synchronization pending a separate secure relink flow.
- The browser's online flag is only a connectivity hint, not proof that Supabase is reachable or that an event was accepted.
- UI must distinguish: **محفوظ على هذا الجهاز**, **بانتظار المزامنة**, **متزامن**, and **تعارض يحتاج مراجعة**. Never use a generic success message for a locally committed but cloud-pending event.

## 4. Backup, export and restore audit

### Existing mechanisms
1. **Same-device recovery backup**: captures all device shops and recovery/sync state; validation occurs before restore; restore is designed as a transaction and the UI warns that data for every local shop on the device will be replaced.
2. **Portable offline backup**: intended for moving shop data to another device; excludes device identity and sync markers; portable restore leaves sync disabled until an independent secure cloud relink is completed.
3. The Settings screen requests persistent browser storage when supported and shows a backup reminder based on the last same-device backup timestamp.
4. Earlier backup integrity work documents cross-store ownership checks, reference validation, payment-allocation reconciliation, pre-clear validation and transactional restore. That work still needs final verification against the current branch and real browsers.

### Required final drills
- Export a full same-device backup containing multiple shops, pending outbox events, pending operation intents, suspended carts, stock/cash/debt ledgers and settings.
- Re-import into a disposable browser profile and reconcile record counts, balances, identity keys and event states.
- Test malformed, truncated, empty, oversized, wrong-version and cross-store-corrupt JSON; prove no live data is cleared before full validation.
- Test browser download behavior and file picker behavior on Android Chrome and desktop browsers; verify that object URLs are released and that files are actually saved.
- Portable restore on a second device must remain sync-disabled until cloud identity and store ownership are re-established. Verify that relink cannot duplicate sales, purchases, stock, debts or cash movements.
- Document backup frequency, off-device storage, retention, confidentiality and the merchant's restore responsibility in plain Arabic.

**Important:** a downloaded JSON file may contain commercially sensitive shop and customer information. The UI/help text should warn users to store it privately and not share it in messaging groups.

## 5. Safe application-level remediation applied in F16-01

Updated `src/App.tsx` error presentation for account/session/activation verification:
- Network/offline failures now explain that the app cannot verify entitlement while disconnected, direct the merchant to reconnect and retry, and explicitly warn not to clear browser storage.
- Other verification failures now use a stable Arabic support message rather than exposing raw backend error text.
- No entitlement condition was relaxed; no offline bypass or cached subscription grant was introduced.

This is a presentation-layer clarification only. It does not make cold-start offline access available.

## 6. Phase 14 and Phase 15 release dependencies

### Phase 14 — NOT VERIFIED / RELEASE HOLD
- Employee/payroll cloud sync remains design-only. Server tables/RPCs, mapping allow-list, durable receipts, Outbox dispatch, snapshot/feed hydration and role-filtered payloads must ship as one coordinated slice.
- Product-variant update/archive CAS remains design-only. Expected revision, server receipt/hash, stale-write conflict and replay handling are not implemented; client zero-RPC guard remains mandatory.
- Two-session financial concurrency harness and interruption/recovery tests remain authored but unexecuted.
- Final relink/snapshot/outbox recovery must prove no duplicated financial, stock or debt movements across devices.

### Phase 15 — NOT VERIFIED / RELEASE HOLD
- Source-level RPC classification and catalog preflight are prepared.
- Final-schema inspection still needs to enumerate every callable overload, effective grants, SECURITY DEFINER owner/search_path, RLS/FORCE RLS, policies, storage buckets/policies, views and default privileges.
- Direct tests are still required for owner, manager, cashier, non-member, suspended, blocked, expired, app-admin and non-app-admin identities.
- Explicitly decide and test cashier access to day-close and snapshot/feed projections; app-admin must not imply store membership.
- Last-admin recovery remains operator-controlled and needs a rehearsed, audited recovery record.

## 7. F16-02 — final deferred launch checklist

### Product and merchant journey
- [ ] Complete one end-to-end merchant day on a clean account with real empty data: sign-up → shop setup → products → purchase → sale → credit sale → partial collection → return → expense → day close → reports.
- [ ] Repeat with cashier and manager roles; prove each action is visible/hidden appropriately and server authorization independently agrees.
- [ ] Test a real Yemeni Android phone, low-end performance, intermittent 2G/3G/Wi-Fi, screen rotation, browser refresh and storage pressure.
- [ ] Test Bluetooth barcode scanner, phone camera barcode flow and receipt printer if those are launch claims.
- [ ] Verify all money remains integer YER and report profit/cash/debt/stock totals reconcile with underlying ledgers.
- [ ] Decide and implement report export/print if required for the commercial offer.
- [ ] Review all Arabic copy, empty states, validation errors, confirmation dialogs, pending-sync indicators and support instructions.

### Data safety and synchronization
- [ ] Run all code tests, lint, TypeScript and production build on the release candidate.
- [ ] Run backup/restore drills and corruption/no-partial-restore tests.
- [ ] Run isolated database migration replay, catalog/RLS/storage/role tests for Phase 15.
- [ ] Run Phase 14 concurrency, idempotency, interruption, snapshot, feed, multi-device and relink tests.
- [ ] Verify employee and variant capabilities are either fully implemented and tested or explicitly excluded/disabled in the commercial product.
- [ ] Verify no unsupported outbox event is silently acknowledged and no failed event is rewritten under a new identity.

### Release and operations
- [ ] Confirm production environment variables, auth redirect URLs, email confirmation/password recovery, rate limits and admin recovery process.
- [ ] Confirm backup/restore and incident-response runbooks, monitoring, support contact and release rollback procedure.
- [ ] Review subscription terms, trial wording, price, renewal/expiry behavior and activation-code handling.
- [ ] Review privacy notice and handling of shop/customer backup files.
- [ ] Obtain explicit approval before merge to master and Vercel deployment; preserve a known-good rollback commit.

## 8. F16-01 completion statement

F16-01 is complete as a **source-level readiness audit and safe UI messaging improvement**. It is not a declaration of commercial readiness. The main workflow screens and local backup facilities exist, but offline cold-start, real-device acceptance, report export decision, backup drills, Phase 14 sync/concurrency gates and Phase 15 authorization tests remain open.

No SQL or tests were executed, no build/lint was run, no database or migration was modified, no Phase 14 safety guard was lifted, and no merge or deployment occurred.
