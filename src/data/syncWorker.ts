import { getSupabaseClient } from '../supabaseClient'
import {
  acknowledgeSyncEvent,
  claimSyncEvents,
  getSyncQueueSummary,
  releaseSyncEvent,
} from './syncOutbox'
import { getMissingSyncDependencies } from './syncDependencies'
import { saveSyncEntityMapping } from './syncEntityMap'
import type { SyncEntityType, SyncEventType, SyncOutboxRecord } from './db'

const SUPPORTED_EVENTS: SyncEventType[] = [
  'cash.opening_created',
  'product.created',
  'product.updated',
  'product.archived',
  'customer.created',
  'supplier.created',
  'debt.opening_created',
]

export interface SyncWorkerSummary {
  claimed: number
  synced: number
  failed: number
  blockedByDependencies: number
  remaining: number
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`بيانات ${label} غير صالحة للمزامنة.`)
  }
  return value as JsonRecord
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`بيانات المزامنة تفتقد ${label}.`)
  }
  return value
}

function requiredNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`قيمة ${label} غير صالحة.`)
  }
  return value
}

function expectedEntityType(eventType: SyncEventType): SyncEntityType {
  switch (eventType) {
    case 'product.created':
    case 'product.updated':
    case 'product.archived':
      return 'product'
    case 'customer.created':
      return 'customer'
    case 'supplier.created':
      return 'supplier'
    case 'debt.opening_created':
      return 'debt'
    case 'cash.opening_created':
      return 'cashAccount'
    default:
      throw new Error('نوع حدث المزامنة غير مدعوم في هذا الإصدار.')
  }
}

async function applyEvent(event: SyncOutboxRecord): Promise<void> {
  const client = getSupabaseClient()
  const payload = asRecord(event.payload, 'الحدث')
  let functionName: string
  let args: JsonRecord
  let localId: string
  let entityType = expectedEntityType(event.eventType)
  let openingMovementId: string | undefined

  if (
    event.eventType === 'product.created' ||
    event.eventType === 'product.updated' ||
    event.eventType === 'product.archived' ||
    event.eventType === 'customer.created' ||
    event.eventType === 'supplier.created'
  ) {
    const field = entityType
    const entity = asRecord(payload[field], field)
    localId = requiredString(entity.id, 'معرّف السجل')
    if (entity.storeId !== event.storeId) throw new Error('المحل في حمولة الحدث لا يطابق المحل الحالي.')
    const openingMovement = payload.openingMovement
    if (openingMovement !== undefined && openingMovement !== null) {
      const movement = asRecord(openingMovement, 'حركة المخزون الافتتاحية')
      openingMovementId = requiredString(movement.id, 'معرّف حركة المخزون')
      if (movement.storeId !== event.storeId || movement.productId !== localId || movement.type !== 'opening') {
        throw new Error('حركة المخزون الافتتاحية لا تطابق المنتج أو المحل.')
      }
    }
    functionName = 'apply_catalog_sync_event'
    args = {
      p_store_id: event.storeId,
      p_event_type: event.eventType,
      p_local_id: localId,
      p_event_key: event.idempotencyKey,
      p_entity: entity,
      p_opening_movement: openingMovement ?? null,
    }
  } else if (event.eventType === 'debt.opening_created') {
    const debt = asRecord(payload.debt, 'الدين الافتتاحي')
    const party = asRecord(payload.party, 'طرف الدين')
    localId = requiredString(debt.id, 'معرّف الدين')
    const partyId = requiredString(debt.partyId, 'معرّف طرف الدين')
    if (party.id !== partyId || debt.storeId !== event.storeId || party.storeId !== event.storeId) {
      throw new Error('بيانات طرف الدين لا تطابق بيانات الحدث.')
    }
    const partyType = requiredString(debt.partyType, 'نوع طرف الدين')
    if (partyType !== 'customer' && partyType !== 'supplier') {
      throw new Error('نوع طرف الدين غير مدعوم.')
    }
    functionName = 'apply_opening_debt_sync_event'
    args = {
      p_store_id: event.storeId,
      p_event_key: event.idempotencyKey,
      p_party_type: partyType,
      p_party_local_id: partyId,
      p_debt: debt,
    }
  } else if (event.eventType === 'cash.opening_created') {
    const account = asRecord(payload.account, 'حساب الصندوق')
    localId = requiredString(account.id, 'معرّف حساب الصندوق')
    if (account.storeId !== event.storeId) throw new Error('المحل في حساب الصندوق لا يطابق الحدث.')
    if (account.balance !== account.openingBalance) throw new Error('رصيد الصندوق لا يطابق الرصيد الافتتاحي.')
    functionName = 'apply_cash_opening_sync_event'
    args = {
      p_store_id: event.storeId,
      p_event_key: event.idempotencyKey,
      p_local_cash_account_id: localId,
      p_opening_balance: requiredNumber(account.openingBalance, 'الرصيد الافتتاحي'),
      p_date_key: requiredString(account.openedDateKey, 'تاريخ فتح الصندوق'),
    }
  } else {
    throw new Error('نوع حدث المزامنة غير مدعوم في هذا الإصدار.')
  }

  const { data, error } = await client.rpc(functionName, args)
  if (error) throw error
  const result = asRecord(data, 'نتيجة الخادم')
  if (result.ok !== true) throw new Error('لم يؤكد الخادم حفظ حدث المزامنة.')
  const remoteId = requiredString(result.remoteId, 'معرّف السجل السحابي')
  if (result.entityType !== entityType) throw new Error('نوع السجل الذي أعاده الخادم غير مطابق للحدث.')

  await saveSyncEntityMapping({
    storeId: event.storeId,
    entityType,
    localId,
    remoteId,
  })

  if (openingMovementId) {
    const remoteMovementId = requiredString(result.openingMovementId, 'معرّف حركة المخزون السحابية')
    if (remoteMovementId !== openingMovementId) {
      throw new Error('معرّف حركة المخزون الافتتاحية غير مطابق.')
    }
    await saveSyncEntityMapping({
      storeId: event.storeId,
      entityType: 'stockMovement',
      localId: openingMovementId,
      remoteId: remoteMovementId,
    })
  }
}

export async function processSyncQueue(
  storeId: string,
  limit = 20,
): Promise<SyncWorkerSummary> {
  const events = await claimSyncEvents(
    storeId,
    limit,
    30_000,
    new Date(),
    SUPPORTED_EVENTS,
  )
  let synced = 0
  let failed = 0
  let blockedByDependencies = 0

  for (const event of events) {
    const leaseToken = event.leaseToken
    if (!leaseToken) {
      failed += 1
      continue
    }

    try {
      const missing = await getMissingSyncDependencies(storeId, event)
      if (missing.length > 0) {
        blockedByDependencies += 1
        throw new Error(
          `تنتظر المزامنة ربط السجلات السابقة: ${missing.map((item) => item.entityType + ':' + item.localId).join(', ')}`,
        )
      }

      await applyEvent(event)
      const acknowledged = await acknowledgeSyncEvent(event.id, leaseToken)
      if (!acknowledged) throw new Error('انتهت مهلة حجز الحدث قبل تأكيده؛ ستتم إعادة المحاولة بأمان.')
      synced += 1
    } catch (error) {
      await releaseSyncEvent(event.id, leaseToken, error)
      failed += 1
    }
  }

  const queue = await getSyncQueueSummary(storeId)
  return {
    claimed: events.length,
    synced,
    failed,
    blockedByDependencies,
    remaining: queue.total,
  }
}
