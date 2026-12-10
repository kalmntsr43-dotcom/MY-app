import { db, type SyncOutboxRecord } from './db'

/**
 * Portable, whole-device backup. This format is deliberately separate from the
 * legacy domain backup (schemaVersion 2). It captures every Dexie table,
 * including durable sync state, so a device transfer cannot silently discard
 * queued operations or entity mappings.
 */
export const PORTABLE_BACKUP_VERSION = 2 as const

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
  integrity: { algorithm: 'SHA-256'; digest: string }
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

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined)
    .map((key) => [key, canonicalize(value[key])]))
}

function integrityPayload(value: Omit<PortableBackup, 'integrity'> | PortableBackup): string {
  const { integrity: _integrity, ...payload } = value as PortableBackup
  return JSON.stringify(canonicalize(payload))
}

async function sha256(value: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('هذا المتصفح لا يدعم فحص سلامة النسخة المحمولة.')
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function verifyPortableBackupIntegrity(value: unknown): Promise<boolean> {
  if (!isRecord(value) || !isRecord(value.integrity) ||
      value.integrity.algorithm !== 'SHA-256' ||
      typeof value.integrity.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.integrity.digest)) return false
  try {
    return await sha256(integrityPayload(value as unknown as PortableBackup)) === value.integrity.digest
  } catch {
    return false
  }
}

function primaryKey(name: PortableBackupTable, row: Row): string | undefined {
  return name === 'syncCursors'
    ? (typeof row.storeId === 'string' ? row.storeId : undefined)
    : (typeof row.id === 'string' ? row.id : undefined)
}

/**
 * A portable backup may capture an event while another device worker owns it.
 * Lease tokens are device-local capabilities and must never survive a restore.
 * Re-queue processing events immediately while retaining their stable event ID,
 * idempotency key, payload, and retry count so remote idempotency handlers can recognize a replay.
 */
