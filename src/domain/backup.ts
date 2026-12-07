import { db } from '../data/db'

const SCHEMA_VERSION = 2

export interface BackupPayload {
  app: 'daftar-al-mahall'
  schemaVersion: number
  exportedAt: string
  tables: Record<string, unknown[]>
}

const tableNames = [
  'stores',
  'products',
  'customers',
  'suppliers',
  'sales',
  'purchases',
  'debts',
  'payments',
  'paymentAllocations',
  'cashAccounts',
  'cashMovements',
  'expenses',
  'operations',
  'saleReturns',
  'purchaseReturns',
  'damages',
  'audits',
  'suspendedCarts',
  'stockMovements',
  'stockCounts',
  'dayCloses',
] as const

export async function createBackup(): Promise<BackupPayload> {
  const tables: Record<string, unknown[]> = {}
  for (const name of tableNames) {
    tables[name] = await (db as unknown as Record<string, { toArray: () => Promise<unknown[]> }>)[name].toArray()
  }
  return {
    app: 'daftar-al-mahall',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    tables,
  }
}

export function validateBackup(value: unknown): { valid: boolean; message: string; payload?: BackupPayload } {
  if (!value || typeof value !== 'object') return { valid: false, message: 'ملف النسخة غير صالح' }
  const record = value as Partial<BackupPayload>
  if (record.app !== 'daftar-al-mahall') return { valid: false, message: 'الملف ليس نسخة من دفتر المحل الذكي' }
  if (record.schemaVersion !== SCHEMA_VERSION) return { valid: false, message: 'إصدار بنية النسخة غير مدعوم' }
  if (typeof record.exportedAt !== 'string' || !Number.isFinite(Date.parse(record.exportedAt))) {
    return { valid: false, message: 'تاريخ إنشاء النسخة غير صالح' }
  }
  if (!record.tables || typeof record.tables !== 'object' || Array.isArray(record.tables)) {
    return { valid: false, message: 'لا يحتوي الملف على بيانات الجداول' }
  }
  for (const name of tableNames) {
    const rows = record.tables[name]
    if (!Array.isArray(rows)) return { valid: false, message: `جدول مفقود في النسخة: ${name}` }
    const ids = new Set<string>()
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return { valid: false, message: `يحتوي جدول ${name} على سجل غير صالح` }
      }
      const item = row as Record<string, unknown>
      if (typeof item.id !== 'string' || item.id.trim() === '' ||
          typeof item.storeId !== 'string' || item.storeId.trim() === '') {
        return { valid: false, message: `يحتوي جدول ${name} على سجل دون معرّف أو محل صالح` }
      }
      if (ids.has(item.id)) return { valid: false, message: `يحتوي جدول ${name} على معرّفات مكررة` }
      ids.add(item.id)
    }
  }
  return { valid: true, message: 'النسخة صالحة للاستيراد', payload: record as BackupPayload }
}

export async function importBackup(payload: BackupPayload): Promise<number> {
  const validation = validateBackup(payload)
  if (!validation.valid) throw new Error(validation.message)

  await db.transaction('rw', [
    db.stores,
    db.products,
    db.customers,
    db.suppliers,
    db.sales,
    db.purchases,
    db.debts,
    db.payments,
    db.paymentAllocations,
    db.cashAccounts,
    db.cashMovements,
    db.expenses,
    db.operations,
    db.saleReturns,
    db.purchaseReturns,
    db.damages,
    db.audits,
    db.suspendedCarts,
    db.stockMovements,
    db.stockCounts,
    db.dayCloses,
  ], async () => {
    for (const name of tableNames) {
      const table = (db as unknown as Record<string, { clear: () => Promise<void>; bulkPut: (rows: unknown[]) => Promise<unknown> }>)[name]
      await table.clear()
      await table.bulkPut(payload.tables[name])
    }
  })
  return tableNames.reduce((sum, name) => sum + payload.tables[name].length, 0)
}
