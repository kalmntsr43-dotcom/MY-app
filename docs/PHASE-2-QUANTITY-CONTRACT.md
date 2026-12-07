# Phase 2 — Quantity and weight-pricing contract

- Status: Implemented in the local Dexie domain; active legacy UI integration and PostgreSQL implementation remain pending.
- Branch: development/yer-only-greenfield
- Purpose: prevent fractional stock errors and incorrect financial totals for piece, carton, kg, half-kg and quarter-kg sales.

## 1. Confirmed current gaps

- The active legacy UI supports piece, carton, kg, half-kg and quarter-kg sale modes.
- Its product model stores separate YER prices for piece/carton/kg/half-kg/quarter-kg and a units-per-carton conversion factor.
- The domain model now uses base stock units `piece | gram`; sale and purchase lines store entered quantity/unit and normalized base quantity, with carton conversion snapshots.
- Domain stock-changing operations currently require safe-integer quantities. Removing that check or passing fractional kg values would create inconsistent stock and costing behavior.
- The newer QuickSaleScreen can select piece, gram, kilogram or carton, but its conversion helper does not yet cover half-kg and quarter-kg or all cross-unit cases. It is not safe to treat that helper as the final quantity contract.

## 2. Canonical stock representation

Use integer base quantities:

- Countable products: `piece` as the base unit.
- Weight products: `gram` as the base unit.
- Carton is a sale/purchase presentation unit only. Convert it to pieces using a validated positive integer `unitsPerCarton`.
- Kilogram, half-kilogram and quarter-kilogram are presentation units only. Convert them to 1000, 500 and 250 grams respectively.
- Never store fractional stock quantities or use floating-point kg values in stock ledgers.
- A product must have one declared stock kind/base unit. Do not silently reinterpret existing kilogram stock as grams.

## 3. Legacy quantity and cost mapping findings

The active legacy UI currently uses a different representation:

- For ordinary products, `stockUnits` is a piece count and `unitCostYer` is cost per piece.
- For products with `weightEnabled`, `stockUnits` behaves as kilograms: kg sale removes 1, half-kg removes 0.5 and quarter-kg removes 0.25.
- For weight-enabled products, `unitCostYer` is used as a per-kilogram cost, not a per-gram cost.
- Sale prices may be configured separately for kg, half-kg and quarter-kg, so the half/quarter prices are not always mathematically equal to a fraction of the kg price.

Therefore, the migration mapping must be explicit:

- ordinary product: legacy stock quantity remains piece count; legacy unit cost remains per piece;
- weight-enabled product: legacy kg quantity × 1000 becomes integer grams; preserve the old per-kg cost basis as per-kg metadata;
- preserve configured kg/half-kg/quarter-kg selling prices exactly; do not recalculate them from the kg price;
- preserve original legacy quantity, unit, cost basis and price fields in migration metadata.

A weight product's cost cannot be represented safely as an integer cost-per-gram when the per-kg cost is not divisible by 1000. The domain contract must retain an explicit cost basis (for example `lastKnownCostPerKg` for weight products and `lastKnownCostPerPiece` for countable products), or rely on stock-value allocation while stock is positive. Do not reuse the existing generic `lastKnownCost` as a per-gram amount without changing its type/meaning and every consuming operation.

## 4. Line-level quantity data

Each posted sale/purchase/return/damage/count line must preserve:

- entered quantity (integer count of the selected presentation unit);
- entered unit (piece, carton, gram, kilogram, half-kilogram or quarter-kilogram as applicable);
- normalized integer base quantity (pieces or grams);
- the product's conversion factor snapshot when carton conversion is used;
- unit price basis and the final integer YER line amount;
- cost snapshot and whether cost was known at posting time.

The normalized base quantity is authoritative for stock movement. The entered quantity/unit are retained for receipt display and audit.

## 5. Integer-safe pricing and costing

