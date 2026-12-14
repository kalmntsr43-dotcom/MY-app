export interface SnapshotRow {
  ordinal: number
  entity_type: string
  entity_id: string
  row_data: Record<string, unknown>
}

export interface StoreSnapshot {
  snapshotId: string
  storeId: string
  totalRows: number
  baseRevision: number
  rows: SnapshotRow[]
  createdAt: string
  expiresAt: string
}

interface RpcResponse {
  data: unknown
  error: unknown
}

export interface SnapshotRpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResponse>
}

const MAX_SNAPSHOT_ROWS = 100_000
const DEFAULT_PAGE_SIZE = 250
const MAX_PAGE_SIZE = 500

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`استجابة ${label} من الخادم غير صالحة.`)
  }
  return value as Record<string, unknown>
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`استجابة المزامنة تفتقد ${label}.`)
  }
  return value
}

function requiredInteger(value: unknown, label: string, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`قيمة ${label} في استجابة المزامنة غير صالحة.`)
  }
  return value
}

function parseSnapshotRow(value: unknown): SnapshotRow {
  const row = asRecord(value, 'صف اللقطة')
  const rowData = asRecord(row.row_data, 'بيانات صف اللقطة')
  return {
    ordinal: requiredInteger(row.ordinal, 'ترتيب الصف', 1),
    entity_type: requiredString(row.entity_type, 'نوع السجل'),
    entity_id: requiredString(row.entity_id, 'معرّف السجل'),
    row_data: rowData,
  }
}

function throwRpcError(error: unknown, fallback: string): never {
  if (error instanceof Error && error.message) throw error
  throw new Error(fallback)
}

/**
 * Downloads a server-materialized snapshot without writing into Dexie.
 * Callers must validate and stage the complete result before local hydration.
 */
// A completed snapshot request key is tombstoned by the server. A fresh
// restoration (including on another browser) must never reuse a fixed key.
// The distinct first-link checkpoint retains its own durable replay key.
export function createStoreRestoreRequestKey(): string {
  return `device-restore:${crypto.randomUUID()}`
}

export async function downloadStoreSnapshot(
  client: SnapshotRpcClient,
  storeId: string,
  requestKey: string,
  pageSize = DEFAULT_PAGE_SIZE,
): Promise<StoreSnapshot> {
  if (!storeId.trim() || !requestKey.trim()) {
    throw new Error('بيانات طلب استعادة المحل غير مكتملة.')
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new Error('حجم صفحة استعادة البيانات غير صالح.')
  }

  const { data: startData, error: startError } = await client.rpc('begin_store_snapshot', {
    p_store_id: storeId,
    p_request_key: requestKey,
  })
  if (startError) throwRpcError(startError, 'تعذر بدء تنزيل بيانات المحل.')

  const start = asRecord(startData, 'بدء اللقطة')
  const snapshotId = requiredString(start.snapshot_id, 'معرّف اللقطة')
  const returnedStoreId = requiredString(start.store_id, 'معرّف المحل')
  const totalRows = requiredInteger(start.total_rows, 'عدد صفوف اللقطة')
  const baseRevision = requiredInteger(start.base_revision, 'رقم مراجعة اللقطة')
  const createdAt = requiredString(start.created_at, 'وقت إنشاء اللقطة')
  const expiresAt = requiredString(start.expires_at, 'وقت انتهاء اللقطة')

  if (returnedStoreId !== storeId || totalRows > MAX_SNAPSHOT_ROWS ||
      !Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(expiresAt))) {
    throw new Error('بيانات لقطة المحل لا تطابق الطلب أو تجاوزت الحدود الآمنة.')
  }

  const rows: SnapshotRow[] = []
  const seenEntities = new Map<string, Set<string>>()
  let cursor = 0
  let done = totalRows === 0

  while (!done) {
    const { data: pageData, error: pageError } = await client.rpc('read_store_snapshot', {
      p_snapshot_id: snapshotId,
      p_after_ordinal: cursor,
      p_page_size: pageSize,
    })
    if (pageError) throwRpcError(pageError, 'تعذر تنزيل صفحة من بيانات المحل.')

    const page = asRecord(pageData, 'صفحة اللقطة')
    if (page.snapshot_id !== snapshotId || page.store_id !== storeId ||
        page.total_rows !== totalRows || page.base_revision !== baseRevision || !Array.isArray(page.rows)) {
      throw new Error('تغيرت هوية اللقطة أو عدد سجلاتها أثناء التنزيل.')
    }

    const pageRows = page.rows.map(parseSnapshotRow)
    if (pageRows.length === 0 || pageRows.length > pageSize) {
      throw new Error('استلمنا صفحة ناقصة أو أكبر من الحد المسموح.')
    }

    for (const row of pageRows) {
      if (row.ordinal !== cursor + 1) {
        throw new Error('تسلسل صفحات الاستعادة غير مكتمل؛ أوقفنا الاستعادة لحماية البيانات.')
      }
      const seenIds = seenEntities.get(row.entity_type) ?? new Set<string>()
      if (seenIds.has(row.entity_id)) {
        throw new Error('تحتوي لقطة المحل على سجل مكرر؛ أوقفنا الاستعادة لحماية البيانات.')
      }
      seenIds.add(row.entity_id)
      seenEntities.set(row.entity_type, seenIds)
      rows.push(row)
      cursor = row.ordinal
    }

    const nextOrdinal = requiredInteger(page.next_ordinal, 'مؤشر الصفحة')
    if (nextOrdinal !== cursor || typeof page.done !== 'boolean' ||
        page.done !== (cursor >= totalRows)) {
      throw new Error('مؤشر اكتمال الاستعادة غير متطابق مع السجلات المستلمة.')
    }
    done = page.done
  }

  if (rows.length !== totalRows) {
    throw new Error('عدد السجلات المستلمة لا يطابق العدد الذي ثبته الخادم.')
  }

  const { error: finishError } = await client.rpc('finish_store_snapshot', {
    p_snapshot_id: snapshotId,
  })
  if (finishError) throwRpcError(finishError, 'تم تنزيل البيانات لكن تعذر إغلاق جلسة اللقطة.')

  return { snapshotId, storeId, totalRows, baseRevision, rows, createdAt, expiresAt }
}
