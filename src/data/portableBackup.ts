import { db } from './db'

/**
 * Portable, whole-device backup. This format is deliberately separate from the
 * legacy domain backup (schemaVersion 2). It captures every Dexie table,
 * including durable sync state, so a device transfer cannot silently discard
 * queued operations or entity mappings.
 */
export const PORTABLE_BACKUP_VERSION = 1 as const

export const PORTABLE_BACKUP_TABLES = [
  'stores',
  'products',
  'productVariants',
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
  'employees',
  'employeePayTerms',
  'employeeWorkEntries',
  'employeeLedgerEntries',
  'syncOutbox',
  'syncEntityMappings',
  'syncCursors',
] as const

export type PortableBackupTable = typeof PORTABLE_BACKUP_TABLES[number]
export type PortableBackupTables = Record<PortableBackupTable, unknown[]>

export interface PortableBackup {
  app: 'daftar-al-mahall'
  format: 'portable-device-backup'
  schemaVersion: typeof PORTABLE_BACKUP_VERSION
  exportedAt: string
  tableCounts: Record<PortableBackupTable, number>
  tables: PortableBackupTables
}

type Row = Record<string, unknown>
type DexieTableLike = {
  toArray(): Promise<unknown[]>
  count(): Promise<number>
  bulkPut(rows: unknown[]): Promise<unknown>
}

function table(name: PortableBackupTable): DexieTableLike {
  return (db as unknown as Record<PortableBackupTable, DexieTableLike>)[name]
}

