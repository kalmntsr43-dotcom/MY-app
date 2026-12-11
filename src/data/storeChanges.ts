export type StoreChangeEntityType =
  | 'store' | 'product' | 'productVariant' | 'customer' | 'supplier' | 'cashAccount' | 'cashMovement'
  | 'expense' | 'sale' | 'saleLine' | 'purchase' | 'purchaseLine' | 'debt'
  | 'payment' | 'paymentAllocation' | 'stockMovement' | 'stockCount' | 'damage'
  | 'saleReturn' | 'saleReturnLine' | 'purchaseReturn' | 'purchaseReturnLine'
  | 'dayClose' | 'suspendedCart'
  | 'employee' | 'employeePayTerm' | 'employeeWorkEntry' | 'employeeLedgerEntry'

export interface StoreChange {
  sequenceNo: number
  entityType: StoreChangeEntityType
  entityId: string
  operation: 'upsert' | 'delete'
  rowData: Record<string, unknown>
}

export interface StoreChangeTransaction {
  revision: number
  transactionId: number
  committedAt: string
  changes: StoreChange[]
  roleProjected?: true
}

export interface StoreChangesResult {
  storeId: string
  afterRevision: number
  nextRevision: number
  currentRevision: number
  transactions: StoreChangeTransaction[]
  hasMore: boolean
}

interface RpcResponse {
  data: unknown
  error: unknown
}

export interface StoreChangesRpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResponse>
}

export const SUPPORTED_STORE_CHANGE_ENTITY_TYPES: StoreChangeEntityType[] = [
  'store','product','productVariant','customer','supplier','cashAccount','cashMovement','expense',
  'sale','saleLine','purchase','purchaseLine','debt','payment','paymentAllocation',
  'stockMovement','stockCount','damage','saleReturn','saleReturnLine',
  'purchaseReturn','purchaseReturnLine','dayClose','suspendedCart',
  'employee','employeePayTerm','employeeWorkEntry','employeeLedgerEntry',
]
const ENTITY_TYPES = new Set<StoreChangeEntityType>(SUPPORTED_STORE_CHANGE_ENTITY_TYPES)
const DEFAULT_TRANSACTION_LIMIT = 50
const MAX_TRANSACTION_LIMIT = 100
const MAX_PAGES = 100
const MAX_TRANSACTIONS = 10_000

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`استجابة ${label} من الخادم غير صالحة.`)
  }
  return value as Record<string, unknown>
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`استجابة المزامنة تفتقد ${label}.`)
  return value
}

function requiredInteger(value: unknown, label: string, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`قيمة ${label} في استجابة المزامنة غير صالحة.`)
  }
  return value
}

function throwRpcError(error: unknown): never {
  if (error instanceof Error && error.message) throw error
  throw new Error('تعذر تنزيل تغييرات المحل من الخادم.')
}

function parseChange(value: unknown, previousSequence: number): StoreChange {
  const row = asRecord(value, 'التغيير')
  const sequenceNo = requiredInteger(row.sequence_no, 'ترتيب التغيير', 1)
  if (sequenceNo <= previousSequence) throw new Error('ترتيب تغييرات المعاملة غير متتابع.')
  const entityType = requiredString(row.entity_type, 'نوع السجل') as StoreChangeEntityType
  if (!ENTITY_TYPES.has(entityType)) throw new Error(`نوع سجل غير مدعوم في المزامنة: ${entityType}.`)
  const entityId = requiredString(row.entity_id, 'معرّف السجل')
  const operation = row.operation
  if (operation !== 'upsert' && operation !== 'delete') {
    throw new Error('نوع إجراء التغيير السحابي غير صالح.')
  }
  const rowData = asRecord(row.row_data, 'بيانات السجل')
  if (rowData.id !== entityId) throw new Error('معرّف التغيير لا يطابق بيانات السجل.')
  const storeId = rowData.store_id ?? rowData.id
  if (typeof storeId !== 'string' || !storeId.trim()) {
    throw new Error('التغيير السحابي لا يحدد المحل المرتبط به.')
  }
  return { sequenceNo, entityType, entityId, operation, rowData }
}

function parseTransaction(value: unknown, storeId: string, previousRevision: number, allowProjected: boolean): StoreChangeTransaction {
  const row = asRecord(value, 'معاملة التغييرات')
  const revision = requiredInteger(row.revision, 'رقم المراجعة', 1)
  if (revision !== previousRevision + 1) throw new Error('فجوة في تسلسل مراجعات المزامنة؛ أوقفنا تنزيل الصفحة قبل تطبيقها.')
  const transactionId = requiredInteger(row.transaction_id, 'معرّف معاملة قاعدة البيانات', 1)
  const committedAt = requiredString(row.committed_at, 'وقت اعتماد المعاملة')
  if (!Number.isFinite(Date.parse(committedAt))) throw new Error('وقت اعتماد معاملة المزامنة غير صالح.')
  const roleProjected = allowProjected && row.role_projected===true
  if (!Array.isArray(row.changes) || (row.changes.length === 0 && !roleProjected)) {
    throw new Error('وصلت معاملة مزامنة بلا تغييرات؛ أوقفنا التقدم بالمؤشر.')
  }
  let previousSequence = 0
  const changes = row.changes.map((item) => {
    const change = parseChange(item, previousSequence)
    previousSequence = change.sequenceNo
    const rowStoreId = change.rowData.store_id ?? change.rowData.id
    if (rowStoreId !== storeId) throw new Error('تحتوي المزامنة على تغيير من محل آخر.')
    return change
  })
  return { revision, transactionId, committedAt, changes, ...(roleProjected?{roleProjected:true as const}:{}) }
}