export function normalizeRestoredOutbox(
  records: SyncOutboxRecord[],
  restoredAt = new Date(),
): SyncOutboxRecord[] {
  if (!Number.isFinite(restoredAt.getTime())) throw new Error('وقت استعادة عمليات المزامنة غير صالح.')
  const restoredAtIso = restoredAt.toISOString()
  return records.map((record) => ({
    ...record,
    ...(record.status === 'processing'
      ? { status: 'pending' as const, nextAttemptAt: restoredAtIso, updatedAt: restoredAtIso }
      : {}),
    // Lease tokens are local worker capabilities; no restored row may inherit one.
    leaseToken: undefined,
    leaseExpiresAt: undefined,
  }))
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
  const payload = {
    app: 'daftar-al-mahall' as const,
    format: 'portable-device-backup' as const,
    schemaVersion: PORTABLE_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    tableCounts,
    tables,
  }
  return {
    ...payload,
    integrity: { algorithm: 'SHA-256', digest: await sha256(integrityPayload(payload)) },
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
  if (!isRecord(value.integrity) || value.integrity.algorithm !== 'SHA-256' ||
      typeof value.integrity.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.integrity.digest)) {
    return { valid: false, message: 'بصمة سلامة النسخة المحمولة مفقودة أو غير صالحة.' }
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
  const rows = (name: PortableBackupTable) => rowsByTable[name]
  const existsInStore = (name: PortableBackupTable, id: unknown, storeId: unknown) =>
    rows(name).some((candidate) => String(candidate.id) === String(id) && candidate.storeId === storeId)
  const variantProductById = new Map(rows('productVariants').map((row) => [String(row.id), String(row.productId)]))
  const saleLineParentById = new Map(rows('sales').flatMap((sale) => Array.isArray(sale.lines)
    ? sale.lines.filter(isRecord).map((line) => [String(line.lineId), String(sale.id)] as const) : []))
  const purchaseLineParentById = new Map(rows('purchases').flatMap((purchase) => Array.isArray(purchase.lines)
    ? purchase.lines.filter(isRecord).map((line) => [String(line.lineId), String(purchase.id)] as const) : []))
  const requireRef = (ok: boolean, label: string) => {
    if (!ok) throw new Error(label)
  }
  try {
    for (const row of rows('productVariants')) requireRef(existsInStore('products', row.productId, row.storeId), 'متغير منتج يشير إلى منتج غير موجود.')
    for (const row of rows('sales')) {
      if (row.customerId != null) requireRef(existsInStore('customers', row.customerId, row.storeId), 'فاتورة بيع تشير إلى عميل غير موجود.')
      requireRef(Array.isArray(row.lines), 'سطور فاتورة البيع غير صالحة.')
      for (const line of row.lines as unknown[]) {
        if (!isRecord(line)) throw new Error('سطر فاتورة البيع غير صالح.')
        requireRef(existsInStore('products', line.productId, row.storeId), 'سطر بيع يشير إلى منتج غير موجود.')
        if (line.variantId != null) requireRef(existsInStore('productVariants', line.variantId, row.storeId) && variantProductById.get(String(line.variantId)) === String(line.productId), 'سطر بيع يشير إلى متغير غير موجود أو تابع لمنتج آخر.')
      }
    }
    for (const row of rows('purchases')) {
      if (row.supplierId != null) requireRef(existsInStore('suppliers', row.supplierId, row.storeId), 'فاتورة شراء تشير إلى مورد غير موجود.')
      requireRef(Array.isArray(row.lines), 'سطور فاتورة الشراء غير صالحة.')
      for (const line of row.lines as unknown[]) {
        if (!isRecord(line)) throw new Error('سطر فاتورة الشراء غير صالح.')
        requireRef(existsInStore('products', line.productId, row.storeId), 'سطر شراء يشير إلى منتج غير موجود.')
        if (line.variantId != null) requireRef(existsInStore('productVariants', line.variantId, row.storeId) && variantProductById.get(String(line.variantId)) === String(line.productId), 'سطر شراء يشير إلى متغير غير موجود أو تابع لمنتج آخر.')
      }
    }
    for (const row of rows('debts')) requireRef(
      row.partyType === 'customer' ? existsInStore('customers', row.partyId, row.storeId) :
      row.partyType === 'supplier' ? existsInStore('suppliers', row.partyId, row.storeId) : false,
      'دين يشير إلى عميل أو مورد غير موجود.',
    )
    for (const row of rows('payments')) requireRef(
      row.partyType === 'customer' ? existsInStore('customers', row.partyId, row.storeId) :
      row.partyType === 'supplier' ? existsInStore('suppliers', row.partyId, row.storeId) : false,
      'دفعة تشير إلى عميل أو مورد غير موجود.',
    )
    for (const row of rows('paymentAllocations')) requireRef(
      existsInStore('payments', row.paymentId, row.storeId) && existsInStore('debts', row.debtId, row.storeId),
      'توزيع دفعة يشير إلى دفعة أو دين غير موجود.',
    )
    for (const name of ['damages', 'stockMovements', 'stockCounts'] as const) {
      for (const row of rows(name)) {
        requireRef(existsInStore('products', row.productId, row.storeId), 'حركة مخزون تشير إلى منتج غير موجود.')
        if (row.variantId != null) requireRef(existsInStore('productVariants', row.variantId, row.storeId) && variantProductById.get(String(row.variantId)) === String(row.productId), 'حركة مخزون تشير إلى متغير غير موجود أو تابع لمنتج آخر.')
      }
    }
    for (const row of rows('saleReturns')) {
      requireRef(existsInStore('sales', row.saleId, row.storeId), 'مرتجع بيع يشير إلى فاتورة غير موجودة.')
      requireRef(Array.isArray(row.lines), 'سطور مرتجع البيع غير صالحة.')
      for (const line of row.lines as unknown[]) {
        if (!isRecord(line)) throw new Error('سطر مرتجع البيع غير صالح.')
        requireRef(existsInStore('products', line.productId, row.storeId), 'مرتجع بيع يشير إلى منتج غير موجود.')
        if (line.variantId != null) requireRef(existsInStore('productVariants', line.variantId, row.storeId) && variantProductById.get(String(line.variantId)) === String(line.productId), 'مرتجع بيع يشير إلى متغير غير موجود أو تابع لمنتج آخر.')
        if (line.saleLineId != null) requireRef(saleLineParentById.get(String(line.saleLineId)) === String(row.saleId), 'مرتجع بيع يشير إلى سطر فاتورة غير موجود.')
      }
    }
    for (const row of rows('purchaseReturns')) {
      requireRef(existsInStore('purchases', row.purchaseId, row.storeId), 'مرتجع شراء يشير إلى فاتورة غير موجودة.')
      requireRef(Array.isArray(row.lines), 'سطور مرتجع الشراء غير صالحة.')
      for (const line of row.lines as unknown[]) {
        if (!isRecord(line)) throw new Error('سطر مرتجع الشراء غير صالح.')
        requireRef(existsInStore('products', line.productId, row.storeId), 'مرتجع شراء يشير إلى منتج غير موجود.')
        if (line.variantId != null) requireRef(existsInStore('productVariants', line.variantId, row.storeId) && variantProductById.get(String(line.variantId)) === String(line.productId), 'مرتجع شراء يشير إلى متغير غير موجود أو تابع لمنتج آخر.')
        if (line.purchaseLineId != null) requireRef(purchaseLineParentById.get(String(line.purchaseLineId)) === String(row.purchaseId), 'مرتجع شراء يشير إلى سطر فاتورة غير موجود.')
      }
    }
    for (const row of rows('suspendedCarts')) {
      if (row.customerId != null) requireRef(existsInStore('customers', row.customerId, row.storeId), 'سلة معلقة تشير إلى عميل غير موجود.')
      requireRef(Array.isArray(row.lines), 'سطور السلة المعلقة غير صالحة.')
      for (const line of row.lines as unknown[]) {
        if (!isRecord(line)) throw new Error('سطر السلة المعلقة غير صالح.')
        requireRef(existsInStore('products', line.productId, row.storeId), 'سلة معلقة تشير إلى منتج غير موجود.')
        if (line.variantId != null) requireRef(existsInStore('productVariants', line.variantId, row.storeId) && variantProductById.get(String(line.variantId)) === String(line.productId), 'سلة معلقة تشير إلى متغير غير موجود أو تابع لمنتج آخر.')
      }
    }
    for (const row of rows('employeePayTerms')) requireRef(existsInStore('employees', row.employeeId, row.storeId), 'شرط أجر يشير إلى موظف غير موجود.')
    for (const row of rows('employeeWorkEntries')) requireRef(
      existsInStore('employees', row.employeeId, row.storeId) && existsInStore('employeePayTerms', row.payTermId, row.storeId),
      'سجل دوام يشير إلى موظف أو شرط أجر غير موجود.',
    )
    for (const row of rows('employeeLedgerEntries')) {
      requireRef(existsInStore('employees', row.employeeId, row.storeId), 'كشف موظف يشير إلى موظف غير موجود.')
      if (row.workEntryId != null) requireRef(existsInStore('employeeWorkEntries', row.workEntryId, row.storeId), 'قيد موظف يشير إلى سجل دوام غير موجود.')
      if (row.relatedEntryId != null) requireRef(existsInStore('employeeLedgerEntries', row.relatedEntryId, row.storeId), 'قيد موظف يشير إلى قيد مرتبط غير موجود.')
      if (row.reversalOfId != null) requireRef(existsInStore('employeeLedgerEntries', row.reversalOfId, row.storeId), 'قيد عكسي يشير إلى قيد غير موجود.')
    }
    for (const row of rows('employeeWorkEntries')) {
      if (row.reversedByEntryId != null) requireRef(existsInStore('employeeWorkEntries', row.reversedByEntryId, row.storeId), 'عكس سجل دوام يشير إلى سجل غير موجود.')
    }
  } catch (error) {
    return { valid: false, message: error instanceof Error ? error.message : 'العلاقات المرجعية في النسخة غير صالحة.' }
  }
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

export async function parsePortableBackupText(contents: string): Promise<PortableBackup> {
  let parsed: unknown
  try {
    parsed = JSON.parse(contents)
  } catch {
    throw new Error('ملف النسخة ليس JSON صالحاً أو تعرض للتلف.')
  }
  const result = validatePortableBackup(parsed)
  if (!result.valid || !result.payload) throw new Error(result.message)
  if (!await verifyPortableBackupIntegrity(result.payload)) throw new Error('فشلت مطابقة بصمة سلامة الملف؛ قد يكون محتواه تغير أو تعرض للتلف.')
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
  if (!await verifyPortableBackupIntegrity(backup)) throw new Error('فشلت مطابقة بصمة سلامة الملف؛ أعد تصدير النسخة من الجهاز المصدر.')
  const selected = PORTABLE_BACKUP_TABLES.map(table)
  let imported = 0

  await db.transaction('rw', selected as never, async () => {
    for (const name of PORTABLE_BACKUP_TABLES) {
      if (await table(name).count() !== 0) {
        throw new Error('هذا الجهاز يحتوي على بيانات محلية؛ أوقفنا الاستعادة لمنع الاستبدال أو الحالة المختلطة.')
      }
    }
    for (const name of PORTABLE_BACKUP_TABLES) {
      const rows = name === 'syncOutbox'
        ? normalizeRestoredOutbox(backup.tables.syncOutbox as SyncOutboxRecord[])
        : backup.tables[name]
      if (rows.length) await table(name).bulkPut(rows)
      imported += rows.length
    }
  })
  return imported
}
