import { db } from './db'
import { normalizeDebtNote } from '../domain/debtNote'
import { getStableDeviceId } from './deviceIdentity'
import {
  BACKUP_TABLE_MANIFEST_VERSION,
  validateBackupTableInventory,
} from './backupManifest'

export const SAME_DEVICE_BACKUP_FORMAT_VERSION = 1

export interface SameDeviceRecoveryBackup {
  app: 'daftar-al-mahall'
  formatVersion: number
  manifestVersion: number
  mode: 'same_device_recovery'
  deviceId: string
  exportedAt: string
  tables: Record<string, unknown[]>
  checksum: string
}

export interface RecoveryValidation {
  valid: boolean
  message: string
  backup?: SameDeviceRecoveryBackup
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Backup contains a non-finite number')
    return value
  }
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new Error('Backup contains an invalid date')
    return value.toISOString()
  }
  if (Array.isArray(value)) return value.map((item) => item === undefined ? null : canonicalize(item))
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = (value as Record<string, unknown>)[key]
      if (item !== undefined) result[key] = canonicalize(item)
    }
    return result
  }
  throw new Error('Backup contains a value that cannot be serialized safely')
}

function canonicalJson(value: unknown): string {
  const serialized = JSON.stringify(canonicalize(value))
  if (typeof serialized !== 'string') throw new Error('Backup serialization failed')
  return serialized
}

async function sha256(value: unknown): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('SHA-256 is unavailable in this browser context')
  const bytes = new TextEncoder().encode(canonicalJson(value))
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function getLiveTableNames(): string[] {
  return db.tables.map((table) => table.name)
}

function getTablePrimaryKey(tableName: string): string {
  const table = db.table(tableName)
  const keyPath = table.schema.primKey.keyPath
  if (typeof keyPath !== 'string') {
    throw new Error(`Unsupported compound primary key in recovery table: ${tableName}`)
  }
  return keyPath
}

export function validateSameDeviceRecoveryTables(tables: Record<string, unknown[]>): string | null {
  const inventory = validateBackupTableInventory(Object.keys(tables))
  if (!inventory.valid || getLiveTableNames().some((name) => !Array.isArray(tables[name]))) {
    return 'قائمة جداول النسخة لا تطابق مخطط الجهاز الحالي'
  }
  return validateRows(tables)
}