/**
 * Reads complete, ordered database transactions. This function does not mutate
 * Dexie. With onPage, it awaits application of each fully validated page before
 * requesting the next; the returned transactions array is then intentionally
 * empty to avoid accumulating all downloaded rows in memory. The caller must
 * atomically apply each whole revision and its cursor.
 */
export async function downloadStoreChanges(
  client: StoreChangesRpcClient,
  storeId: string,
  afterRevision: number,
  transactionLimit = DEFAULT_TRANSACTION_LIMIT,
  onPage?: (transactions: StoreChangeTransaction[]) => Promise<void>,
  expectedRole?: 'owner'|'manager'|'cashier',
): Promise<StoreChangesResult> {
  if (!storeId.trim()) throw new Error('معرّف المحل غير صالح لطلب المزامنة.')
  if (!Number.isSafeInteger(afterRevision) || afterRevision < 0) {
    throw new Error('مؤشر المزامنة المحلي غير صالح.')
  }
  if (!Number.isInteger(transactionLimit) || transactionLimit < 1 || transactionLimit > MAX_TRANSACTION_LIMIT) {
    throw new Error('حجم صفحة تغييرات المزامنة غير صالح.')
  }

  const transactions: StoreChangeTransaction[] = []
  let downloadedCount = 0
  let cursor = afterRevision
  let currentRevision = afterRevision
  let hasMore = false
  let pageCount = 0

  do {
    pageCount += 1
    const pageLimit = Math.min(transactionLimit, MAX_TRANSACTIONS - downloadedCount)
    const { data, error } = await client.rpc('read_store_changes', {
      p_store_id: storeId,
      p_after_revision: cursor,
      p_transaction_limit: pageLimit,
    })
    if (error) throwRpcError(error)

    const page = asRecord(data, 'صفحة التغييرات')
    if (page.store_id !== storeId || page.after_revision !== cursor ||
        !Array.isArray(page.transactions) || typeof page.has_more !== 'boolean') {
      throw new Error('هوية صفحة تغييرات المحل أو مؤشرها غير متطابق.')
    }
    const pageCurrentRevision = requiredInteger(page.current_revision, 'آخر مراجعة على الخادم')
    const nextRevision = requiredInteger(page.next_revision, 'مؤشر صفحة التغييرات')
    if (pageCurrentRevision < currentRevision || nextRevision < cursor || nextRevision > pageCurrentRevision) {
      throw new Error('مؤشر صفحة التغييرات خارج النطاق المتوقع.')
    }

    let pageCursor = cursor
    if(expectedRole && page.scope_role!==undefined && page.scope_role!==expectedRole)throw new Error('تغير دور المزامنة على الخادم.')
    const allowProjected=expectedRole==='cashier'&&page.scope_role==='cashier'
    const parsed = page.transactions.map((item) => {
      const transaction = parseTransaction(item, storeId, pageCursor,allowProjected)
      if (transaction.revision > nextRevision) {
        throw new Error('تجاوزت معاملة التغييرات المؤشر الذي أعاده الخادم.')
      }
      pageCursor = transaction.revision
      return transaction
    })
    if (pageCursor !== nextRevision && parsed.length > 0) {
      throw new Error('مؤشر الصفحة لا يطابق آخر معاملة مكتملة.')
    }
    if (parsed.length === 0 && nextRevision !== cursor) {
      throw new Error('تقدم مؤشر المزامنة دون إرجاع معاملات.')
    }
    if (parsed.length > pageLimit) {
      throw new Error('تجاوزت صفحة التغييرات الحجم المطلوب.')
    }
    if (page.has_more && parsed.length === 0) {
      throw new Error('صفحة تغييرات لا تحرز تقدماً تحمل مؤشراً لمتابعة التنزيل.')
    }
    if (!page.has_more && nextRevision < pageCurrentRevision) {
      throw new Error('انتهت صفحة التغييرات قبل آخر مراجعة معلنة.')
    }

    // Validate the entire page before handing any revision to the caller.
    // Streaming callers commit each revision and its durable cursor together.
    // A later network failure cannot discard an already applied prefix.
    if (onPage) await onPage(parsed)
    else transactions.push(...parsed)
    downloadedCount += parsed.length
    cursor = nextRevision
    currentRevision = Math.max(currentRevision, pageCurrentRevision)
    hasMore = page.has_more
  } while (hasMore && pageCount < MAX_PAGES && downloadedCount < MAX_TRANSACTIONS)

  return {
    storeId,
    afterRevision,
    nextRevision: cursor,
    currentRevision,
    transactions,
    hasMore,
  }
}
