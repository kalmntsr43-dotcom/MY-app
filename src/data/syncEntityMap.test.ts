import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { getLocalEntityId, getSyncEntityMapping, saveSyncEntityMapping } from './syncEntityMap'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('ربط معرّفات السجلات المحلية والسحابية', () => {
  it('يحفظ الربط ويعيده في الاتجاهين دون تكرار', async () => {
    const input = {
      storeId: 'store-1',
      entityType: 'sale' as const,
      localId: 'local-sale-1',
      remoteId: 'remote-sale-9',
      now: new Date('2026-12-08T12:00:00.000Z'),
    }
    const first = await saveSyncEntityMapping(input)
    const second = await saveSyncEntityMapping(input)
    expect(second.id).toBe(first.id)
    expect(await getSyncEntityMapping(input.storeId, input.entityType, input.localId)).toMatchObject({
      remoteId: input.remoteId,
      localId: input.localId,
    })
    expect(await getLocalEntityId(input.storeId, input.entityType, input.remoteId)).toBe(input.localId)
    expect(await db.syncEntityMappings.count()).toBe(1)
  })

  it('يرفض تغيير ربط السجل المحلي إلى سجل سحابي آخر', async () => {
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'sale', localId: 'local-1', remoteId: 'remote-1' })
    await expect(saveSyncEntityMapping({
      storeId: 'store-1', entityType: 'sale', localId: 'local-1', remoteId: 'remote-2',
    })).rejects.toThrow('مرتبط بمعرّف سحابي مختلف')
  })

  it('يرفض ربط المعرّف السحابي نفسه بسجلين محليين', async () => {
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'product', localId: 'local-1', remoteId: 'remote-1' })
    await expect(saveSyncEntityMapping({
      storeId: 'store-1', entityType: 'product', localId: 'local-2', remoteId: 'remote-1',
    })).rejects.toThrow('مرتبط بسجل محلي آخر')
  })

  it('يعزل الربط حسب المحل ونوع السجل', async () => {
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'sale', localId: 'same-id', remoteId: 'remote-1' })
    await saveSyncEntityMapping({ storeId: 'store-2', entityType: 'sale', localId: 'same-id', remoteId: 'remote-2' })
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'purchase', localId: 'same-id', remoteId: 'remote-3' })
    expect(await db.syncEntityMappings.count()).toBe(3)
  })
})
