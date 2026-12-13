import Dexie, { type EntityTable } from 'dexie'
import { assertQueuedActor, getLocalActorScope, type LocalActorScope } from './workspaceStores'
import { canQueueBusinessEvent } from '../domain/workspacePermissions'
import { db, type SyncEventType, type SyncOutboxRecord } from './db'
import { classifySyncFailure } from './syncErrors'
import { syncCausalPredecessors } from './syncCausality'

export interface QueueSyncEventInput {
  id?: string
  storeId: string
  eventType: SyncEventType
  idempotencyKey: string
  payload: Record<string, unknown>
  now?: Date
  actorScope?: LocalActorScope
}

export interface SyncQueueSummary {
  pending: number
  processing: number
  conflict: number
  total: number
}

const MAX_PAYLOAD_BYTES = 512 * 1024
const MAX_BATCH_SIZE = 100

function assertText(value: string, label: string, maxLength: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`قيمة ${label} غير صالحة.`)
  }
}

function serializePayload(payload: Record<string, unknown>): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('حمولة المزامنة يجب أن تكون كائناً صالحاً.')
  }
  let serialized: string
  try {
    const value = JSON.stringify(payload)
    if (typeof value !== 'string') throw new Error('invalid_json_payload')
    serialized = value
  } catch {
    throw new Error('تعذر تجهيز بيانات العملية للمزامنة.')
  }
  if (new TextEncoder().encode(serialized).byteLength > MAX_PAYLOAD_BYTES) {
    throw new Error('بيانات العملية أكبر من الحد المسموح للمزامنة.')
  }
  return serialized
}

/**
 * Inserts an Outbox event using the caller's existing Dexie transaction.
 * The caller must include syncOutbox in that transaction together with every
 * business table being changed, so the business write and event commit/rollback
 * as one unit.
 */
