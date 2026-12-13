import { getActorBoundSupabaseClient, getSupabaseClient } from '../supabaseClient'
import type { Store } from '../domain/types'

export interface CloudLinkCheckpoint {
  storeId: string
  ownerUserId: string
  snapshotId: string
  snapshotRequestKey: string
  baseRevision: number
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`استجابة ${label} من الخادم غير صالحة.`)
  }
  return value as JsonRecord
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`استجابة الربط السحابي تفتقد ${label}.`)
  }
  return value
}

function requiredSafeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`قيمة ${label} في استجابة الربط غير صالحة.`)
  }
  return value
}

/**
 * Idempotently binds the already-created local store, then asks the server for
 * the immutable snapshot/cursor boundary. It never uploads local business rows.
 * The caller must persist the returned checkpoint and cursor in one Dexie transaction
 * before it starts draining the Outbox.
 */
export async function linkPendingCloudStore(
  store: Store,
  setupIdempotencyKey: string,
  snapshotRequestKey = `link-bootstrap:${setupIdempotencyKey}`,
  expectedActorId?: string,
): Promise<CloudLinkCheckpoint> {
  if (store.syncStatus !== 'pending_link') {
    throw new Error('لا يمكن بدء ربط سحابي لمحل ليس في حالة انتظار الربط.')
  }
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  if (!uuidPattern.test(store.id) || !uuidPattern.test(setupIdempotencyKey)) {
    throw new Error('هوية المحل أو مفتاح الإعداد الأصلي غير صالحين للربط.')
  }
  const cleanName = store.name.trim()
  const allowedActivities = new Set<Store['activity']>([
    'grocery', 'electronics', 'clothing', 'perfume', 'household', 'wholesale', 'mixed', 'restaurant', 'pharmacy',
  ])
  if (cleanName.length < 2 || cleanName.length > 160 || !allowedActivities.has(store.activity)) {
    throw new Error('بيانات المحل المحلية غير صالحة للربط السحابي.')
  }

  const client = getSupabaseClient()
  const { data: authData, error: authError } = await client.auth.getUser()
  if (authError) throw authError
  const user = authData.user
  if (!user) throw new Error('يجب تسجيل الدخول قبل ربط المحل.')
  if (!store.ownerUserId || store.ownerUserId !== user.id) {
    throw new Error('حساب الدخول الحالي لا يطابق مالك المحل المحلي؛ أوقفنا الربط.')
  }

  if (expectedActorId && expectedActorId !== user.id) throw new Error('تغير حساب الربط؛ أوقفنا العملية.')
  const requestClient = expectedActorId ? await getActorBoundSupabaseClient(expectedActorId) : client
  const { data: linkData, error: linkError } = await requestClient.rpc(
    'link_pending_store_for_current_user',
    {
      p_store_id: store.id,
      p_idempotency_key: setupIdempotencyKey,
      p_name: cleanName,
      p_activity: store.activity,
      p_prevent_negative_stock: store.preventNegativeStock,
      p_protocol_version: 1,
    },
  )
  if (linkError) throw linkError

  const linked = asRecord(linkData, 'ربط المحل')
  if (
    linked.store_id !== store.id ||
    linked.owner_user_id !== user.id ||
    linked.owner_membership_status !== 'active' ||
    linked.owner_membership_role !== 'owner' ||
    linked.currency_code !== 'YER' ||
    linked.protocol_version !== 1 ||
    (linked.request_outcome !== 'created' && linked.request_outcome !== 'replayed')
  ) {
    throw new Error('لم تتطابق هوية المحل أو عضوية المالك أو العملة بعد الربط؛ أوقفنا المزامنة.')
  }

  // Stable across retries: a timeout after commit reuses the same snapshot.
  if (snapshotRequestKey !== `link-bootstrap:${setupIdempotencyKey}`) {
    throw new Error('مفتاح طلب اللقطة لا يطابق عملية الإعداد الأصلية.')
  }
  const { data: snapshotData, error: snapshotError } = await requestClient.rpc('begin_store_snapshot', {
    p_store_id: store.id,
    p_request_key: snapshotRequestKey,
  })
  if (snapshotError) throw snapshotError

  const snapshot = asRecord(snapshotData, 'لقطة بداية الربط')
  const snapshotId = requiredString(snapshot.snapshot_id, 'معرّف اللقطة')
  const snapshotStoreId = requiredString(snapshot.store_id, 'معرّف المحل في اللقطة')
  const totalRows = requiredSafeInteger(snapshot.total_rows, 'عدد صفوف اللقطة')
  const baseRevision = requiredSafeInteger(snapshot.base_revision, 'مؤشر بداية اللقطة')
  if (snapshotStoreId !== store.id || totalRows !== 1) {
    throw new Error('المحل السحابي ليس فارغاً كما يتطلب الربط الأولي؛ احتفظنا بالبيانات المحلية وأوقفنا الرفع.')
  }

  return { storeId: store.id, ownerUserId: user.id, snapshotId, snapshotRequestKey, baseRevision }
}