function isRecord(value: unknown): value is Row {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function primaryKey(name: PortableBackupTable, row: Row): string | undefined {
  return name === 'syncCursors'
    ? (typeof row.storeId === 'string' ? row.storeId : undefined)
    : (typeof row.id === 'string' ? row.id : undefined)
}

export async function createPortableBackup(): Promise<PortableBackup> {
  const tables = {} as PortableBackupTables
  const tableCounts = {} as Record<PortableBackupTable, number>
  const selected = PORTABLE_BACKUP_TABLES.map(table)
  await db.transaction('r', selected as never, async () => {
    for (const name of PORTABLE_BACKUP_TABLES) {
      const rows = await table(name).toArray()
      tables[name] = rows
      tableCounts[name] = rows.length
    }
  })
  return {
    app: 'daftar-al-mahall',
    format: 'portable-device-backup',
    schemaVersion: PORTABLE_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    tableCounts,
    tables,
  }
}

export function validatePortableBackup(value: unknown): {
  valid: boolean
  message: string
  payload?: PortableBackup
} {
  if (!isRecord(value)) return { valid: false, message: 'ملف النسخة المحمولة غير صالح.' }
  if (value.app !== 'daftar-al-mahall' || value.format !== 'portable-device-backup') {
    return { valid: false, message: 'الملف ليس نسخة نقل جهاز من دفتر المحل الذكي.' }
  }
  if (value.schemaVersion !== PORTABLE_BACKUP_VERSION) {
    return { valid: false, message: 'إصدار النسخة المحمولة غير مدعوم.' }
  }
  if (typeof value.exportedAt !== 'string' || !Number.isFinite(Date.parse(value.exportedAt))) {
    return { valid: false, message: 'تاريخ إنشاء النسخة المحمولة غير صالح.' }
  }
  if (!isRecord(value.tables) || !isRecord(value.tableCounts)) {
    return { valid: false, message: 'بيانات جداول النسخة المحمولة مفقودة.' }
  }

  const expected = new Set<string>(PORTABLE_BACKUP_TABLES)
  const actual = Object.keys(value.tables)
  const countKeys = Object.keys(value.tableCounts)
  if (actual.length !== expected.size || actual.some((name) => !expected.has(name)) ||
      countKeys.length !== expected.size || countKeys.some((name) => !expected.has(name))) {
    return { valid: false, message: 'قائمة جداول النسخة لا تطابق مخطط Dexie المدعوم.' }
  }

  const rowsByTable = value.tables as unknown as Record<PortableBackupTable, Row[]>
  const storeIds = new Set<string>()
  for (const name of PORTABLE_BACKUP_TABLES) {
    const rows = value.tables[name]
    if (!Array.isArray(rows) || !Number.isSafeInteger(value.tableCounts[name]) ||
        value.tableCounts[name] !== rows.length) {
      return { valid: false, message: `عدد سجلات جدول ${name} غير مطابق للبيان.` }
    }
    const keys = new Set<string>()
    for (const raw of rows) {
      if (!isRecord(raw)) return { valid: false, message: `يحتوي جدول ${name} على سجل غير صالح.` }
      const key = primaryKey(name, raw)
      if (!key || !key.trim() || keys.has(key)) {
        return { valid: false, message: `يحتوي جدول ${name} على مفتاح أساسي مفقود أو مكرر.` }
      }
      keys.add(key)
      if (name === 'stores') {
        if (raw.storeId !== raw.id) return { valid: false, message: 'معرّف المحل غير متطابق في النسخة.' }
        storeIds.add(key)
      } else if (typeof raw.storeId !== 'string' || !raw.storeId.trim()) {
        return { valid: false, message: `سجل في ${name} لا يحمل معرّف المحل.` }
      }
    }
  }

  if (storeIds.size === 0) return { valid: false, message: 'النسخة لا تحتوي على أي محل.' }
  for (const name of PORTABLE_BACKUP_TABLES) {
    if (name === 'stores') continue
    if (rowsByTable[name].some((row) => !storeIds.has(String(row.storeId)))) {
      return { valid: false, message: `يحتوي جدول ${name} على سجل تابع لمحل غير موجود في النسخة.` }
    }
  }

  // Validate sync-specific invariants before any write. A portable backup must
  // retain the exact outbox identity and mapping/cursor ownership.
  const outboxKeys = new Set<string>()
  for (const row of rowsByTable.syncOutbox) {
    if (typeof row.idempotencyKey !== 'string' || !row.idempotencyKey.trim() ||
        !['pending', 'processing', 'conflict'].includes(String(row.status)) ||
        !isRecord(row.payload)) {
      return { valid: false, message: 'تحتوي النسخة على عملية مزامنة معلقة أو مفتاح تكرار غير صالح.' }
    }
    const composite = `${row.storeId}:${row.idempotencyKey}`
    if (outboxKeys.has(composite)) return { valid: false, message: 'مفتاح idempotencyKey مكرر داخل المحل.' }
    outboxKeys.add(composite)
  }
  const mappingLocals = new Set<string>()
  const mappingRemotes = new Set<string>()
  for (const row of rowsByTable.syncEntityMappings) {
    if (typeof row.entityType !== 'string' || typeof row.localId !== 'string' ||
        typeof row.remoteId !== 'string' || !row.localId || !row.remoteId) {
      return { valid: false, message: 'تحتوي النسخة على ربط مزامنة غير مكتمل.' }
    }
    const local = `${row.storeId}:${row.entityType}:${row.localId}`
    const remote = `${row.storeId}:${row.entityType}:${row.remoteId}`
    if (mappingLocals.has(local) || mappingRemotes.has(remote)) {
      return { valid: false, message: 'تحتوي النسخة على روابط مزامنة مكررة.' }
    }
    mappingLocals.add(local)
    mappingRemotes.add(remote)
  }
  for (const row of rowsByTable.syncCursors) {
    if (!Number.isSafeInteger(row.revision) || (row.revision as number) < 0) {
      return { valid: false, message: 'مؤشر مزامنة غير صالح في النسخة.' }
    }
  }

  return {
    valid: true,
    message: 'النسخة المحمولة مكتملة وصالحة بنيوياً.',
    payload: value as unknown as PortableBackup,
  }
}

export function parsePortableBackupText(contents: string): PortableBackup {
  let parsed: unknown
  try {
    parsed = JSON.parse(contents)
  } catch {
    throw new Error('ملف النسخة ليس JSON صالحاً أو تعرض للتلف.')
  }
  const result = validatePortableBackup(parsed)
  if (!result.valid || !result.payload) throw new Error(result.message)
  return result.payload
}

/**
 * Restore only onto a truly empty local database. The emptiness check and all
 * writes share one read-write transaction across every Dexie table. Existing
 * data is never cleared or merged; any failure aborts the whole transaction.
 */
export async function importPortableBackup(payload: unknown): Promise<number> {
  const validation = validatePortableBackup(payload)
  if (!validation.valid || !validation.payload) throw new Error(validation.message)
  const backup = validation.payload
  const selected = PORTABLE_BACKUP_TABLES.map(table)
  let imported = 0

  await db.transaction('rw', selected as never, async () => {
    for (const name of PORTABLE_BACKUP_TABLES) {
      if (await table(name).count() !== 0) {
        throw new Error('هذا الجهاز يحتوي على بيانات محلية؛ أوقفنا الاستعادة لمنع الاستبدال أو الحالة المختلطة.')
      }
    }
    for (const name of PORTABLE_BACKUP_TABLES) {
      const rows = backup.tables[name]
      if (rows.length) await table(name).bulkPut(rows)
      imported += rows.length
    }
  })
  return imported
}
