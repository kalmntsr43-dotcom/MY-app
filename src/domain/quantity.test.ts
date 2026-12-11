import { describe, expect, it } from "vitest";
import {
  allocateStockCost,
  calculatePackageLineTotal,
  calculatePerKilogramLineTotal,
  calculateLastKnownCost,
  normalizeStockQuantity,
} from "./quantity";

describe("integer-safe stock quantity contract", () => {
  it("normalizes piece and carton quantities into pieces", () => {
    expect(normalizeStockQuantity(3, "piece", "piece")).toBe(3);
    expect(normalizeStockQuantity(2, "carton", "piece", 24)).toBe(48);
  });

  it("normalizes weight sale modes into integer grams", () => {
    expect(normalizeStockQuantity(250, "gram", "gram")).toBe(250);
    expect(normalizeStockQuantity(1, "quarter_kilogram", "gram")).toBe(250);
    expect(normalizeStockQuantity(1, "half_kilogram", "gram")).toBe(500);
    expect(normalizeStockQuantity(3, "quarter_kilogram", "gram")).toBe(750);
    expect(normalizeStockQuantity(1, "kilogram", "gram")).toBe(1000);
  });

  it("rejects mismatched stock and sale units", () => {
    expect(() => normalizeStockQuantity(1, "kilogram", "piece", 12)).toThrow();
    expect(() => normalizeStockQuantity(1, "carton", "gram")).toThrow();
    expect(() => normalizeStockQuantity(1, "piece", "gram")).toThrow();
  });

  it("rejects invalid quantities and carton conversions", () => {
    expect(() => normalizeStockQuantity(0, "piece", "piece")).toThrow();
    expect(() => normalizeStockQuantity(1.5, "kilogram", "gram")).toThrow();
    expect(() => normalizeStockQuantity(1, "carton", "piece", 0)).toThrow();
    expect(() => normalizeStockQuantity(1, "carton", "piece", 2.5)).toThrow();
    expect(() => normalizeStockQuantity(Number.MAX_SAFE_INTEGER, "kilogram", "gram")).toThrow();
  });

  it("calculates package and per-kilogram line totals in integer YER", () => {
    expect(calculatePackageLineTotal(2, 150)).toBe(300);
    expect(calculatePerKilogramLineTotal(250, 1200)).toBe(300);
    expect(calculatePerKilogramLineTotal(500, 1)).toBe(1);
    expect(calculatePerKilogramLineTotal(250, 1)).toBe(0);
  });

  it("rejects unsafe money arithmetic", () => {
    expect(() => calculatePackageLineTotal(Number.MAX_SAFE_INTEGER, 2)).toThrow();
    expect(() => calculatePerKilogramLineTotal(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toThrow();
  });

  it("converts purchase costs to the correct per-piece or per-kilogram basis", () => {
    expect(calculateLastKnownCost(1200, "kilogram", "gram")).toBe(1200);
    expect(calculateLastKnownCost(600, "half_kilogram", "gram")).toBe(1200);
    expect(calculateLastKnownCost(300, "quarter_kilogram", "gram")).toBe(1200);
    expect(calculateLastKnownCost(1200, "gram", "gram")).toBe(1200);
    expect(calculateLastKnownCost(100, "piece", "piece")).toBe(100);
    expect(calculateLastKnownCost(1000, "carton", "piece", 12)).toBe(83);
    expect(() => calculateLastKnownCost(100, "kilogram", "piece", 12)).toThrow();
    expect(() => calculateLastKnownCost(100, "carton", "gram", 12)).toThrow();
  });

  it("allocates weighted stock cost without losing the remainder", () => {
    const first = allocateStockCost(100, 3, 1);
    const second = allocateStockCost(100 - first, 2, 1);
    const final = allocateStockCost(100 - first - second, 1, 1);
    expect([first, second, final]).toEqual([33, 33, 34]);
    expect(first + second + final).toBe(100);
    expect(allocateStockCost(987, 5, 5)).toBe(987);
  });

  it("rejects stock cost allocations outside available stock", () => {
    expect(() => allocateStockCost(100, 0, 1)).toThrow();
    expect(() => allocateStockCost(100, 2, 3)).toThrow();
    expect(() => allocateStockCost(-1, 2, 1)).toThrow();
  });
});
