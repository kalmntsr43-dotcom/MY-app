# Phase 2 — Domain and transaction gap audit

- Status: Living engineering audit; updated for the YER-only greenfield branch.
- Branch: development/yer-only-greenfield
- Reviewed: active legacy UI, src/domain/types.ts, src/domain/operations.ts, Dexie schema and repository.
- Safety boundary: this audit does not execute SQL, alter Supabase, change production deployment or migrate user data.

## 1. Confirmed architecture mismatch

The active UI is src/DaftarAlMahallMobile.tsx and stores its operational state in React state/localStorage. The domain operation functions import and transact directly against the Dexie db singleton. The repository interface exists, but the operation layer does not depend on it. Therefore the repository interface is not yet a true storage adapter boundary, and swapping Dexie for a Supabase-backed implementation would not currently be possible without changing the domain operations.

Required direction:
- move transaction execution behind an application service / repository contract;
- keep business rules independent from Dexie imports;
- implement a server command adapter for authoritative writes;
- keep Dexie for cache and durable outbox, not as the production accounting authority.

## 2. Quantity precision is a release blocker

The active UI supports piece, carton, kg, half-kg and quarter-kg sale modes. The domain Product.unit includes piece, gram, kilogram and carton, but SaleLine and PurchaseLine do not explicitly identify the unit used for each line. Multiple stock-changing operations reject quantities unless Number.isSafeInteger(quantity) is true.

Affected operation paths include:
- sale creation;
- purchase creation;
- sale returns;
- purchase returns;
- damage recording.

This prevents correct representation of fractional kg quantities and leaves unit conversion ambiguous.

Required decision and implementation:
1. Choose one canonical stock unit per product. Recommended: piece for countable products and gram for weight products, with explicit product unit metadata.
2. Store stock quantities as exact integer base units where possible (e.g. grams, not floating-point kilograms).
3. Store line quantity in the same canonical base unit, or store both entered quantity/unit and normalized base quantity.
4. Calculate weight-based line totals with integer-safe arithmetic and a documented rounding rule. Prices per kg must not be multiplied by fractional floating-point kg values in authoritative accounting.
5. Update purchase, sale, return, damage, stock count and costing logic together.
6. Add tests for 250 g, 500 g, 750 g, 1 kg, carton conversions and mixed-unit carts.

Do not simply remove the integer checks or switch to JavaScript floating-point arithmetic; that would create rounding and stock reconciliation risks.

## 3. Sale and purchase transaction requirements

- Sale creation validates that cashPaid + creditPaid equals server-calculated total, and requires a customer for credit.
- Purchase creation also checks the cash/credit split, but the reviewed implementation needs consistent safe-integer/non-negative validation for cashPaid, creditPaid, line totals and aggregate total before any writes.
- All totals must be calculated from validated line inputs, not trusted from the client.
- In the future server implementation, row locking / atomic conditional stock updates are required to prevent concurrent overselling.
- Idempotency must verify that a repeated key carries the same normalized request payload; returning an existing operation without payload comparison can hide accidental key reuse.
- Cash, debt, stock and document rows must commit or roll back as one server transaction.

## 4. Costing and history checks

- The domain stores stockValue, lastKnownCost and sale-line cost snapshots, which is a useful starting point.
- Historical gross profit must use the cost snapshot assigned at posting time and must not be recomputed from today's average cost.
- Weighted-average cost needs explicit rules for negative stock, opening stock, returns, damage and stock counts.
- Unknown cost must remain unknown; avoid marking cost as known merely because a numeric default is zero.
- Return allocation must reconcile to original invoice line quantities and the remaining refundable amount.

## 5. Currency decision and greenfield rebuild boundary

The owner has confirmed that the app is pre-launch and has no subscribing shops or customer-owned production records. Therefore the target is a clean YER-only rebuild, not a legacy currency migration.

