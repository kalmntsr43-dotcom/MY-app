export type LegacyRecord = Record<string, unknown>;

export interface LegacyCurrencyArchive {
  version: 1;
  archivedAt: string;
  customerBalancesSar: Array<{ customerId: string; balanceSar: number }>;
  customerMovementsSar: Array<{ customerId: string; movement: LegacyRecord }>;
  supplierBillsSar: LegacyRecord[];
  expensesSar: LegacyRecord[];
  invoicesSar: LegacyRecord[];
  debtCollectionsSar?: number;
  internalTransfers: unknown[];
  sarToYerRate?: number;
  unsupportedCurrencyRecords: Array<{ collection: string; record: LegacyRecord }>;
}

export function parseLegacyCurrencyArchives(value: unknown): LegacyCurrencyArchive[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error("Invalid legacy currency archives in backup.");
  }
  return value.map((item, index) => {
    if (
      !isRecord(item) ||
      item.version !== 1 ||
      typeof item.archivedAt !== "string" ||
      !Number.isFinite(Date.parse(item.archivedAt))
    ) {
      throw new Error(`Invalid legacy currency archive at index ${index}.`);
    }

    const recordArrayFields = [
      "supplierBillsSar",
      "expensesSar",
      "invoicesSar",
    ] as const;
    const arrayFields = [
      "customerBalancesSar",
      "customerMovementsSar",
      "internalTransfers",
      "unsupportedCurrencyRecords",
    ] as const;
    for (const field of [...recordArrayFields, ...arrayFields]) {
      if (!Array.isArray(item[field])) {
        throw new Error(`Invalid ${field} in legacy currency archive at index ${index}.`);
      }
    }
    for (const field of recordArrayFields) {
      if (!(item[field] as unknown[]).every(isRecord)) {
        throw new Error(`Invalid records in ${field} at archive index ${index}.`);
      }
    }
    if (!(item.internalTransfers as unknown[]).every(isRecord)) {
      throw new Error(`Invalid internal transfers at archive index ${index}.`);
    }
    if (
      !(item.customerBalancesSar as unknown[]).every((entry) =>
        isRecord(entry) &&
        typeof entry.customerId === "string" &&
        typeof entry.balanceSar === "number" &&
        Number.isFinite(entry.balanceSar)
      ) ||
      !(item.customerMovementsSar as unknown[]).every((entry) =>
        isRecord(entry) &&
        typeof entry.customerId === "string" &&
        isRecord(entry.movement)
      ) ||
      !(item.unsupportedCurrencyRecords as unknown[]).every((entry) =>
        isRecord(entry) &&
        typeof entry.collection === "string" &&
        isRecord(entry.record)
      )
    ) {
      throw new Error(`Invalid customer or unsupported currency records at archive index ${index}.`);
    }
    if (
      item.debtCollectionsSar !== undefined &&
      (typeof item.debtCollectionsSar !== "number" || !Number.isFinite(item.debtCollectionsSar))
    ) {
      throw new Error(`Invalid archived debt collection at index ${index}.`);
    }
    if (
      item.sarToYerRate !== undefined &&
      (typeof item.sarToYerRate !== "number" || !Number.isFinite(item.sarToYerRate))
    ) {
      throw new Error(`Invalid archived exchange rate at index ${index}.`);
    }
    return item as unknown as LegacyCurrencyArchive;
  });
}

export interface LegacyCurrencyQuarantineResult {
  data: LegacyRecord;
  archive: LegacyCurrencyArchive;
  hasLegacyCurrencyData: boolean;
}

const isRecord = (value: unknown): value is LegacyRecord =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const splitCurrencyRecords = (
  collection: string,
  value: unknown,
  archive: LegacyCurrencyArchive,
): unknown[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error(`Invalid ${collection} collection in backup.`);
  }
  const kept: unknown[] = [];
  for (const item of value) {
    if (!isRecord(item)) {
      kept.push(item);
      continue;
    }
    if (item.currency === "SAR") {
      if (collection === "supplierBills") archive.supplierBillsSar.push(item);
      else if (collection === "expenses") archive.expensesSar.push(item);
      else if (collection === "invoices") archive.invoicesSar.push(item);
      else archive.unsupportedCurrencyRecords.push({ collection, record: item });
    } else if (item.currency !== undefined && item.currency !== "YER") {
      archive.unsupportedCurrencyRecords.push({ collection, record: item });
    } else {
      kept.push(item);
    }
  }
  return kept;
};

/**
 * Keeps legacy SAR values out of the active YER-only payload while preserving
 * them in a separate archive. It never converts currencies or changes YER amounts.
 */