function validateRows(tables: Record<string, unknown[]>): string | null {
  const stores = tables.stores
  if (!Array.isArray(stores) || stores.length === 0) return 'النسخة لا تحتوي على أي محل'
  const storeIds = new Set<string>()
  for (const row of stores) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return 'سجل محل غير صالح'
    const item = row as Record<string, unknown>
    if (typeof item.id !== 'string' || !item.id.trim() || item.storeId !== item.id) {
      return 'معرّف أحد المحلات غير متطابق'
    }
    if (storeIds.has(item.id)) return 'معرّف محل مكرر'
    storeIds.add(item.id)
  }

  for (const tableName of getLiveTableNames()) {
    const rows = tables[tableName]
    if (!Array.isArray(rows)) return `جدول مفقود: ${tableName}`
    const primaryKey = getTablePrimaryKey(tableName)
    const keys = new Set<string>()
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return `يحتوي جدول ${tableName} على سجل غير صالح`
      }
      const item = row as Record<string, unknown>
      const key = item[primaryKey]
      if (typeof key !== 'string' || !key.trim()) {
        return `يحتوي جدول ${tableName} على مفتاح أساسي غير صالح`
      }
      if (keys.has(key)) return `يحتوي جدول ${tableName} على مفاتيح مكررة`
      keys.add(key)

      if (tableName === 'stores') continue
      // The durable onboarding marker intentionally uses a reserved namespace
      // rather than a business storeId. Preserve only the exact opening marker
      // referring to a store included in this same-device archive.
      if (tableName === 'operations' && item.storeId === 'setup' &&
          item.operation === 'opening' && typeof item.referenceId === 'string' &&
          storeIds.has(item.referenceId) && typeof item.idempotencyKey === 'string' &&
          item.idempotencyKey.trim()) continue
      if (typeof item.storeId !== 'string' || !storeIds.has(item.storeId)) {
        return `يحتوي جدول ${tableName} على سجل تابع لمحل غير موجود`
      }
    }
  }

  for (const debt of tables.debts as Array<Record<string, unknown>>) {
    try { normalizeDebtNote(debt.note) } catch { return 'ملاحظة دين غير صالحة في النسخة' }
  }

  const findOwned = (tableName: string, id: unknown, storeId: unknown) =>
    typeof id === 'string'
      ? tables[tableName].find((row) => {
          const item = row as Record<string, unknown>
          return item.id === id && item.storeId === storeId
        })
      : undefined
  const validVariantLine = (line: unknown, storeId: unknown) => {
    if (!line || typeof line !== 'object') return false
    const item = line as Record<string, unknown>
    if (item.variantId == null) return true
    const variant = findOwned('productVariants', item.variantId, storeId) as Record<string, unknown> | undefined
    return Boolean(variant && variant.productId === item.productId)
  }

  for (const variant of tables.productVariants as Array<Record<string, unknown>>) {
    if (!findOwned('products', variant.productId, variant.storeId)) {
      return 'يوجد متغير صنف مرتبط بمنتج غير موجود أو تابع لمحل آخر'
    }
  }
  for (const tableName of ['sales', 'purchases', 'saleReturns', 'purchaseReturns', 'suspendedCarts'] as const) {
    for (const row of tables[tableName] as Array<Record<string, unknown>>) {
      if (!Array.isArray(row.lines) || row.lines.some((line) => !validVariantLine(line, row.storeId))) {
        return `يوجد مرجع متغير صنف غير صالح في جدول ${tableName}`
      }
    }
  }
  for (const tableName of ['damages', 'stockMovements', 'stockCounts'] as const) {
    for (const row of tables[tableName] as Array<Record<string, unknown>>) {
      if (row.variantId != null) {
        const variant = findOwned('productVariants', row.variantId, row.storeId) as Record<string, unknown> | undefined
        if (!variant || variant.productId !== row.productId) {
          return `يوجد مرجع متغير صنف غير صالح في جدول ${tableName}`
        }
      }
    }
  }

  // Historical archives may omit some referenced rows (including legacy
  // invoice/product references). Do not invent or delete those records. Reject
  // a reference only when its actual target is present in another store.
  const referenceTables = ['products', 'customers', 'suppliers', 'sales', 'purchases', 'payments', 'debts'] as const
  const ownerByTable = new Map<string, Map<unknown, unknown>>(referenceTables.map(name => [
    name, new Map((tables[name] as Array<Record<string, unknown>>).map(row => [row.id, row.storeId])),
  ]))
  const crossesStore = (table: string, id: unknown, storeId: unknown): boolean => {
    const owners = ownerByTable.get(table)
    return Boolean(owners?.has(id) && owners.get(id) !== storeId)
  }
  const references = [
    ['sales', 'customerId', 'customers'],
    ['purchases', 'supplierId', 'suppliers'],
    ['saleReturns', 'saleId', 'sales'],
    ['purchaseReturns', 'purchaseId', 'purchases'],
    ['paymentAllocations', 'paymentId', 'payments'],
    ['paymentAllocations', 'debtId', 'debts'],
    ['suspendedCarts', 'customerId', 'customers'],
    ['damages', 'productId', 'products'],
    ['stockMovements', 'productId', 'products'],
    ['stockCounts', 'productId', 'products'],
  ] as const
  for (const [table, field, target] of references) {
    for (const row of tables[table] as Array<Record<string, unknown>>) {
      if (crossesStore(target, row[field], row.storeId)) return `يوجد مرجع تابع لمحل آخر في جدول ${table}`
    }
  }
  for (const table of ['debts', 'payments'] as const) {
    for (const row of tables[table] as Array<Record<string, unknown>>) {
      const target = row.partyType === 'customer' ? 'customers' : row.partyType === 'supplier' ? 'suppliers' : undefined
      if (target && crossesStore(target, row.partyId, row.storeId)) return `يوجد مرجع تابع لمحل آخر في جدول ${table}`
    }
  }
  for (const table of ['sales', 'purchases', 'saleReturns', 'purchaseReturns', 'suspendedCarts'] as const) {
    for (const row of tables[table] as Array<Record<string, unknown>>) {
      for (const line of row.lines as Array<Record<string, unknown>>) {
        if (crossesStore('products', line.productId, row.storeId)) return `يوجد مرجع تابع لمحل آخر في جدول ${table}`
      }
    }
  }

  for (const term of tables.employeePayTerms as Array<Record<string, unknown>>) {
    if (!findOwned('employees', term.employeeId, term.storeId)) {
      return 'يوجد بند أجر مرتبط بموظف غير موجود أو تابع لمحل آخر'
    }
  }
  for (const entry of tables.employeeWorkEntries as Array<Record<string, unknown>>) {
    const employee = findOwned('employees', entry.employeeId, entry.storeId)
    const term = findOwned('employeePayTerms', entry.payTermId, entry.storeId) as Record<string, unknown> | undefined
    if (!employee || !term || term.employeeId !== entry.employeeId) {
      return 'يوجد سجل دوام مرتبط بموظف أو بند أجر غير متطابق'
    }
  }
  for (const entry of tables.employeeLedgerEntries as Array<Record<string, unknown>>) {
    if (!findOwned('employees', entry.employeeId, entry.storeId)) {
      return 'يوجد قيد موظف مرتبط بموظف غير موجود أو تابع لمحل آخر'
    }
    if (entry.workEntryId != null) {
      const workEntry = findOwned('employeeWorkEntries', entry.workEntryId, entry.storeId) as Record<string, unknown> | undefined
      if (!workEntry || workEntry.employeeId !== entry.employeeId) {
        return 'يوجد قيد موظف مرتبط بسجل دوام غير متطابق'
      }
    }
    for (const reference of [entry.relatedEntryId, entry.reversalOfId]) {
      if (reference != null) {
        const related = findOwned('employeeLedgerEntries', reference, entry.storeId) as Record<string, unknown> | undefined
        if (!related || related.employeeId !== entry.employeeId) {
          return 'يوجد قيد موظف مرتبط بقيد آخر غير متطابق'
        }
      }
    }
  }

  const ledgerById = new Map(
    (tables.employeeLedgerEntries as Array<Record<string, unknown>>).map((entry) => [String(entry.id), entry]),
  )
  const reversedEntryIds = new Set<string>()
  for (const entry of tables.employeeLedgerEntries as Array<Record<string, unknown>>) {
    if (entry.movementType !== 'reversal') continue
    const originalId = typeof entry.reversalOfId === 'string' ? entry.reversalOfId : ''
    const original = ledgerById.get(originalId)
    if (!original || original.movementType === 'reversal' ||
        original.storeId !== entry.storeId || original.employeeId !== entry.employeeId ||
        entry.amountYer !== original.amountYer ||
        entry.payableDelta !== -(original.payableDelta as number) ||
        entry.advanceBalanceDelta !== -(original.advanceBalanceDelta as number) ||
        reversedEntryIds.has(originalId)) {
      return 'يوجد قيد عكس لا يطابق الحركة الأصلية أو يحاول عكسها أكثر من مرة'
    }
    reversedEntryIds.add(originalId)
  }

  for (const cursor of tables.syncCursors as Array<Record<string, unknown>>) {
    if (!Number.isSafeInteger(cursor.revision) || (cursor.revision as number) < 0) {
      return 'يوجد مؤشر مزامنة برقم مراجعة غير صالح'
    }
  }
  const outboxKeysByStore = new Map<unknown, Set<string>>()
  for (const event of tables.syncOutbox as Array<Record<string, unknown>>) {
    if (typeof event.idempotencyKey !== 'string' || !event.idempotencyKey.trim() ||
        !['pending', 'processing', 'conflict'].includes(String(event.status)) ||
        !Number.isSafeInteger(event.attempts) || (event.attempts as number) < 0 ||
        !event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) {
      return 'يوجد حدث مزامنة غير صالح أو يفتقد هوية منع التكرار'
    }
    const keys = outboxKeysByStore.get(event.storeId) ?? new Set<string>()
    if (keys.has(event.idempotencyKey)) {
      return 'يوجد مفتاح مزامنة مكرر للمحل نفسه؛ يلزم مراجعة العمليات دون حذفها'
    }
    keys.add(event.idempotencyKey)
    outboxKeysByStore.set(event.storeId, keys)
  }
  for (const intent of tables.operationIntents as Array<Record<string, unknown>>) {
    if (typeof intent.idempotencyKey !== 'string' || !intent.idempotencyKey.trim() ||
        typeof intent.operationType !== 'string' || !intent.operationType.trim() ||
        !['executing', 'needs_review', 'completed', undefined].includes(intent.executionState as string | undefined)) {
      return 'توجد نية عملية غير صالحة أو تفتقد مفتاح منع التكرار'
    }
  }
  return null
}

