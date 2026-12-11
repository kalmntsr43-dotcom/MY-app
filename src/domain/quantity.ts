export type StockBaseUnit = "piece" | "gram";

export type SaleQuantityUnit =
  | "piece"
  | "carton"
  | "gram"
  | "kilogram"
  | "half_kilogram"
  | "quarter_kilogram";

function assertPositiveSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive safe integer`);
  }
}

function assertNonNegativeSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`);
  }
}

/**
 * Converts a user-entered sale quantity into the product's canonical stock unit.
 * Countable stock is stored as pieces; weight stock is stored as grams.
 */
export function normalizeStockQuantity(
  quantity: number,
  enteredUnit: SaleQuantityUnit,
  stockUnit: StockBaseUnit,
  unitsPerCarton?: number,
): number {
  assertPositiveSafeInteger(quantity, "Quantity");

  let multiplier: number;
  if (stockUnit === "piece") {
    if (enteredUnit === "piece") multiplier = 1;
    else if (enteredUnit === "carton") {
      assertPositiveSafeInteger(unitsPerCarton ?? 0, "Units per carton");
      multiplier = unitsPerCarton!;
    } else {
      throw new Error("Weight units cannot be used for piece-based stock");
    }
  } else {
    if (enteredUnit === "gram") multiplier = 1;
    else if (enteredUnit === "kilogram") multiplier = 1000;
    else if (enteredUnit === "half_kilogram") multiplier = 500;
    else if (enteredUnit === "quarter_kilogram") multiplier = 250;
    else {
      throw new Error("Piece and carton units cannot be used for weight-based stock");
    }
  }

  const normalized = quantity * multiplier;
  if (!Number.isSafeInteger(normalized) || normalized <= 0) {
    throw new Error("Normalized stock quantity exceeds the supported range");
  }
  return normalized;
}

/** Calculates a package-priced line using integer YER values. */
export function calculatePackageLineTotal(quantity: number, unitPriceYer: number): number {
  assertPositiveSafeInteger(quantity, "Quantity");
  assertNonNegativeSafeInteger(unitPriceYer, "Unit price");
  const total = quantity * unitPriceYer;
  if (!Number.isSafeInteger(total)) throw new Error("Line total exceeds the supported range");
  return total;
}

/**
 * Calculates an arbitrary gram quantity from an integer YER-per-kilogram price.
 * Rounds half up to the nearest whole Yemeni rial.
 */
export function calculatePerKilogramLineTotal(
  quantityGrams: number,
  pricePerKilogramYer: number,
): number {
  assertPositiveSafeInteger(quantityGrams, "Quantity in grams");
  assertNonNegativeSafeInteger(pricePerKilogramYer, "Price per kilogram");
  const numerator = BigInt(quantityGrams) * BigInt(pricePerKilogramYer);
  const rounded = (numerator + 500n) / 1000n;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Line total exceeds the supported range");
  }
  return Number(rounded);
}

/**
 * Allocates the proportional cost of sold base units from an integer stock value.
 * The final remaining units receive any rounding remainder, so total allocated
 * cost can never exceed the original stock value.
 */
export function allocateStockCost(
  stockValueYer: number,
  stockQuantity: number,
  allocatedQuantity: number,
): number {
  assertNonNegativeSafeInteger(stockValueYer, "Stock value");
  assertPositiveSafeInteger(stockQuantity, "Stock quantity");
  assertPositiveSafeInteger(allocatedQuantity, "Allocated quantity");
  if (allocatedQuantity > stockQuantity) {
    throw new Error("Allocated quantity cannot exceed available stock quantity");
  }
  if (allocatedQuantity === stockQuantity) return stockValueYer;
  const allocated = (BigInt(stockValueYer) * BigInt(allocatedQuantity)) / BigInt(stockQuantity);
  return Number(allocated);
}


/**
 * Converts a purchase unit cost into the product's fallback cost basis:
 * per piece for piece stock, or per kilogram for gram stock. For a gram-entered
 * purchase line, unitCostYer is deliberately still the per-kilogram price.
 * The actual purchase line total remains authoritative for stock value.
 */
export function calculateLastKnownCost(
  unitCostYer: number,
  enteredUnit: SaleQuantityUnit,
  stockUnit: StockBaseUnit,
  unitsPerCarton = 1,
): number {
  assertNonNegativeSafeInteger(unitCostYer, "Unit cost");

  let result: bigint;
  if (stockUnit === "piece") {
    if (enteredUnit === "piece") result = BigInt(unitCostYer);
    else if (enteredUnit === "carton") {
      assertPositiveSafeInteger(unitsPerCarton, "Units per carton");
      result = (BigInt(unitCostYer) * 2n + BigInt(unitsPerCarton)) / (2n * BigInt(unitsPerCarton));
    } else {
      throw new Error("Weight units cannot be used for piece-based purchase costs");
    }
  } else {
    if (enteredUnit === "gram") result = BigInt(unitCostYer);
    else if (enteredUnit === "kilogram") result = BigInt(unitCostYer);
    else if (enteredUnit === "half_kilogram") result = BigInt(unitCostYer) * 2n;
    else if (enteredUnit === "quarter_kilogram") result = BigInt(unitCostYer) * 4n;
    else throw new Error("Piece and carton units cannot be used for weight-based purchase costs");
  }

  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Last known cost exceeds the supported range");
  }
  return Number(result);
}
