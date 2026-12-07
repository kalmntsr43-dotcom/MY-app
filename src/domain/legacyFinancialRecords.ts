export interface VoidableFinancialRecord {
  id: string
  isVoided?: boolean
  voidedAt?: string
}

export function voidFinancialRecord<T extends VoidableFinancialRecord>(
  records: T[],
  id: string,
  voidedAt: string,
): T[] {
  return records.map((record) =>
    record.id === id && !record.isVoided
      ? { ...record, isVoided: true, voidedAt }
      : record,
  )
}

export function activeFinancialRecords<T extends { isVoided?: boolean }>(
  records: T[],
): T[] {
  return records.filter((record) => !record.isVoided)
}

export function isSafeMoneyAmount(value: number, allowZero = false): boolean {
  return Number.isSafeInteger(value) && (allowZero ? value >= 0 : value > 0)
}
