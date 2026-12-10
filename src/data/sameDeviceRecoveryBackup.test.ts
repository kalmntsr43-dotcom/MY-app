import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import {
  createSameDeviceRecoveryBackup,
  restoreSameDeviceRecoveryBackup,
  validateSameDeviceRecoveryBackup,
} from './sameDeviceRecoveryBackup'

const deviceId = 'stable-device-identity-A'
const timestamp = '2026-12-10T10:00:00.000Z'

async function seedStore() {
  await db.stores.put({
    id: 'store-1', storeId: 'store-1', createdAt: timestamp, updatedAt: timestamp,
    name: 'محل الاستعادة', activity: 'grocery', role: 'owner', preventNegativeStock: true,
  })
}

beforeEach(async () => {
  await db.delete()
  await db.open()

})

describe('استعادة النسخة على الجهاز نفسه', () => {
  it('يرفض متغير صنف لا يرتبط بمنتج موجود قبل إنشاء النسخة', async () => {
    await seedStore()
    await db.productVariants.put({
      id: 'orphan-variant', storeId: 'store-1', productId: 'missing-product',
      createdAt: timestamp, updatedAt: timestamp, attributes: {}, quantity: 1,
      stockValue: 100, unitCost: 100, retailPrice: 150, wholesalePrice: 130,
      reorderLevel: 0, archived: false,
    })
    await expect(createSameDeviceRecoveryBackup(deviceId)).rejects.toThrow('متغير صنف مرتبط بمنتج غير موجود')
  })

  it('ينشئ نسخة تشمل الجداول الثلاثين وبصمة سلامة', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    expect(Object.keys(backup.tables)).toHaveLength(30)
    expect(backup.checksum).toMatch(/^[a-f0-9]{64}$/)
    expect((await validateSameDeviceRecoveryBackup(backup, deviceId)).valid).toBe(true)
  })

  it('يرفض هوية جهاز مختلفة قبل أي تغيير في قاعدة البيانات', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await db.stores.put({
      id: 'keep-store', storeId: 'keep-store', createdAt: timestamp, updatedAt: timestamp,
      name: 'بيانات يجب أن تبقى', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const result = await validateSameDeviceRecoveryBackup(backup, 'another-device')
    expect(result.valid).toBe(false)
    await expect(restoreSameDeviceRecoveryBackup(backup, 'another-device')).rejects.toThrow('لا تخص هوية هذا الجهاز')
    expect(await db.stores.get('keep-store')).toBeDefined()
  })

  it('يرفض تغيير بيانات النسخة بعد إنشاء بصمتها', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const tampered = {
      ...backup,
      tables: { ...backup.tables, stores: [{ ...(backup.tables.stores[0] as Record<string, unknown>), name: 'محتوى معدل' }] },
    }
    const result = await validateSameDeviceRecoveryBackup(tampered, deviceId)
    expect(result.valid).toBe(false)
    expect(result.message).toContain('بصمة')
  })

  it('يرفض النسخة الناقصة قبل مسح بيانات الجهاز الحالية', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const incomplete = { ...backup, tables: { ...backup.tables } }
    delete (incomplete.tables as Record<string, unknown[]>).productVariants
    await db.stores.put({
      id: 'keep-store', storeId: 'keep-store', createdAt: timestamp, updatedAt: timestamp,
      name: 'بيانات محفوظة', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await expect(restoreSameDeviceRecoveryBackup(incomplete, deviceId)).rejects.toThrow()
    expect(await db.stores.get('keep-store')).toBeDefined()
  })

  it('يستعيد كل الجداول ويحافظ على هوية الأحداث ويعيد processing إلى pending', async () => {
    await seedStore()
    await db.products.put({
      id: 'product-1', storeId: 'store-1', createdAt: timestamp, updatedAt: timestamp,
      name: 'منتج', quantity: 5, unit: 'piece', unitsPerCarton: 1, stockValue: 500,
      lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 1, archived: false,
    })
    await db.productVariants.put({
      id: 'variant-1', storeId: 'store-1', productId: 'product-1',
      createdAt: timestamp, updatedAt: timestamp, attributes: {}, quantity: 2,
      stockValue: 200, unitCost: 100, retailPrice: 150, wholesalePrice: 130,
      reorderLevel: 0, archived: false,
    })
    await db.employees.put({
      id: 'employee-1', storeId: 'store-1', createdAt: timestamp, updatedAt: timestamp,
      fullName: 'موظف', status: 'active',
    })
    await db.syncOutbox.put({
      id: 'event-1', storeId: 'store-1', eventType: 'sale.created',
      idempotencyKey: 'stable-key-1', payload: { saleId: 'sale-1' }, status: 'processing',
      attempts: 3, nextAttemptAt: timestamp, leaseExpiresAt: '2026-12-10T10:00:30.000Z',
      leaseToken: 'old-lease', createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncOutbox.put({
      id: 'event-conflict', storeId: 'store-1', eventType: 'product.updated',
      idempotencyKey: 'stable-key-conflict', payload: { productId: 'product-1' }, status: 'conflict',
      attempts: 2, nextAttemptAt: timestamp, failureCategory: 'business_conflict',
      createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncEntityMappings.put({
      id: 'mapping-1', storeId: 'store-1', entityType: 'product',
      localId: 'product-1', remoteId: 'remote-product-1', createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncCursors.put({ storeId: 'store-1', revision: 17, updatedAt: timestamp })
    await db.operationIntents.put({
      id: 'intent-1', storeId: 'store-1', operationType: 'sale', fingerprint: 'fingerprint',
      idempotencyKey: 'intent-key', payload: { total: 150 }, executionState: 'needs_review',
      createdAt: timestamp, updatedAt: timestamp,
    })

    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await db.products.clear()
    await db.productVariants.clear()
    await db.employees.clear()
    await db.syncOutbox.clear()
    await db.syncEntityMappings.clear()
    await db.syncCursors.clear()
    await db.operationIntents.clear()

    const restoredCount = await restoreSameDeviceRecoveryBackup(backup, deviceId)
    expect(restoredCount).toBeGreaterThan(0)
    expect(await db.products.get('product-1')).toBeDefined()
    expect(await db.productVariants.get('variant-1')).toBeDefined()
    expect(await db.employees.get('employee-1')).toBeDefined()

    const pending = await db.syncOutbox.get('event-1')
    expect(pending).toMatchObject({
      id: 'event-1', idempotencyKey: 'stable-key-1', status: 'pending',
      attempts: 3, payload: { saleId: 'sale-1' },
    })
    expect(pending?.leaseExpiresAt).toBeUndefined()
    expect(pending?.leaseToken).toBeUndefined()
    expect(await db.syncOutbox.get('event-conflict')).toMatchObject({ status: 'conflict' })
    expect(await db.syncEntityMappings.get('mapping-1')).toBeDefined()
    expect(await db.syncCursors.get('store-1')).toMatchObject({ revision: 17 })
    expect(await db.operationIntents.get('intent-1')).toMatchObject({ executionState: 'needs_review' })
  })
})