export function quarantineLegacyCurrencies(
  input: unknown,
  archivedAt = new Date().toISOString(),
): LegacyCurrencyQuarantineResult {
  if (!isRecord(input)) throw new Error("Backup data must be an object.");

  const data: LegacyRecord = { ...input };
  const archive: LegacyCurrencyArchive = {
    version: 1,
    archivedAt,
    customerBalancesSar: [],
    customerMovementsSar: [],
    supplierBillsSar: [],
    expensesSar: [],
    invoicesSar: [],
    internalTransfers: [],
    unsupportedCurrencyRecords: [],
  };

  if (data.customers !== undefined && data.customers !== null) {
    if (!Array.isArray(data.customers)) {
      throw new Error("Invalid customers collection in backup.");
    }
    data.customers = data.customers.map((customer) => {
      if (!isRecord(customer)) {
        throw new Error("Invalid customer record in backup.");
      }
      const customerId = typeof customer.id === "string" ? customer.id.trim() : "";
      if (
        !customerId &&
        ((typeof customer.balanceSar === "number" && customer.balanceSar !== 0) ||
          (Array.isArray(customer.movements) &&
            customer.movements.some((movement) => isRecord(movement) && movement.currency === "SAR")))
      ) {
        throw new Error("Cannot archive legacy customer currency data without a valid customer id.");
      }
      const next = { ...customer };
      if (customer.balanceSar !== undefined && customer.balanceSar !== null) {
        if (typeof customer.balanceSar === "number" && Number.isFinite(customer.balanceSar)) {
          if (customer.balanceSar !== 0) {
            archive.customerBalancesSar.push({ customerId, balanceSar: customer.balanceSar });
          }
        } else {
          archive.unsupportedCurrencyRecords.push({
            collection: "customers.balanceSar",
            record: { customerId, balanceSar: customer.balanceSar },
          });
        }
      }
      if (customer.movements !== undefined && customer.movements !== null) {
        if (!Array.isArray(customer.movements)) {
          throw new Error(`Invalid customer movements for ${customerId} in backup.`);
        }
        const keptMovements: unknown[] = [];
        for (const movement of customer.movements) {
          if (!isRecord(movement)) {
            throw new Error(`Invalid customer movement for ${customerId} in backup.`);
          }
          if (movement.currency === "SAR") {
            archive.customerMovementsSar.push({ customerId, movement });
          } else if (
            movement.currency !== undefined &&
            movement.currency !== "YER"
          ) {
            archive.unsupportedCurrencyRecords.push({
              collection: "customer.movements",
              record: { customerId, ...movement },
            });
          } else {
            keptMovements.push(movement);
          }
        }
        next.movements = keptMovements;
      }
      next.balanceSar = 0;
      return next;
    });
  }

  data.supplierBills = splitCurrencyRecords("supplierBills", data.supplierBills, archive);
  data.expenses = splitCurrencyRecords("expenses", data.expenses, archive);
  data.invoices = splitCurrencyRecords("invoices", data.invoices, archive);

  if (data.debtCollectionsSar !== undefined && data.debtCollectionsSar !== null) {
    if (typeof data.debtCollectionsSar !== "number" || !Number.isFinite(data.debtCollectionsSar)) {
      throw new Error("Invalid legacy SAR debt collection value in backup.");
    }
    if (data.debtCollectionsSar !== 0) archive.debtCollectionsSar = data.debtCollectionsSar;
  }
  delete data.debtCollectionsSar;

  if (data.internalTransfers !== undefined && data.internalTransfers !== null) {
    if (
      !Array.isArray(data.internalTransfers) ||
      !data.internalTransfers.every(isRecord)
    ) {
      throw new Error("Invalid legacy internal transfers collection in backup.");
    }
    archive.internalTransfers = data.internalTransfers;
  }
  delete data.internalTransfers;

  if (data.sarToYerRate !== undefined && data.sarToYerRate !== null) {
    if (typeof data.sarToYerRate !== "number" || !Number.isFinite(data.sarToYerRate)) {
      throw new Error("Invalid legacy SAR exchange rate in backup.");
    }
    archive.sarToYerRate = data.sarToYerRate;
  }
  delete data.sarToYerRate;

  const hasLegacyCurrencyData =
    archive.customerBalancesSar.length > 0 ||
    archive.customerMovementsSar.length > 0 ||
    archive.supplierBillsSar.length > 0 ||
    archive.expensesSar.length > 0 ||
    archive.invoicesSar.length > 0 ||
    archive.debtCollectionsSar !== undefined ||
    archive.internalTransfers.length > 0 ||
    archive.sarToYerRate !== undefined ||
    archive.unsupportedCurrencyRecords.length > 0;

  return { data, archive, hasLegacyCurrencyData };
}
