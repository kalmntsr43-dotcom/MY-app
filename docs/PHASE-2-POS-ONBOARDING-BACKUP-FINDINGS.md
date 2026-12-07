# Phase 2 — POS, onboarding, backup and security findings (inspection pass 2)

- Date: 2026-12-07
- Branch: development/yer-only-greenfield
- Status: findings recorded; remediation not yet applied.
- Database rebuild remains deferred to Phase 9.

## 1. First-run and demo data

Verified in `src/DaftarAlMahallMobile.tsx`:
- With no `daftar_al_mahall_yer_v2_data` key, the app loads pre-filled products, customers, a supplier bill and invoice.
- The sample records use realistic shop names and balances. The active UI does not show a demo-mode marker in the data model.
- A malformed saved JSON payload also falls back to the same sample records.

Decision required for implementation: first-run should clearly distinguish demo data from the owner's actual records. Recommended direction is a clean first-run shop with an optional, explicitly labelled demo mode. This is a UX/product change, so do not silently alter the existing behavior without the dedicated implementation and tests.

## 2. Local owner/cashier PIN is not security enforcement

Verified:
- The active session stores owner and cashier PIN values in browser localStorage.
- The default owner PIN is `1234`; cashier PIN defaults to `0000`.
- The active app role is forced to `cashier` when session state is restored, and role switching is handled in the browser.
- Cashier permissions are also read from browser session state.

Impact:
- These controls can improve ordinary in-app navigation, but they are not a secure authorization boundary against a technically capable user or modified browser state.
- They must not be described as account-level security or relied on to protect financial operations.
- A trusted owner/manager/cashier permission model belongs in the later authentication/security/database work.

## 3. POS calculation and inventory risks

Verified:
- The active cart supports multiple cart arrays, product sale modes and separate configured prices for carton, kg, half-kg and quarter-kg.
- Cart summary calculates stock cost using `unitCostYer × stock multiplier`.
- Weight stock in the active UI uses fractional kilogram-like values (1, 0.5, 0.25), while the domain layer uses integer grams.
- The active UI's package prices can differ from mathematical fractions of the kilogram price, so configured package prices must be preserved exactly.
- The top-bar quick-sell handler performs its own stock availability check and directly decrements product stock in UI state, separate from the domain transaction path.

Impact:
- There are multiple calculation/write paths in the same POS experience. Every quick-sell and regular checkout path must be traced and reconciled before the domain service becomes canonical.
- Do not connect this UI to a different quantity model until stock normalization, cost allocation, package pricing and return snapshots are covered by end-to-end tests.

## 4. Backup import validation boundary

Verified:
- Backup export writes schema version 2 and exports the active localStorage data model.
- Import validates top-level app/schema version, product/customer arrays and IDs, some monetary values, and the shape/IDs of supplier bills, expenses and invoices.
- Supplier bills, expenses and invoice rows receive less detailed field validation than products and customers.
- Imported data is written to localStorage and React state after these checks.

Impact:
- Schema versioning is a good start, but current import validation is not yet a full integrity validator for every nested invoice line, totals, dates, void flags, debt movements, or cross-record references.
- Before treating backup/restore as a production safety feature, add full schema validation and a round-trip test with malformed nested records and boundary values.
- Keep backups separate from the later canonical database backup strategy.

## 5. Onboarding/access boundary

Verified:
- The outer `App.tsx` gate requires a record in Supabase `app_access` before rendering the shop app.
- The gate is based on a generated browser device ID and the browser calculates elapsed trial days.
- Inside the shop app, trial/subscription entry and local PIN/session flows are separate client-side state.

Impact:
- The current gate should be considered device/trial access control only, not identity, subscription billing enforcement, shop ownership, or tenant isolation.
- Do not make claims about secure subscriptions or multi-user account control until the later security and database work.

## 6. Prioritized Phase 2 remediation backlog

P0 — before active workflow integration:
1. Choose a single canonical business-rule implementation for POS calculations and stock changes.
2. Remove direct stock mutation from quick-sell UI and route it through the same command path as checkout, after appropriate tests.
3. Define an explicit demo/empty-first-run behavior and ensure demo fixtures cannot be mistaken for real records.
4. Define the active UI to domain quantity mapping for piece/carton and kg/half-kg/quarter-kg.

P1 — before calling the active workflows dependable:
5. Add comprehensive nested backup schema validation and export/import round-trip tests.
6. Reconcile invoice totals, discount allocation, cash paid, credit due, cost and profit across all POS modes.
7. Trace customer debt and supplier balance updates against their movement history.
8. Trace cancellation and return paths and ensure the UI does not simply void a document without reversing every related effect.
9. Define visible recovery/error states for failed or interrupted local writes.

P2 — carried into later phases:
10. Replace browser PINs/client role flags with trusted user identity and server-enforced roles.
11. Implement server-authoritative multi-device consistency and offline sync.
12. Design the final database in Phase 9, not in this phase.

## 7. Changes made

Only this inspection report was added. No application source behavior, Supabase database, access policy, production deployment or master branch was changed.
