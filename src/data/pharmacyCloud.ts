import { db } from './db'
import { getLocalActorScope } from './workspaceStores'
import { openVerifiedWorkspaceCloud } from './verifiedWorkspaceCloud'
import { processStoreSync } from './syncWorker'
import { getSyncQueueSummary } from './syncOutbox'
import type { Lot, Picked, Scan } from '../domain/pharmacy'
import type { Store } from '../domain/types'

export type Allocation = {
  sale: string
  line: string
  lot: string
  quantity: number
  returned: number
  factor: number
  label: string
  serial?: string
}
export type Snapshot = { today: string; storeId: string; lots: Lot[]; allocations: Allocation[] }
export type Line = {
  productId: string
  quantity: number
  price: number
  factor: number
  picks?: Picked[]
  scan?: Scan
  number?: string
  expires?: string
  made?: string
  location?: string
}
export type Command = { today: string; payment: 'cash' | 'credit' } & (
  | { kind: 'sale' | 'purchase'; lines: Line[]; party?: string; invoice?: string }
  | {
      kind: 'count' | 'damage' | 'hold' | 'recall' | 'supplierReturn' | 'return'
      lot: string
      expected: number
      status: Lot['status']
      quantity: number
      note: string
      line?: string
    }
)
export type Receipt = {
  request: string
  document?: string
  kind: Command['kind']
  total: number
  trace: { item: Line; line: string; label: string; quantity: number; picks?: Picked[] }[]
}

const roles = ['owner', 'manager', 'cashier'] as const
function scopeOf(store: Store) {
  const scope = getLocalActorScope(store)
  if (!scope || store.activity !== 'pharmacy') throw new Error('تعذّر التحقق من هوية الصيدلية')
  return scope
}
async function connect(store: Store) {
  const scope = scopeOf(store)
  if (!navigator.onLine || store.syncStatus !== 'linked')
    throw new Error('يتطلب الصرف اتصالاً بالخادم وربط الصيدلية')
  const { client, verify } = await openVerifiedWorkspaceCloud(store.id, roles)
  const live = await db.stores.get(store.id)
  const actor = live && getLocalActorScope(live)
  if (actor?.userId !== scope.userId || actor.role !== scope.role || live?.activity !== 'pharmacy')
    throw new Error('تغيرت هوية مساحة العمل')
  return { client, verify, scope }
}
export async function refreshPharmacy(store: Store, synced = false) {
  const { client, verify, scope } = await connect(store)
  if (!synced) await processStoreSync(store.id, verify, scope)
  if ((await getSyncQueueSummary(store.id)).total) throw new Error('أكمل مزامنة العمليات المعلّقة قبل الصرف')
  const { data, error } = await client.rpc('pharmacy_snapshot', { p_store_id: store.id })
  if (
    error ||
    data?.storeId !== store.id ||
    !/^\d{4}-\d{2}-\d{2}$/.test(data.today) ||
    !Array.isArray(data.lots) ||
    !Array.isArray(data.allocations)
  )
    throw new Error('تعذّر توثيق بيانات التشغيلات من الخادم')
  await verify()
  return data as Snapshot
}

function operationType(store: Store) {
  const scope = scopeOf(store)
  return 'pharmacy:' + scope.userId + ':' + scope.role
}
export async function pendingPharmacy(store: Store) {
  if (!getLocalActorScope(store)) return undefined
  const type = operationType(store)
  return db.operationIntents
    .where('storeId')
    .equals(store.id)
    .filter((i) => i.operationType === type)
    .first()
}

// Only explicit confirmation can send a pending request. Retain the exact
// payload and UUID across network failures, browser crashes and reloads.
export async function reservePharmacy(store: Store, payload: Command) {
  return db.transaction('rw', [db.operationIntents, db.dayCloses, db.syncOutbox], async () => {
    const pending = await pendingPharmacy(store)
    const fingerprint = JSON.stringify(payload)
    if (pending) {
      if (pending.fingerprint !== fingerprint) throw new Error('تحقق من الطلب السابق قبل إنشاء طلب آخر')
      return pending
    }
    if (
      await db.dayCloses
        .where('storeId')
        .equals(store.id)
        .filter((d) => d.dateKey >= payload.today)
        .first()
    )
      throw new Error('اليوم مغلق')
    if (await db.syncOutbox.where('storeId').equals(store.id).count())
      throw new Error('حدّث البيانات لمزامنة العمليات أولاً')
    const now = new Date().toISOString()
    const intent = {
      id: crypto.randomUUID(),
      storeId: store.id,
      operationType: operationType(store),
      fingerprint,
      idempotencyKey: crypto.randomUUID(),
      payload,
      executionState: 'executing' as const,
      createdAt: now,
      updatedAt: now,
    }
    await db.operationIntents.add(intent)
    return intent
  })
}

export async function submitPharmacy(store: Store, command: Command): Promise<Receipt> {
  const { client, verify } = await connect(store)
  if (store.role === 'cashier' && command.kind !== 'sale') throw new Error('ليست لديك صلاحية هذه العملية')
  const intent = await reservePharmacy(store, command)
  const { data, error } = await client.rpc('pharmacy_commit', {
    p_store_id: store.id,
    p_request: intent.idempotencyKey,
    p_body: intent.payload,
  })
  await verify()
  if (error) {
    // Only an explicit business rollback is definitive. Network errors leave
    // the intent intact for a manual replay under the same authenticated actor.
    if (
      ['P0001', 'P0002', '23505', '23514', '22003', '22007', '22008', '22P02'].includes(error.code) &&
      error.message !== 'pharmacy_key_reused'
    ) {
      await db.operationIntents.delete(intent.id)
      const messages: Record<string, string> = {
        pharmacy_refresh_required: 'تغيّرت التشغيلات أو يوم العمل. راجع الكمية والتخصيص من جديد',
        pharmacy_price_changed: 'تغيّر السعر. حدّث الفاتورة',
        pharmacy_lot_conflict: 'التشغيلة مسحوبة أو تختلف تواريخها عن توريد سابق',
        pharmacy_invalid_lot: 'تحقق من رقم التشغيلة وتواريخها',
        pharmacy_dispensing_blocked: 'متطلبات الصرف غير مستوفاة',
        inventory_day_closed: 'اليوم مغلق',
        pharmacy_return_limit: 'تجاوزت الكمية المتبقية للمرتجع',
        pharmacy_serial_used: 'سُجل الرقم التسلسلي مسبقاً',
        pharmacy_scan_mismatch: 'الرمز لا يطابق التشغيلة المخصصة',
      }
      throw new Error(
        error.code === '23505'
          ? 'الفاتورة أو الرقم التسلسلي مسجل مسبقاً'
          : messages[error.message] || 'رفض الخادم العملية. راجع الرصيد والكمية وطريقة السداد',
      )
    }
    throw new Error('لم يصل تأكيد موثوق. تحقق من الطلب المحفوظ قبل المتابعة')
  }
  if (data?.request !== intent.idempotencyKey || data.kind !== command.kind || !Array.isArray(data.trace))
    throw new Error('تعذّر إثبات نتيجة الطلب')
  await db.operationIntents.delete(intent.id)
  return data as Receipt
}