- All new amounts are integer Yemeni rials (YER), displayed as ر.ي.
- Implemented on the active screen: SAR sale/debt/expense/cash modes, exchange-rate fields, conversion helpers, internal currency transfers, SAR report totals and Saudi labels have been removed.
- Implemented: the active screen uses the new versioned YER-only localStorage key; prior demo/test data is not loaded through that key.
- Implemented: backup export/import accepts only the current explicit YER-only schema version.
- The normalized domain has no currency discriminator on commercial amounts. Enforce safe integer amounts in the domain and future database.
- Source-control backup branches remain useful for engineering rollback, but they are not a customer-data migration or archive requirement.

See `docs/PHASE-2-YER-ONLY-REBUILD-DECISION.md` and `docs/PHASE-2-YER-ONLY-UI-INVENTORY.md` for the accepted decision and removal checklist.

## 6. Identity and authorization boundary

The legacy UI's local owner/cashier PIN and role are not server authentication. The future server must derive user identity from the authenticated session and verify active store membership and role for each operation. Client-supplied storeId, role, total, balance and permission flags are untrusted.

## 7. Implementation sequence

1. Finalize canonical quantity units and integer-safe weight pricing.
2. Extract pure domain calculations from Dexie transaction code and add focused tests.
3. Define repository/service contracts that can be implemented by a server-backed adapter.
4. Implement server-side transactional SQL functions in an isolated Supabase project.
5. Implement RLS and tenant-isolation tests.
6. Connect the active POS sale flow through the service contract.
7. Connect purchases, payments/debts, expenses/cash, returns, inventory adjustments and day close.
8. Add Dexie cache/outbox and idempotent synchronization.
9. Remove all legacy SAR behavior and currency-archive compatibility code; no customer-data migration is required. (Completed on the isolated greenfield branch.)
10. Run full accounting, tenant-isolation, offline, restore and end-to-end acceptance tests.

## 8. Current implementation evidence and remaining gaps

### Implemented on the isolated greenfield branch

- YER-only UI and persistence contract: no SAR selectors, balances, conversion rates, currency transfers, or archive subsystem remain in the reviewed active UI/domain model.
- New local data key intentionally separates the YER-only development data from previous demo/test data.
- Backup import/export requires schema version 2.
- Money parsing rejects fractional and unsafe integer amounts; proportional allocation uses BigInt arithmetic to avoid precision loss.
- Sale, purchase, expense, and return paths now reject unsafe cash/customer/supplier balance arithmetic before commit.
- Weight stock uses integer grams with explicit entered-unit snapshots and per-kilogram cost basis in the Dexie domain.
- New product opening stock creates a stock movement; product edits cannot silently change stock quantity or storage unit; CSV import runs in one transaction.
- Latest verified CI before this documentation update: 13 test files, 69 tests passed, production build passed.

### Critical remaining architecture gaps

- The active application still renders `DaftarAlMahallMobile`; its business data is persisted in localStorage. The new `src/features/*` screens and Dexie domain services are not yet the active user workflows.
- Domain operations still import and transact directly against the Dexie singleton. The current Repository interface is not yet the actual storage adapter boundary.
- Supabase still serves the device-access gate through `app_access`; it is not the authoritative store for sales, purchases, inventory, customer/supplier balances, cash, or reports.
- The current device gate is not a substitute for authenticated user identity, store membership, and tenant-scoped authorization.
- Payment and payment-allocation entities are now implemented in the local Dexie domain. Payments persist a receipt record, allocate against debts oldest-first with a stable allocation order, and link the cash movement to the payment receipt. Backup schema version 2 includes both tables. Payment reversal/correction workflow and active-screen integration remain pending.
- Product creation, stock count, purchases, returns, damages and sale paths need a complete cross-operation ledger reconciliation test suite.
- Backup schema validation and export/import have unit checks but not yet a complete browser-level round-trip test.
- Offline outbox, retry, idempotent server posting, and multi-device conflict handling are not implemented.

### Safety boundary

- No production or Supabase SQL has been changed or executed.
- No production data migration is required; old local demo data is intentionally bypassed by the new key.
- No changes have been merged to master or deployed.
