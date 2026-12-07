import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { recordStockCount } from './inventory'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('الجرد وحركة المخزون', () => {
  it('يسجل فرق الجرد ويطبق الكمية الفعلية مرة واحدة', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل اختبار', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await db.products.put({
      id: 'p1',
      storeId: 's1',
      createdAt: timestamp,
      updatedAt: timestamp,
      name: 'سكر',
      quantity: 10,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 1000,
      lastKnownCost: 100,
      retailPrice: 150,
      wholesalePrice: 130,
      reorderLevel: 2,
      archived: false,
    })

    const count = await recordStockCount('s1', 'p1', 7, 'تغير فعلي', '00000000-0000-4000-8000-000000000001', '2026-12-06')
    expect(count.difference).toBe(-3)
    const product = await db.products.get('p1')
    expect(product?.quantity).toBe(7)

    await recordStockCount('s1', 'p1', 7, 'تغير فعلي', '00000000-0000-4000-8000-000000000001', '2026-12-06')
    expect((await db.products.get('p1'))?.quantity).toBe(7)
  })
})
