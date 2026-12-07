import { describe, expect, it } from "vitest";
import { parseLegacyCurrencyArchives, quarantineLegacyCurrencies } from "./legacyCurrencyArchive";

describe("quarantineLegacyCurrencies", () => {
  it("keeps YER balances active and moves SAR customer balances and movements to archive", () => {
    const result = quarantineLegacyCurrencies({
      customers: [{
        id: "c1",
        balanceYer: 12500,
        balanceSar: 75,
        movements: [
          { id: "m1", currency: "YER", amount: 12500 },
          { id: "m2", currency: "SAR", amount: 75 },
        ],
      }],
    }, "2026-12-07T12:00:00.000Z");

    const customers = result.data.customers as Array<Record<string, unknown>>;
    expect(customers[0]).toMatchObject({
      id: "c1",
      balanceYer: 12500,
      balanceSar: 0,
      movements: [{ id: "m1", currency: "YER", amount: 12500 }],
    });
    expect(result.archive.customerBalancesSar).toEqual([
      { customerId: "c1", balanceSar: 75 },
    ]);
    expect(result.archive.customerMovementsSar).toHaveLength(1);
    expect(result.hasLegacyCurrencyData).toBe(true);
  });

  it("archives SAR invoices, supplier bills, expenses, transfers and exchange rate without conversion", () => {
    const result = quarantineLegacyCurrencies({
      invoices: [
        { id: "i-yer", currency: "YER", total: 1000 },
        { id: "i-sar", currency: "SAR", total: 20 },
      ],
      supplierBills: [{ id: "s-sar", currency: "SAR", takenAmount: 30 }],
      expenses: [{ id: "e-sar", currency: "SAR", amount: 5 }],
      debtCollectionsSar: 40,
      internalTransfers: [{ id: "t1", direction: "SAR_TO_YER", sourceAmount: 2 }],
      sarToYerRate: 900,
    });

    expect(result.data.invoices as unknown[]).toEqual([{ id: "i-yer", currency: "YER", total: 1000 }]);
    expect(result.data.supplierBills as unknown[]).toEqual([]);
    expect(result.data.expenses as unknown[]).toEqual([]);
    expect(result.data).not.toHaveProperty("debtCollectionsSar");
    expect(result.data).not.toHaveProperty("internalTransfers");
    expect(result.data).not.toHaveProperty("sarToYerRate");
    expect(result.archive.invoicesSar).toEqual([{ id: "i-sar", currency: "SAR", total: 20 }]);
    expect(result.archive.supplierBillsSar).toHaveLength(1);
    expect(result.archive.expensesSar).toHaveLength(1);
    expect(result.archive.debtCollectionsSar).toBe(40);
    expect(result.archive.internalTransfers).toHaveLength(1);
    expect(result.archive.sarToYerRate).toBe(900);
  });

  it("does not convert or alter existing YER amounts", () => {
    const source = {
      debtCollectionsYer: 123456,
      invoices: [{ id: "i1", currency: "YER", total: 123456 }],
      customers: [{ id: "c1", balanceYer: 654321, balanceSar: 0 }],
    };

    const result = quarantineLegacyCurrencies(source);

    expect(result.data.debtCollectionsYer).toBe(123456);
    expect(result.data.invoices as unknown[]).toEqual(source.invoices);
    const customers = result.data.customers as Array<Record<string, unknown>>;
    expect(customers[0].balanceYer).toBe(654321);
    expect(result.hasLegacyCurrencyData).toBe(false);
  });

  it("quarantines unsupported currency codes instead of treating them as YER", () => {
    const result = quarantineLegacyCurrencies({
      expenses: [{ id: "e1", currency: "USD", amount: 10 }],
    });

    expect(result.data.expenses as unknown[]).toEqual([]);
    expect(result.archive.unsupportedCurrencyRecords).toEqual([
      { collection: "expenses", record: { id: "e1", currency: "USD", amount: 10 } },
    ]);
    expect(result.hasLegacyCurrencyData).toBe(true);
  });

  it("rejects malformed customer collections and movement lists", () => {
    expect(() => quarantineLegacyCurrencies({ customers: {} })).toThrow(
      "Invalid customers collection in backup.",
    );
    expect(() => quarantineLegacyCurrencies({
      customers: [{ id: "c1", movements: {} }],
    })).toThrow("Invalid customer movements for c1 in backup.");
  });

  it("quarantines malformed legacy SAR balances instead of silently treating them as zero", () => {
    const result = quarantineLegacyCurrencies({
      customers: [{ id: "c1", balanceYer: 500, balanceSar: "75" }],
    });
    const customers = result.data.customers as Array<Record<string, unknown>>;
    expect(customers[0].balanceSar).toBe(0);
    expect(result.archive.unsupportedCurrencyRecords).toEqual([
      { collection: "customers.balanceSar", record: { customerId: "c1", balanceSar: "75" } },
    ]);
    expect(result.hasLegacyCurrencyData).toBe(true);
  });

  it("validates archive bundles imported from backups", () => {
    const validArchive = {
      version: 1,
      archivedAt: "2026-12-07T12:00:00.000Z",
      customerBalancesSar: [],
      customerMovementsSar: [],
      supplierBillsSar: [],
      expensesSar: [],
      invoicesSar: [],
      internalTransfers: [],
      unsupportedCurrencyRecords: [],
    };
    expect(parseLegacyCurrencyArchives([validArchive])).toEqual([validArchive]);
    expect(() => parseLegacyCurrencyArchives([{}])).toThrow(
      "Invalid legacy currency archive at index 0.",
    );
    expect(() => parseLegacyCurrencyArchives({})).toThrow(
      "Invalid legacy currency archives in backup.",
    );
    expect(() => parseLegacyCurrencyArchives([{
      ...validArchive,
      customerBalancesSar: [{ customerId: 7, balanceSar: "75" }],
    }])).toThrow("Invalid customer or unsupported currency records at archive index 0.");
    expect(() => parseLegacyCurrencyArchives([{
      ...validArchive,
      invoicesSar: [null],
    }])).toThrow("Invalid records in invoicesSar at archive index 0.");
    expect(() => parseLegacyCurrencyArchives([{
      ...validArchive,
      archivedAt: "not-a-date",
    }])).toThrow("Invalid legacy currency archive at index 0.");
  });

  it("rejects malformed legacy transfer, debt collection and exchange-rate fields instead of dropping them", () => {
    expect(() => quarantineLegacyCurrencies({ internalTransfers: {} })).toThrow(
      "Invalid legacy internal transfers collection in backup.",
    );
    expect(() => quarantineLegacyCurrencies({ internalTransfers: [null] })).toThrow(
      "Invalid legacy internal transfers collection in backup.",
    );
    expect(() => quarantineLegacyCurrencies({ debtCollectionsSar: "40" })).toThrow(
      "Invalid legacy SAR debt collection value in backup.",
    );
    expect(() => quarantineLegacyCurrencies({ sarToYerRate: "900" })).toThrow(
      "Invalid legacy SAR exchange rate in backup.",
    );
  });

  it("rejects legacy customer currency data without a stable customer id", () => {
    expect(() => quarantineLegacyCurrencies({
      customers: [{ balanceSar: 25 }],
    })).toThrow("Cannot archive legacy customer currency data without a valid customer id.");
  });
  it("rejects a non-object backup payload", () => {
    expect(() => quarantineLegacyCurrencies(null)).toThrow("Backup data must be an object.");
  });
});
