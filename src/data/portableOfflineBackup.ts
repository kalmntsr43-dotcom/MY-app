import { db } from './db'
import {
  BACKUP_TABLE_MANIFEST_VERSION,
  getBackupTableDisposition,
  validateBackupTableInventory,
} from './backupManifest'
import { validateSameDeviceRecoveryTables, type SameDeviceRecoveryBackup } from './sameDeviceRecoveryBackup'

export const PORTABLE_BACKUP_FORMAT_VERSION = 1

export interface PortableOfflineBackup {
  app: 'daftar-al-mahall'
  formatVersion: number
  manifestVersion: number
  mode: 'portable_offline_transfer'
  exportedAt: string
  tables: Record<string, unknown[]>
  checksum: string
}

export interface PortableBackupValidation {
  valid: boolean
  message: string
  backup?: PortableOfflineBackup
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('تحتوي النسخة على رقم غير صالح')
    return value
  }
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new Error('تحتوي النسخة على تاريخ غير صالح')
    return value.toISOString()
  }
  if (Array.isArray(value)) return value.map((item) => item === undefined ? null : canonicalize(item))
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = (value as Record<string, unknown>)[key]
      if (item !== undefined) output[key] = canonicalize(item)
    }
    return output
  }
  throw new Error('تحتوي النسخة على قيمة لا يمكن حفظها بأمان')
}

function canonicalJson(value: unknown): string {
  const result = JSON.stringify(canonicalize(value))
  if (typeof result !== 'string') throw new Error('تعذر تجهيز بيانات النسخة')
  return result
}

async function checksum(value: unknown): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('SHA-256 غير متاح في هذا المتصفح')
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonicalJson(value)),
  )
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function liveTableNames(): string[] {
  return db.tables.map((table) => table.name)
}

function withDeviceTablesExcluded(tables: Record<string, unknown[]>): Record<string, unknown[]> {
  return {
    ...tables,
    syncOutbox: [],
    syncEntityMappings: [],
    syncCursors: [],
    operationIntents: [],
  }
}

function removeSetupBootstrapMarkers(rows: unknown[], storeIds: Set<string>): unknown[] {
  return rows.filter((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return true
    const row = raw as Record<string, unknown>
    return !(row.storeId === 'setup' && row.operation === 'opening' &&
      typeof row.referenceId === 'string' && storeIds.has(row.referenceId))
  })
}

function preparePortableTables(source: Record<string, unknown[]>): Record<string, unknown[]> {
  const disposition = getBackupTableDisposition('portable_offline_transfer')
  const stores = source.stores.map((raw) => {
    const store = { ...(raw as Record<string, unknown>) }
    delete store.ownerUserId
    delete store.cacheAccess
    delete store.syncBootstrap
    return { ...store, syncStatus: 'pending_link' }
  })
  const storeIds = new Set(stores.map((row) => String((row as Record<string, unknown>).id)))
  const output: Record<string, unknown[]> = {}
  for (const name of disposition.included) {
    if (name === 'stores') output[name] = stores
    else if (name === 'operations') output[name] = removeSetupBootstrapMarkers(source[name], storeIds)
    else output[name] = source[name]
  }
  return output
}

function validatePortableTables(tables: Record<string, unknown[]>): string | null {
  const disposition = getBackupTableDisposition('portable_offline_transfer')
  const expected = [...disposition.included].sort()
  const actual = Object.keys(tables).sort()
  if (expected.length !== actual.length || expected.some((name, index) => name !== actual[index])) {
    return 'قائمة جداول النقل لا تطابق الجداول التجارية المعتمدة'
  }
  if (disposition.excluded.some((entry) => Object.prototype.hasOwnProperty.call(tables, entry.name))) {
    return 'لا يجوز تضمين هوية أو حالة مزامنة الجهاز المصدر في النقل'
  }
  if (!Array.isArray(tables.stores) || tables.stores.length === 0) return 'النسخة لا تحتوي على محلات'
  for (const raw of tables.stores) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'بيانات أحد المحلات غير صالحة'
    const store = raw as Record<string, unknown>
    if (store.syncStatus !== 'pending_link' || store.ownerUserId !== undefined || store.syncBootstrap !== undefined || store.cacheAccess !== undefined) {
      return 'يجب أن تصل المحلات المنقولة دون مالك حساب أو نقطة مزامنة من الجهاز القديم'
    }
  }
  const complete = withDeviceTablesExcluded(tables)
  const rowError = validateSameDeviceRecoveryTables(complete)
  if (rowError) return rowError
  for (const raw of tables.operations) {
    const row = raw as Record<string, unknown>
    if (row.storeId === 'setup' && row.operation === 'opening') {
      return 'تحتوي النسخة على علامة إعداد قديمة قد تسمح ببدء ربط تلقائي؛ أُوقف النقل'
    }
  }
  return null
}

