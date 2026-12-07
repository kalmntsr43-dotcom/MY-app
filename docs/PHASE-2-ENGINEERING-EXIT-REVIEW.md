# Phase 2 — Engineering and Active-Workflow Exit Review

Date: 2026-12-07
Branch: `development/yer-only-greenfield`

## Scope

This review audits the active application path and the existing transactional domain layer. It does not silently replace the active UI storage engine or migrate live data. The application is intended for multiple retail and wholesale activities, not groceries alone.

## Work completed in this phase

- Hardened idempotent replay checks for sale, purchase, expense, opening cash, payments, returns, damage, stock counts, withdrawals, and invoice cancellations.
- Sale and purchase replay now compare normalized entered units against the current product unit when the request omits an explicit unit.
- Sale, purchase, and expense replay now reject a different explicitly supplied date.
- Sale, purchase, and expense replay now verify the operation type before restoring the referenced record.
- Added regression coverage for conflicting sale/purchase/expense dates and differing sale/purchase units.
- Backup validation now checks the schema envelope, table presence, row shape, required IDs, duplicate IDs, and important foreign-key/store ownership relationships for sales, purchases, debts, payments, payment allocations, returns, damage, stock movements/counts, and suspended carts.
- Added a regression test that rejects a backup containing a missing product reference before import can replace existing data.
- Report output explicitly exposes current outstanding customer/supplier debt while retaining legacy fields for compatibility.
- Existing domain tests cover weighted quantities in grams, carton conversion, returns, cancellation, debt allocation, inventory reconciliation, and cash/profit snapshots.

## Active application path — verified findings

The running app is loaded from `src/DaftarAlMahallMobile.tsx`; `src/App.tsx` does not currently route the user through the newer Dexie domain POS screen.

The active commercial data is persisted under the browser localStorage key `daftar_al_mahall_yer_v2_data`. The Dexie transactional domain layer is not yet the active persistence path. Supabase is currently used by the access gate; this review found no basis to claim that shop transactions are already stored centrally in Supabase.

The current first-run loader returns populated sample products, customers, supplier bills, and invoices when no saved data exists. Those records can look like real shop records unless demo mode is clearly identified. This must be corrected before public onboarding.

### Critical workflow gaps found

1. **Sales / POS:** both `handleCompleteSale` and `handleTopBarQuickSell` update React state collections separately. They do not execute the full sale through one atomic domain transaction or attach a durable idempotency key. A failure between updates can leave stock and invoices inconsistent.
2. **Customer debt collection:** the active legacy debt flow updates customer balances and debt movement history, but does not create the corresponding canonical cash-ledger movement.
3. **Supplier invoices:** the active supplier bill form stores financial totals and balances only; it does not record purchased product lines or increase inventory.
4. **Expenses and owner withdrawals:** the active UI records both as legacy expense entries; it does not post them through the canonical cash ledger. The domain layer correctly distinguishes withdrawal from operating expense, but the active UI is not using it.
5. **Product model mismatch:** active UI products use piece/carton and kg/half/quarter fields, while the domain model uses canonical pieces or integer grams with conversion snapshots. A deliberate adapter is required; cost semantics must be confirmed before mapping `unitCostYer` to stock value.
6. **Access control:** the active PIN and role state are browser-side controls, not server-enforced authentication or authorization. The current access gate must not be described as production-grade identity or subscription enforcement.
7. **Demo / empty state:** initial sample data must be explicitly labelled as demo data or removed from first-run commercial records; real shop onboarding must begin with clean data.

## Allocation to the remaining approved stages

- Stage 3: navigation clarity, first-run experience, clear empty/demo states, and mobile/desktop usability.
- Stage 4: replace active sale handlers with an atomic POS workflow; preserve wallet/channel information and cash/credit split.
- Stage 5: product/inventory adapter for piece, carton, weight, size, colour, serial number, and other activity-specific variants.
- Stage 6: supplier purchase lines, supplier balances, and stock receipt in one transaction.
- Stage 7: canonical debt collection, cash ledger, operating expenses versus owner withdrawals, and report semantics.
- Stage 8: server-enforced roles, account security, trial/subscription authority.
- Stage 9: final multi-store database and controlled migration from the current browser storage path.

These are explicit findings, not claims that the active UI workflows have already been repaired.

## Verification gate

The last previously completed Quality checks run was run 352 on commit `460771cc4de94722d168528a7556ebe8a151a1f9`. A new Quality checks run (run 359) was started for the current backup-validation changes. Phase 2 must not be marked closed until that run completes successfully and any failures are fixed and re-run.

No merge to `master` and no production deployment are part of this phase.
