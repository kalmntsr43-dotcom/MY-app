import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { applyStoreChangeTransaction } from './applyStoreChanges'
import type { StoreChangeTransaction } from './storeChanges'

const storeId = '10000000-0000-4000-8000-000000000191'
const remoteProductId = '20000000-0000-4000-8000-000000000191'
const localProductId = 'local-product-191'
const at = '2026-12-08T12:00:00.000Z'

function tx(revision: number, entityType: string, entityId: string, rowData: Record<string, unknown>): StoreChangeTransaction {
  return {
    revision,
    transactionId: revision + 100,
    committedAt: at,
    changes: [{
      sequenceNo: 1,
      entityType: entityType as StoreChangeTransaction['changes'][number]['entityType'],
      entityId,
      operation: 'upsert',
      rowData,
    }],
  }
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  await db.stores.add({
    id: storeId, storeId, name: 'محل الاختبار', activity: 'mixed',
    role: 'owner', preventNegativeStock: true, createdAt: at, updatedAt: at,
  })
  await db.syncCursors.add({ storeId, revision: 0, updatedAt: at })
})

describe('تطبيق سجل التغييرات على قاعدة الجهاز', () => {
  it('يحدّث السجل المرتبط بالمعرّف المحلي ولا ينشئ نسخة مكررة', async () => {
    await db.products.add({
      id: localProductId, storeId, name: 'اسم قديم', quantity: 4, unit: 'piece',
      unitsPerCarton: 1, stockValue: 400, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: at, updatedAt: at,
    })
    await db.syncEntityMappings.add({
      id: 'mapping-product-191', storeId, entityType: 'product',
      localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
    })

    const result = await applyStoreChangeTransaction(storeId, tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'اسم جديد', quantity: 9,
      unit: 'piece', units_per_carton: 1, stock_value: 900, last_known_cost: 100,
      retail_price: 170, wholesale_price: 140, reorder_level: 0, archived: false,
      created_at: at, updated_at: at,
    }))

    expect(result).toBe('applied')
    expect(await db.products.count()).toBe(1)
    expect(await db.products.get(localProductId)).toMatchObject({ name: 'اسم جديد', quantity: 9 })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يوقف السحب إذا كانت هناك عملية محلية تنتظر الرفع ولا يحرك المؤشر', async () => {
    await db.syncOutbox.add({
      id: 'outbox-pending-191', storeId, eventType: 'product.updated',
      idempotencyKey: 'pending-191', payload: {}, status: 'pending', attempts: 0,
      nextAttemptAt: at, createdAt: at, updatedAt: at,
    })

    await expect(applyStoreChangeTransaction(storeId, tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'تحديث', created_at: at,
    }))).rejects.toThrow('ارفعها قبل تنزيل')
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
    expect(await db.products.count()).toBe(0)
  })

  it('يرفض القفز فوق مراجعة مفقودة', async () => {
    await expect(applyStoreChangeTransaction(storeId, tx(2, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'تحديث', created_at: at,
    }))).rejects.toThrow('فجوة في تسلسل')
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('يرفض حذف سجل بدلاً من حذف بيانات محاسبية بصمت', async () => {
    const deletion = tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, created_at: at,
    })
    deletion.changes[0].operation = 'delete'
    await expect(applyStoreChangeTransaction(storeId, deletion))
      .rejects.toThrow('أوقفنا المزامنة لحماية')
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('يرفض تشغيل السحب على جهاز لم يكتمل bootstrap الخاص به', async () => {
    await db.syncCursors.delete(storeId)
    await expect(applyStoreChangeTransaction(storeId, tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'تحديث', created_at: at,
    }))).rejects.toThrow('نقطة استعادة آمنة')
  })
})
