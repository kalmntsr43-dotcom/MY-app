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
  if (!record.tables || typeof record.tables !== 'object') return { valid: false, message: 'لا يحتوي الملف على بيانات الجداول' }
  for (const name of tableNames) {
    if (!Array.isArray(record.tables[name])) return { valid: false, message: `جدول مفقود في النسخة: ${name}` }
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
