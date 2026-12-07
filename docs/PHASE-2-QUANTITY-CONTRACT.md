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

## 7. Migration rules

- Do not rewrite existing product quantities until each product's current unit and conversion factor have been classified.
- Do not assume a stored quantity is grams just because the item is sold by weight.
- Snapshot the old data before conversion and retain the original value/unit in migration metadata.
- If a product's old unit cannot be identified confidently, mark it for manual review instead of guessing.
- Run a dry-run reconciliation per store before applying any migration.
- Keep this contract separate from the live Supabase schema until the user-approved database migration phase.

## 8. Implementation order

1. Add pure unit conversion and integer pricing helpers with tests.
2. Add explicit unit/base-quantity fields to domain line types and update every stock-changing operation.
3. Update QuickSaleScreen and purchase/return/count flows to pass normalized quantities.
4. Add a versioned Dexie migration and a legacy-data classification report.
5. Connect the active legacy UI only after the new model passes tests and a safe mapping exists.
6. Implement equivalent PostgreSQL constraints and atomic server commands during the later database phase.

## 9. Current implementation status

- Added `src/domain/quantity.ts` with pure helpers for piece/carton conversion, gram/kg/half-kg/quarter-kg normalization, integer YER line totals, per-kilogram rounding and proportional stock-cost allocation.
- Added `src/domain/quantity.test.ts` covering the conversion and arithmetic boundaries.
- Integrated proportional integer stock-cost allocation into the local domain sale operation.
- Fixed duplicate product lines in one sale: stock is deducted once per product, individual sale-line prices/discounts/costs are preserved, and receipt line order is retained.
- Tightened purchase validation for safe-integer quantities, unit costs, line totals, invoice totals and payment amounts.
- Added regression tests for duplicate sale lines and invalid purchase inputs.
- Sale and purchase returns now aggregate duplicate product lines from the source invoice and allocate cumulative integer amounts/costs across partial returns, preserving the original total through rounding.
- Unit normalization (including kg/half-kg/quarter-kg to grams) is integrated into the local Dexie sale and purchase operations, with line-level unit snapshots. Returns, damage and stock-count paths still require a complete end-to-end audit to confirm every path consistently uses normalized base units.

## 10. Explicitly not done

- No stock quantity values have been changed.
- No existing data has been converted.
- No database migration or SQL has been run.
- The active legacy screen is YER-only; its separate product/stock flows are still being audited for full integration with the normalized Dexie quantity model.
- This document is a design contract, not evidence that the feature is already implemented.