- All money values remain integer Yemeni rials (ر.ي).
- For package modes with an explicit configured price (piece/carton/kg/half-kg/quarter-kg), use that exact price for the selected mode.
- For arbitrary gram quantities, use the configured per-kg price and a documented integer rounding rule.
- Perform multiplication/division with safe-integer checks or BigInt intermediate arithmetic. Reject values that cannot be represented safely.
- For weighted-average cost, allocate integer stock value to the normalized base quantity with deterministic remainder handling. Historical sale lines keep their cost snapshot; never recompute old profit from today's average cost.
- Discount allocation must sum exactly to the invoice discount; line totals must sum exactly to the invoice total.

## 6. Required regression tests before enabling the model

1. 1 piece and multiple pieces.
2. 1 carton and 2 cartons using a validated conversion factor.
3. 250 g, 500 g, 750 g and 1000 g.
4. Mixed piece and weight products in one sale.
5. Exact rounding for fractional per-kg pricing.
6. Returns using the original normalized base quantity and original line price/cost snapshots.
7. Damage and stock count in base units.
8. Zero/negative conversion factors, unsupported unit combinations, unsafe integer overflow and malformed legacy values are rejected.
9. Reconciliation: opening stock + purchases + returns - sales - purchase returns - damage +/- count adjustments = closing stock.

## 7. Greenfield implementation rules

- The owner confirmed there are no subscribers or customer-owned production records. No legacy stock migration is required for the new domain model.
- Use clean, clearly identified development fixtures; do not reinterpret legacy demo quantities as grams or pieces.
- Start the new domain database with a new versioned schema. Unsupported or ambiguous unit metadata must be rejected, not guessed.
- Before enabling the new domain model in the active application, reconcile all opening stock and values from deliberately created test fixtures.
- Preserve source-control rollback until the replacement is accepted; this is engineering rollback, not customer-data migration.

## 8. Implementation order

1. Add pure unit conversion and integer pricing helpers with tests.
2. Add explicit unit/base-quantity fields to domain line types and update every stock-changing operation.
3. Update QuickSaleScreen and purchase/return/count flows to pass normalized quantities.
4. Add a versioned Dexie migration and a legacy-data classification report.
5. Connect the active legacy UI only after the new model passes tests and a safe mapping exists.
6. Implement equivalent PostgreSQL constraints and atomic server commands during the later database phase.

## 9. Current implementation status

- `src/domain/quantity.ts` provides pure helpers for piece/carton conversion, gram/kg/half-kg/quarter-kg normalization, integer YER line totals, per-kilogram rounding and proportional stock-cost allocation.
- Sale and purchase line types now retain entered quantity/unit and normalized base quantity; carton conversion snapshots are stored on the transaction line.
- Domain sale and purchase operations use normalized integer stock quantities, preserve the selected unit and validate integer YER totals.
- Sale stock cost is allocated proportionally from known stock value; any quantity beyond known stock uses the explicit per-kilogram fallback basis for weight products.
- Duplicate product lines in a sale are aggregated for stock deduction while preserving each line's entered unit, price, discount, cost and receipt order.
- Sale and purchase returns aggregate repeated source invoice lines and allocate cumulative amounts/costs across partial returns.
- Damage uses canonical stock units and allocates cost from known stock; a regression test covers weight-product damage.
- Regression tests cover piece/carton/weight conversion, partial returns, integer pricing, duplicate operations, and stock/cost validation.
- A domain-level `recordStockCount` operation now reconciles actual counts in canonical base units and records stock movement, valuation impact, idempotency and audit history. The active UI connection and server-side PostgreSQL equivalent remain to be completed and tested.

## 10. Explicitly not done

- The active legacy screen is not yet wired to these domain operations.
- No Supabase/PostgreSQL schema or migration has been created or applied.
- No real multi-device, server concurrency, tenant-isolation or offline-sync test has been run.
- The proposed cost basis and all return/count/damage behavior still require integration-level acceptance against the final database model.