export async function createPortableOfflineBackup(authorizeSource?: (stores: readonly unknown[]) => void): Promise<PortableOfflineBackup> {
  const inventory = validateBackupTableInventory(liveTableNames())
  if (!inventory.valid) throw new Error('مخطط قاعدة البيانات لا يطابق بيان جداول النسخ؛ أوقفنا التصدير')

  const source: Record<string, unknown[]> = {}
  await db.transaction('r', db.tables as never, async () => {
    for (const name of liveTableNames()) source[name] = await db.table(name).toArray()
  })

  // Authorize the exact immutable snapshot that will be serialized, before
  // stripping owner identity. A second read could expose a concurrent change.
  authorizeSource?.(source.stores)
  return buildPortableFromSource(source)
}

/** Convert the captured same-device archive, without rereading live tables. */
export async function createPortableFromRecoverySnapshot(source: SameDeviceRecoveryBackup): Promise<PortableOfflineBackup> {
  const rowError = validateSameDeviceRecoveryTables(source.tables)
  if (rowError) throw new Error(rowError)
  return buildPortableFromSource(source.tables)
}

async function buildPortableFromSource(source: Record<string, unknown[]>): Promise<PortableOfflineBackup> {
  if (source.syncOutbox.length > 0) {
    throw new Error('لا يمكن النقل: توجد أحداث مزامنة معلقة أو قيد التنفيذ أو متعارضة. أكمل المزامنة أو حل التعارضات أولاً.')
  }
  if (source.operationIntents.length > 0) {
    throw new Error('لا يمكن النقل: توجد عمليات لم يتم إقرار استلام نتائجها. راجع العمليات المعلقة أولاً.')
  }
  const stores = source.stores as Array<Record<string, unknown>>
  if (stores.length === 0) throw new Error('لا توجد محلات لنقلها')
  for (const store of stores) {
    if (store.syncStatus !== 'linked' || !source.syncCursors.some((raw) => {
      const cursor = raw as Record<string, unknown>
      return cursor.storeId === store.id && typeof cursor.revision === 'number' && Number.isSafeInteger(cursor.revision) && cursor.revision >= 0
    })) {
      throw new Error('لا يمكن النقل قبل اكتمال الربط السحابي ووجود مؤشر مزامنة موثوق لكل محل.')
    }
  }

  const tables = preparePortableTables(source)
  const rowError = validatePortableTables(tables)
  if (rowError) throw new Error(rowError)

  const unsigned = {
    app: 'daftar-al-mahall' as const,
    formatVersion: PORTABLE_BACKUP_FORMAT_VERSION,
    manifestVersion: BACKUP_TABLE_MANIFEST_VERSION,
    mode: 'portable_offline_transfer' as const,
    exportedAt: new Date().toISOString(),
    tables,
  }
  return { ...unsigned, checksum: await checksum(unsigned) }
}

export async function validatePortableOfflineBackup(value: unknown): Promise<PortableBackupValidation> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { valid: false, message: 'ملف النقل غير صالح' }
  }
  const candidate = value as Partial<PortableOfflineBackup>
  const allowed = ['app', 'formatVersion', 'manifestVersion', 'mode', 'exportedAt', 'tables', 'checksum']
  const keys = Object.keys(value as Record<string, unknown>)
  if (keys.length !== allowed.length || keys.some((key) => !allowed.includes(key)) ||
      allowed.some((key) => !Object.prototype.hasOwnProperty.call(value, key))) {
    return { valid: false, message: 'حقول ملف النقل لا تطابق البنية المعتمدة' }
  }
  if (candidate.app !== 'daftar-al-mahall' ||
      candidate.formatVersion !== PORTABLE_BACKUP_FORMAT_VERSION ||
      candidate.manifestVersion !== BACKUP_TABLE_MANIFEST_VERSION ||
      candidate.mode !== 'portable_offline_transfer') {
    return { valid: false, message: 'إصدار أو نوع ملف النقل غير مدعوم' }
  }
  if (typeof candidate.exportedAt !== 'string' || !Number.isFinite(Date.parse(candidate.exportedAt))) {
    return { valid: false, message: 'تاريخ إنشاء ملف النقل غير صالح' }
  }
  if (!candidate.tables || typeof candidate.tables !== 'object' || Array.isArray(candidate.tables)) {
    return { valid: false, message: 'جداول ملف النقل غير صالحة' }
  }
  const tables = candidate.tables as Record<string, unknown[]>
  const rowError = validatePortableTables(tables)
  if (rowError) return { valid: false, message: rowError }
  if (typeof candidate.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(candidate.checksum)) {
    return { valid: false, message: 'بصمة سلامة ملف النقل غير صالحة' }
  }
  const { checksum: supplied, ...unsigned } = candidate as PortableOfflineBackup
  let calculated: string
  try {
    calculated = await checksum(unsigned)
  } catch {
    return { valid: false, message: 'تعذر التحقق من بصمة ملف النقل' }
  }
  if (calculated !== supplied) return { valid: false, message: 'فشل التحقق من بصمة ملف النقل؛ قد تكون البيانات تغيرت' }
  return { valid: true, message: 'ملف النقل صالح، ولا يحتوي على هوية مزامنة الجهاز المصدر', backup: candidate as PortableOfflineBackup }
}

