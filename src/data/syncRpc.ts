import type { SyncOutboxRecord } from './db'
import { saveSyncEntityMapping } from './syncEntityMap'
import { getSupabaseClient } from '../supabaseClient'

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`حمولة ${label} غير صالحة للمزامنة.`)
  }
  return value as JsonRecord
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`حمولة المزامنة تفتقد ${label}.`)
  }
  return value
}

async function invokeRpc(
  name: string,
  args: Record<string, unknown>,
  storeId: string,
  entityType: 'product' | 'customer' | 'supplier' | 'debt',
  localId: string,
): Promise<string> {
  const { data, error } = await getSupabaseClient().rpc(name, args)
  if (error) throw error
  const remoteId = requiredString(data, 'معرّف السجل الذي أعاده الخادم')
  await saveSyncEntityMapping({
    storeId,
    entityType,
    localId,
    remoteId,
  })
  return remoteId
}

/**
 * Sends only the catalog and opening-debt event families whose server RPCs
 * have been defined. This is a narrow adapter, not an outbox worker.
 */
export async function dispatchCatalogSyncEvent(event: SyncOutboxRecord): Promise<string> {
  const payload = asRecord(event.payload, 'الحدث')
  if (payload.schemaVersion !== 1) throw new Error('إصدار حمولة المزامنة غير مدعوم.')

  if (
    event.eventType === 'product.created' ||
    event.eventType === 'product.updated' ||
    event.eventType === 'product.archived' ||
    event.eventType === 'customer.created' ||
    event.eventType === 'supplier.created'
  ) {
    const entityType = event.eventType.startsWith('product.')
      ? 'product'
      : event.eventType === 'customer.created' ? 'customer' : 'supplier'
    const entityKey = entityType
    const entity = asRecord(payload[entityKey], entityType)
    const localId = requiredString(entity.id, 'معرّف السجل')
    const entityStoreId = requiredString(entity.storeId, 'معرّف المحل')
    if (entityStoreId !== event.storeId) throw new Error('المحل في حمولة الحدث لا يطابق المحل في الطابور.')

    const openingMovement = payload.openingMovement ?? null
    if (openingMovement !== null) asRecord(openingMovement, 'حركة المخزون الافتتاحية')

    return invokeRpc('sync_catalog_entity', {
      p_store_id: event.storeId,
      p_event_type: event.eventType,
      p_entity: entity,
      p_opening_movement: openingMovement,
      p_idempotency_key: event.idempotencyKey,
    }, event.storeId, entityType, localId)
  }

  if (event.eventType === 'debt.opening_created') {
    const debt = asRecord(payload.debt, 'الدين الافتتاحي')
    const party = asRecord(payload.party, 'طرف الدين')
    const partyType = requiredString(debt.partyType, 'نوع طرف الدين')
    if (partyType !== 'customer' && partyType !== 'supplier') {
      throw new Error('نوع طرف الدين الافتتاحي غير مدعوم.')
    }
    const localId = requiredString(debt.id, 'معرّف الدين')
    const partyId = requiredString(party.id, 'معرّف طرف الدين')
    if (requiredString(debt.storeId, 'معرّف المحل') !== event.storeId ||
        requiredString(party.storeId, 'معرّف محل الطرف') !== event.storeId) {
      throw new Error('المحل في حمولة الدين لا يطابق المحل في الطابور.')
    }

    return invokeRpc('sync_opening_debt', {
      p_store_id: event.storeId,
      p_party_type: partyType,
      p_party_id: partyId,
      p_debt: debt,
      p_idempotency_key: event.idempotencyKey,
    }, event.storeId, 'debt', localId)
  }

  throw new Error(`لا يوجد محول خادمي معتمد للحدث: ${event.eventType}`)
}
