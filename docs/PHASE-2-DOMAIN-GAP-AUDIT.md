# Phase 2 — Domain and transaction gap audit

- Status: Findings for implementation planning; no runtime behavior changed.
- Branch: development/phase-1-data-integrity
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

## 5. Currency decision and migration boundary

YER only is approved for the target product:
- All new amounts are integer Yemeni rials (ر.ي).
- No SAR sale/debt/expense/cash mode, exchange-rate field or conversion is allowed in the target application.
- Legacy SAR values must be isolated for archive/export and never silently converted or merged into YER balances.
- The active legacy UI still has SAR branches. Removing them is a separate controlled code change after every affected UI state, calculation, report, import/export and test has been mapped.
- The normalized domain currently has no currency discriminator on commercial amounts, which is consistent with a single-currency design, but this must be made explicit in validation, API contracts, SQL constraints and tests.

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
9. Remove legacy SAR behavior with migration-safe archive handling.
10. Run full accounting, tenant-isolation, offline, restore and end-to-end acceptance tests.

## 8. Explicitly not done

- No fractional quantity checks have been weakened.
- No active UI currency behavior has been changed yet.
- No production or Supabase SQL has been changed or executed.
- No data has been migrated or deleted.
- No changes have been merged to master or deployed.