export async function restorePortableOfflineBackup(value: unknown): Promise<number> {
  const validation = await validatePortableOfflineBackup(value)
  if (!validation.valid || !validation.backup) throw new Error(validation.message)
  const backup = validation.backup
  const names = liveTableNames()
  const disposition = getBackupTableDisposition('portable_offline_transfer')
  const restoredRows = disposition.included.reduce((total, name) => total + backup.tables[name].length, 0)

  await db.transaction('rw', db.tables as never, async () => {
    for (const name of names) {
      if (await db.table(name).count() !== 0) {
        throw new Error('لا يمكن الاستيراد: قاعدة هذا الجهاز ليست فارغة. لم نغيّر أي بيانات.')
      }
    }
    for (const name of disposition.included) {
      const rows = backup.tables[name]
      if (rows.length) await db.table(name).bulkAdd(rows)
    }
  })
  return restoredRows
}

/** Remove only an unchanged, previously imported, ownerless portable copy.
 * Never delete linked data, queued work, a cursor or another store. The caller
 * verifies current cloud owner membership and explicitly confirms the reset.
 * This does not mutate Supabase or replay historical business events.
 */
export async function discardExactImportedPortableStore(value: unknown, storeId: string): Promise<number> {
  const validation = await validatePortableOfflineBackup(value)
  if (!validation.valid || !validation.backup) throw new Error(validation.message)
  const backup = validation.backup
  if (!backup.tables.stores.some(raw => (raw as {id:string}).id === storeId)) throw new Error('المحل غير موجود في ملف النقل.')
  if (!validateBackupTableInventory(liveTableNames()).valid) throw new Error('مخطط قاعدة البيانات لا يطابق بيان النسخ.')
  const included = getBackupTableDisposition('portable_offline_transfer').included
  return db.transaction('rw', db.tables as never, async () => {
    const store = await db.stores.get(storeId)
    if (!store) {
      for (const name of liveTableNames().filter(name=>name!=='stores')) {
        if (await db.table(name).where('storeId').equals(storeId).count()) throw new Error('توجد سجلات محلية دون تعريف المحل؛ لم نحذف أي سجل.')
      }
      return 0
    }
    if (store.syncStatus !== 'pending_link' || store.ownerUserId !== undefined || store.syncBootstrap !== undefined || store.cacheAccess !== undefined) {
      throw new Error('هذا ليس محل نقل محلياً غير مربوط؛ لم نحذف أي سجل.')
    }
    if (await db.syncCursors.get(storeId) ||
        await db.syncEntityMappings.where('storeId').equals(storeId).count() ||
        await db.syncOutbox.where('storeId').equals(storeId).count() ||
        await db.operationIntents.where('storeId').equals(storeId).count() ||
        await db.operations.where('referenceId').equals(storeId).filter(row => row.storeId === 'setup').count()) {
      throw new Error('توجد هوية ربط أو عمليات محلية محفوظة؛ لم نحذف أي سجل.')
    }
    const removals: Array<{name:string;ids:string[]}> = []
    for (const name of included) {
      const current = name === 'stores' ? [store] : await db.table(name).where('storeId').equals(storeId).toArray()
      const original = backup.tables[name].filter(raw => {
        const row = raw as Record<string,unknown>
        return name === 'stores' ? row.id === storeId : row.storeId === storeId
      })
      const rows = new Map(original.map(raw => [(raw as {id:string}).id,canonicalJson(raw)]))
      if (current.length !== original.length || current.some(row => rows.get(row.id) !== canonicalJson(row))) {
        throw new Error('تغيّرت النسخة المحلية منذ الاستيراد؛ لم نحذف أي سجل. احتفظ بالبيانات للمراجعة.')
      }
      removals.push({name,ids:current.map(row=>row.id as string)})
    }
    let removed = 0
    for (const {name,ids} of removals) {
      if (ids.length) await db.table(name).bulkDelete(ids)
      removed += ids.length
    }
    return removed
  })
}