export async function enqueueSyncEventInTransaction(
  input: QueueSyncEventInput,
  outbox: EntityTable<SyncOutboxRecord, 'id'>,
): Promise<SyncOutboxRecord> {
  assertText(input.storeId, 'المحل', 128)
  assertText(input.eventType, 'نوع العملية', 64)
  assertText(input.idempotencyKey, 'مفتاح العملية', 160)
  if(input.actorScope&&!canQueueBusinessEvent(input.actorScope.role,input.eventType,input.payload))throw new Error('هذه العملية غير متاحة لدور الحساب الحالي.')
  const payloadJson = serializePayload(input.payload)
  const now = input.now ?? new Date()
  if (!Number.isFinite(now.getTime())) throw new Error('تاريخ إنشاء حدث المزامنة غير صالح.')

  const existing = await outbox
    .where('[storeId+idempotencyKey]')
    .equals([input.storeId, input.idempotencyKey])
    .first()
  if (existing) {
    if (existing.eventType !== input.eventType || JSON.stringify(existing.payload) !== payloadJson ||
        (input.actorScope && existing.actorScope && (input.actorScope.userId !== existing.actorScope.userId || input.actorScope.role !== existing.actorScope.role))) {
      throw new Error('مفتاح المزامنة مستخدم لعملية مختلفة.')
    }
    return existing
  }

  const timestamp = now.toISOString()
  const causalPredecessorKeys = syncCausalPredecessors(input,
    await outbox.where('storeId').equals(input.storeId).toArray())
  const record: SyncOutboxRecord = {
    id: input.id ?? crypto.randomUUID(),
    storeId: input.storeId,
    eventType: input.eventType,
    ...(input.actorScope ? { actorScope: input.actorScope } : {}),
    idempotencyKey: input.idempotencyKey,
    payload: JSON.parse(payloadJson) as Record<string, unknown>,
    ...(causalPredecessorKeys === undefined ? {} : { causalPredecessorKeys }),
    status: 'pending',
    attempts: 0,
    nextAttemptAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  await outbox.add(record)
  return record
}

/**
 * Standalone convenience wrapper. Domain mutations that need atomic Outbox
 * delivery must call enqueueSyncEventInTransaction inside their own transaction.
 */
export async function enqueueSyncEvent(input: QueueSyncEventInput): Promise<SyncOutboxRecord> {
  const parent = Dexie.currentTransaction
  // Existing low-level outbox-only callers have no tenant metadata; never
  // invent an actor for their records. All domain producers include stores.
  const tables = parent && !parent.storeNames.includes('stores') ? [db.syncOutbox] : [db.stores, db.syncOutbox]
  return db.transaction('rw', tables, async () => {
    const store = tables.includes(db.stores) ? await db.stores.get(input.storeId) : undefined
    if (store?.activity === 'pharmacy') {
      // Any error here aborts the enclosing Dexie business transaction as well.
      if (/^(sale|purchase|sale_return|purchase_return|inventory|productVariant)\./.test(input.eventType)) {
        throw new Error('تتطلب حركة مخزون الصيدلية التحقق من التشغيلات عبر الخادم')
      }
      if (input.eventType.startsWith('product.')) {
        const product = input.payload.product as { attributes?: Record<string,string>; quantity?: number }
        if (product?.attributes?.pharmacy !== '1' || (input.eventType === 'product.created' && product.quantity !== 0)) {
          throw new Error('استخدم تعريفات الصيدلية والتوريد بتشغيلة')
        }
      }
    }
    const actorScope = store ? getLocalActorScope(store) : undefined
    if (input.actorScope && (!actorScope || input.actorScope.userId !== actorScope.userId || input.actorScope.role !== actorScope.role)) {
      throw new Error('لا تتطابق هوية العملية مع النسخة المحلية للمحل.')
    }
    return enqueueSyncEventInTransaction({ ...input, actorScope }, db.syncOutbox)
  })
}

export async function claimSyncEvents(
  storeId: string,
  limit = 20,
  leaseMs = 30_000,
  now = new Date(),
  eventTypes?: SyncEventType[],
  actorScope?: LocalActorScope,
): Promise<SyncOutboxRecord[]> {
  assertText(storeId, 'المحل', 128)
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    throw new Error('حجم دفعة المزامنة غير صالح.')
  }
  if (!Number.isInteger(leaseMs) || leaseMs < 5_000 || leaseMs > 5 * 60_000) {
    throw new Error('مدة حجز دفعة المزامنة غير صالحة.')
  }
  if (!Number.isFinite(now.getTime())) throw new Error('وقت المزامنة غير صالح.')

  return db.transaction('rw', db.syncOutbox, async () => {
    const nowIso = now.toISOString()
    const all = await db.syncOutbox.where('storeId').equals(storeId).toArray()
    if (actorScope) for (const event of all) {
      assertQueuedActor(event, actorScope)
      if(!canQueueBusinessEvent(actorScope.role,event.eventType,event.payload))throw new Error('توجد عملية محلية خارج صلاحيات الحساب الحالي؛ أبقيناها دون إرسال.')
    }
    const candidates = all
      .filter((event) => !eventTypes || eventTypes.includes(event.eventType))
      .filter((event) => {
        if (event.status === 'pending') return event.nextAttemptAt <= nowIso
        return event.status === 'processing' && Boolean(event.leaseExpiresAt && event.leaseExpiresAt <= nowIso)
      })
      .sort((left, right) => {
        const leftDeferred = left.dependencyDeferredAt ? 1 : 0
        const rightDeferred = right.dependencyDeferredAt ? 1 : 0
        if (leftDeferred !== rightDeferred) return leftDeferred - rightDeferred
        if (leftDeferred && rightDeferred) {
          return left.dependencyDeferredAt!.localeCompare(right.dependencyDeferredAt!) || left.id.localeCompare(right.id)
        }
        return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)
      })
    // Stable topological order within the eligible batch: a same-millisecond
    // UUID tie or a deferred predecessor must not send its successor first.
    // Dependencies outside this batch are still checked by the worker.
    const remaining = new Map(candidates.map(event => [event.idempotencyKey, event]))
    const ordered: SyncOutboxRecord[] = []
    while (remaining.size && ordered.length < limit) {
      const ready = Array.from(remaining.values()).find(event =>
        !event.causalPredecessorKeys?.some(key => remaining.has(key)),
      )
      // A malformed cycle must remain visible to the dependency checker.
      const event = ready ?? remaining.values().next().value!
      ordered.push(event)
      remaining.delete(event.idempotencyKey)
    }

    const claimed = ordered.map((event) => ({
      ...event,
      status: 'processing' as const,
      leaseExpiresAt: new Date(now.getTime() + leaseMs).toISOString(),
      leaseToken: crypto.randomUUID(),
      dependencyDeferredAt: undefined,
      updatedAt: nowIso,
    }))
    await db.syncOutbox.bulkPut(claimed)
    return claimed
  })
}

