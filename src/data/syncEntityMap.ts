import { db, type SyncEntityMapping, type SyncEntityType } from './db'

export interface SaveSyncEntityMappingInput {
  storeId: string
  entityType: SyncEntityType
  localId: string
  remoteId: string
  now?: Date
}

function assertIdentifier(value: string, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new Error(`معرّف ${label} غير صالح.`)
  }
}

export async function getSyncEntityMapping(
  storeId: string,
  entityType: SyncEntityType,
  localId: string,
): Promise<SyncEntityMapping | undefined> {
  assertIdentifier(storeId, 'المحل')
  assertIdentifier(localId, 'السجل المحلي')
  return db.syncEntityMappings
    .where('[storeId+entityType+localId]')
    .equals([storeId, entityType, localId])
    .first()
}

export async function getLocalEntityId(
  storeId: string,
  entityType: SyncEntityType,
  remoteId: string,
): Promise<string | undefined> {
  assertIdentifier(storeId, 'المحل')
  assertIdentifier(remoteId, 'السجل السحابي')
  const mapping = await db.syncEntityMappings
    .where('[storeId+entityType+remoteId]')
    .equals([storeId, entityType, remoteId])
    .first()
  return mapping?.localId
}

export async function saveSyncEntityMapping(input: SaveSyncEntityMappingInput): Promise<SyncEntityMapping> {
  assertIdentifier(input.storeId, 'المحل')
  assertIdentifier(input.localId, 'السجل المحلي')
  assertIdentifier(input.remoteId, 'السجل السحابي')
  const now = input.now ?? new Date()
  if (!Number.isFinite(now.getTime())) throw new Error('وقت ربط المعرّفات غير صالح.')

  return db.transaction('rw', db.syncEntityMappings, async () => {
    const existingLocal = await db.syncEntityMappings
      .where('[storeId+entityType+localId]')
      .equals([input.storeId, input.entityType, input.localId])
      .first()
    if (existingLocal) {
      if (existingLocal.remoteId !== input.remoteId) {
        throw new Error('هذا السجل المحلي مرتبط بمعرّف سحابي مختلف.')
      }
      return existingLocal
    }

    const existingRemote = await db.syncEntityMappings
      .where('[storeId+entityType+remoteId]')
      .equals([input.storeId, input.entityType, input.remoteId])
      .first()
    if (existingRemote && existingRemote.localId !== input.localId) {
      throw new Error('هذا المعرّف السحابي مرتبط بسجل محلي آخر.')
    }

    const timestamp = now.toISOString()
    const mapping: SyncEntityMapping = {
      id: crypto.randomUUID(),
      storeId: input.storeId,
      entityType: input.entityType,
      localId: input.localId,
      remoteId: input.remoteId,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await db.syncEntityMappings.add(mapping)
    return mapping
  })
}