export async function createSameDeviceRecoveryBackup(deviceId: string): Promise<SameDeviceRecoveryBackup> {
  if (typeof deviceId !== 'string' || !deviceId.trim() || deviceId.length > 256) {
    throw new Error('A stable device identifier is required for same-device recovery')
  }
  const inventory = validateBackupTableInventory(getLiveTableNames())
  if (!inventory.valid) throw new Error('Dexie table inventory does not match the backup manifest')

  const tables: Record<string, unknown[]> = {}
  await db.transaction('r', db.tables as never, async () => {
    for (const tableName of getLiveTableNames()) {
      tables[tableName] = await db.table(tableName).toArray()
    }
  })

  const rowError = validateRows(tables)
  if (rowError) throw new Error(rowError)

  const unsigned = {
    app: 'daftar-al-mahall' as const,
    formatVersion: SAME_DEVICE_BACKUP_FORMAT_VERSION,
    manifestVersion: BACKUP_TABLE_MANIFEST_VERSION,
    mode: 'same_device_recovery' as const,
    deviceId,
    exportedAt: new Date().toISOString(),
    tables,
  }
  return { ...unsigned, checksum: await sha256(unsigned) }
}

export async function validateSameDeviceRecoveryBackup(
  value: unknown,
  expectedDeviceId: string,
): Promise<RecoveryValidation> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { valid: false, message: 'ملف الاستعادة غير صالح' }
  }
  const candidate = value as Partial<SameDeviceRecoveryBackup>
  const allowedEnvelopeKeys = ['app', 'formatVersion', 'manifestVersion', 'mode', 'deviceId', 'exportedAt', 'tables', 'checksum']
  if (Object.keys(value as Record<string, unknown>).some((key) => !allowedEnvelopeKeys.includes(key)) ||
      allowedEnvelopeKeys.some((key) => !Object.prototype.hasOwnProperty.call(value, key))) {
    return { valid: false, message: 'حقول ملف الاستعادة لا تطابق البنية المعتمدة' }
  }
  if (candidate.app !== 'daftar-al-mahall' ||
      candidate.formatVersion !== SAME_DEVICE_BACKUP_FORMAT_VERSION ||
      candidate.manifestVersion !== BACKUP_TABLE_MANIFEST_VERSION ||
      candidate.mode !== 'same_device_recovery') {
    return { valid: false, message: 'إصدار أو نوع نسخة الاستعادة غير مدعوم' }
  }
  if (typeof expectedDeviceId !== 'string' || !expectedDeviceId.trim() || expectedDeviceId.length > 256 ||
      typeof candidate.deviceId !== 'string' || candidate.deviceId !== expectedDeviceId) {
    return { valid: false, message: 'هذه النسخة لا تخص هوية هذا الجهاز؛ رُفضت الاستعادة' }
  }
  if (typeof candidate.exportedAt !== 'string' || !Number.isFinite(Date.parse(candidate.exportedAt))) {
    return { valid: false, message: 'تاريخ إنشاء النسخة غير صالح' }
  }
  if (!candidate.tables || typeof candidate.tables !== 'object' || Array.isArray(candidate.tables)) {
    return { valid: false, message: 'بيانات جداول النسخة غير صالحة' }
  }

  const inventory = validateBackupTableInventory(Object.keys(candidate.tables))
  if (!inventory.valid) {
    return { valid: false, message: 'قائمة جداول النسخة لا تطابق مخطط الجهاز الحالي' }
  }
  for (const name of getLiveTableNames()) {
    if (!Array.isArray(candidate.tables[name])) {
      return { valid: false, message: `جدول مفقود أو غير صالح: ${name}` }
    }
  }

  let rowError: string | null
  try {
    rowError = validateRows(candidate.tables as Record<string, unknown[]>)
  } catch {
    return { valid: false, message: 'تعذر التحقق من بنية سجلات النسخة' }
  }
  if (rowError) return { valid: false, message: rowError }

  if (typeof candidate.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(candidate.checksum)) {
    return { valid: false, message: 'بصمة سلامة النسخة غير صالحة' }
  }
  const { checksum, ...unsigned } = candidate as SameDeviceRecoveryBackup
  let calculated: string
  try {
    calculated = await sha256(unsigned)
  } catch {
    return { valid: false, message: 'تعذر التحقق من بصمة سلامة النسخة' }
  }
  if (calculated !== checksum) return { valid: false, message: 'فشل التحقق من بصمة سلامة محتوى النسخة' }

  return { valid: true, message: 'النسخة صالحة لاستعادة الجهاز نفسه', backup: candidate as SameDeviceRecoveryBackup }
}