export async function renewSyncEvent(
  id: string,
  leaseToken: string,
  leaseMs = 30_000,
  now = new Date(),
): Promise<boolean> {
  assertText(id, 'معرّف حدث المزامنة', 128)
  assertText(leaseToken, 'رمز حجز حدث المزامنة', 128)
  if (!Number.isInteger(leaseMs) || leaseMs < 5_000 || leaseMs > 5 * 60_000) {
    throw new Error('مدة تجديد حجز المزامنة غير صالحة.')
  }
  if (!Number.isFinite(now.getTime())) throw new Error('وقت تجديد الحجز غير صالح.')

  return db.transaction('rw', db.syncOutbox, async () => {
    const event = await db.syncOutbox.get(id)
    const nowIso = now.toISOString()
    if (
      !event ||
      event.status !== 'processing' ||
      event.leaseToken !== leaseToken ||
      !event.leaseExpiresAt ||
      event.leaseExpiresAt <= nowIso
    ) return false

    await db.syncOutbox.put({
      ...event,
      leaseExpiresAt: new Date(now.getTime() + leaseMs).toISOString(),
      updatedAt: nowIso,
    })
    return true
  })
}

export async function acknowledgeSyncEvent(id: string, leaseToken: string, now = new Date()): Promise<boolean> {
  assertText(id, 'معرّف حدث المزامنة', 128)
  assertText(leaseToken, 'رمز حجز حدث المزامنة', 128)
  return db.transaction('rw', db.syncOutbox, async () => {
    const event = await db.syncOutbox.get(id)
    if (!event || event.status !== 'processing' || event.leaseToken !== leaseToken || !event.leaseExpiresAt || event.leaseExpiresAt <= now.toISOString()) return false
    await db.syncOutbox.delete(id)
    return true
  })
}

export async function deferSyncEvent(
  id: string,
  leaseToken: string,
  reason: string,
  retryAfterMs = 30_000,
  now = new Date(),
): Promise<boolean> {
  assertText(id, 'معرّف حدث المزامنة', 128)
  assertText(leaseToken, 'رمز حجز حدث المزامنة', 128)
  assertText(reason, 'سبب انتظار التبعية', 2_000)
  if (!Number.isInteger(retryAfterMs) || retryAfterMs < 1_000 || retryAfterMs > 5 * 60_000) {
    throw new Error('مدة انتظار تبعية المزامنة غير صالحة.')
  }
  if (!Number.isFinite(now.getTime())) throw new Error('وقت انتظار التبعية غير صالح.')

  return db.transaction('rw', db.syncOutbox, async () => {
    const event = await db.syncOutbox.get(id)
    const nowIso = now.toISOString()
    if (!event || event.status !== 'processing' || event.leaseToken !== leaseToken ||
        !event.leaseExpiresAt || event.leaseExpiresAt <= nowIso) return false

    await db.syncOutbox.put({
      ...event,
      status: 'pending',
      nextAttemptAt: new Date(now.getTime() + retryAfterMs).toISOString(),
      dependencyDeferredAt: nowIso,
      leaseExpiresAt: undefined,
      leaseToken: undefined,
      failureCategory: undefined,
      lastError: reason,
      updatedAt: nowIso,
    })
    return true
  })
}

export async function releaseSyncEvent(
  id: string,
  leaseToken: string,
  error: unknown,
  now = new Date(),
): Promise<SyncOutboxRecord | undefined> {
  assertText(id, 'معرّف حدث المزامنة', 128)
  assertText(leaseToken, 'رمز حجز حدث المزامنة', 128)
  if (!Number.isFinite(now.getTime())) throw new Error('وقت إعادة المحاولة غير صالح.')
  const classified = classifySyncFailure(error)
  const message = classified.message

  return db.transaction('rw', db.syncOutbox, async () => {
    const event = await db.syncOutbox.get(id)
    if (!event || event.status !== 'processing' || event.leaseToken !== leaseToken || !event.leaseExpiresAt || event.leaseExpiresAt <= now.toISOString()) return undefined
    const attempts = event.attempts + 1
    const delayMs = Math.min(15 * 60_000, 2 ** Math.min(attempts, 10) * 1_000)
    const terminal = classified.category !== 'transient'
    const updated: SyncOutboxRecord = {
      ...event,
      status: terminal ? 'conflict' : 'pending',
      failureCategory: classified.category === 'transient' ? undefined : classified.category,
      dependencyDeferredAt: undefined,
      attempts,
      nextAttemptAt: terminal ? now.toISOString() : new Date(now.getTime() + delayMs).toISOString(),
      leaseExpiresAt: undefined,
      leaseToken: undefined,
      lastError: message,
      updatedAt: now.toISOString(),
    }
    await db.syncOutbox.put(updated)
    return updated
  })
}

export async function getSyncQueueSummary(storeId: string): Promise<SyncQueueSummary> {
  assertText(storeId, 'المحل', 128)
  const events = await db.syncOutbox.where('storeId').equals(storeId).toArray()
  return {
    pending: events.filter((event) => event.status === 'pending').length,
    processing: events.filter((event) => event.status === 'processing').length,
    conflict: events.filter((event) => event.status === 'conflict').length,
    total: events.length,
  }
}