/**
 * Destructive full-database replacement. The caller must obtain explicit user
 * confirmation and supply the stable device identity from its trusted source.
 * All 30 tables are replaced in one IndexedDB transaction or none are.
 */
export async function restoreSameDeviceRecoveryBackup(
  value: unknown,
  expectedDeviceId: string,
): Promise<number> {
  const validation = await validateSameDeviceRecoveryBackup(value, expectedDeviceId)
  if (!validation.valid || !validation.backup) throw new Error(validation.message)

  const backup = validation.backup
  const tableNames = getLiveTableNames()
  const restoredRows = tableNames.reduce((total, name) => total + backup.tables[name].length, 0)

  await db.transaction('rw', db.tables as never, async () => {
    // Explicit full replacement is not permission to silently discard a newer
    // unsynchronized operation. Check within the same write transaction so a
    // competing local writer cannot insert an event between check and clear.
    const currentEvents = await db.syncOutbox.toArray()
    const currentIntents = await db.operationIntents.toArray()
    if (currentEvents.some(event => event.status === 'processing' &&
        (!event.leaseExpiresAt || Date.parse(event.leaseExpiresAt) > Date.now()))) {
      throw new Error('توجد مزامنة قيد التنفيذ؛ أوقفها قبل الاستعادة. لم نغيّر البيانات.')
    }
    for (const [name, current] of [
      ['syncOutbox', currentEvents],
      ['operationIntents', currentIntents],
    ] as const) {
      const archived = new Map(backup.tables[name].map(raw => {
        const row = raw as Record<string, unknown>
        return [row.id, canonicalJson(row)]
      }))
      if (current.some(row => archived.get(row.id) !== canonicalJson(row))) {
        throw new Error('توجد عمليات محلية أحدث أو مختلفة عن النسخة؛ احتفظنا بها. صدّر نسخة حديثة وراجع العمليات قبل الاستعادة.')
      }
    }
    // Acknowledged events no longer live in the Outbox. Also protect the
    // durable cursor, mappings and every surviving business/audit row from
    // rollback. An archive may fill missing rows, never replace a divergent
    // surviving row or remove a store that was created after export.
    const archivedCursors = new Map(backup.tables.syncCursors.map(raw => {
      const row = raw as Record<string, unknown>
      return [row.storeId, row.revision]
    }))
    for (const cursor of await db.syncCursors.toArray()) {
      const revision = archivedCursors.get(cursor.storeId)
      if (typeof revision !== 'number' || revision < cursor.revision) {
        throw new Error('مؤشر المزامنة الحالي أحدث من النسخة أو غير موجود فيها؛ لم نغيّر البيانات.')
      }
    }
    for (const name of tableNames) {
      if (name === 'syncOutbox' || name === 'operationIntents' || name === 'syncCursors') continue
      const archived = new Map(backup.tables[name].map(raw => {
        const row = raw as Record<string, unknown>
        return [row.id, canonicalJson(row)]
      }))
      const current = await db.table(name).toArray()
      if (current.some(row => archived.get(row.id) !== canonicalJson(row))) {
        throw new Error('توجد سجلات محلية أحدث أو مختلفة عن النسخة في ' + name + '؛ لم نغيّر البيانات.')
      }
    }
    for (const name of tableNames) await db.table(name).clear()

    for (const name of tableNames) {
      const rows = backup.tables[name].map((row) => {
        if (name !== 'syncOutbox') return row
        const record = { ...(row as Record<string, unknown>) }
        if (record.status === 'processing') {
          record.status = 'pending'
          delete record.leaseExpiresAt
          delete record.leaseToken
        }
        return record
      })
      if (rows.length) await db.table(name).bulkPut(rows)
    }
  })

  return restoredRows
}


/** Convenience export bound to this browser's durable application identity. */
export async function createCurrentDeviceRecoveryBackup(): Promise<SameDeviceRecoveryBackup> {
  return createSameDeviceRecoveryBackup(await getStableDeviceId())
}

/** Validate an archive against this browser's durable application identity. */
export async function validateCurrentDeviceRecoveryBackup(value: unknown): Promise<RecoveryValidation> {
  return validateSameDeviceRecoveryBackup(value, await getStableDeviceId())
}

/** Destructive full replacement after matching this browser's durable identity. */
export async function restoreCurrentDeviceRecoveryBackup(value: unknown): Promise<number> {
  return restoreSameDeviceRecoveryBackup(value, await getStableDeviceId())
}
