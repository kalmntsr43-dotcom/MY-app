import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { closeDay, isDayClosed } from './closing'
import { createExpense, createWithdrawal } from './operations'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('الصندوق وإقفال اليوم', () => {
  it('يفرق المصروف عن السحب ولا يحسب السحب مصروفًا', async () => {
    const timestamp = new Date().toISOString()
    await db.cashAccounts.put({
      id: 'cash', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      balance: 1000, openingBalance: 1000, openedDateKey: '2026-12-06',
    })
    await createExpense({ storeId: 's1', amount: 100, category: 'كهرباء', idempotencyKey: '00000000-0000-4000-8000-000000000001', dateKey: '2026-12-06' })
    await createWithdrawal({ storeId: 's1', amount: 200, note: 'سحب شخصي', idempotencyKey: '00000000-0000-4000-8000-000000000002', dateKey: '2026-12-06' })
    expect((await db.cashAccounts.where('storeId').equals('s1').first())?.balance).toBe(700)
    expect(await db.expenses.where('storeId').equals('s1').count()).toBe(1)
  })

  it('يقفل اليوم ويقارن الفعلي بالمتوقع ويمنع الإقفال مرتين', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل اختبار', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await db.cashAccounts.put({
      id: 'cash', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      balance: 1750, openingBalance: 2000, openedDateKey: '2026-12-06',
    })
    await db.cashMovements.bulkPut([
      {
        id: 'opening', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
        dateKey: '2026-12-06', type: 'opening', amount: 2000, direction: 'in',
        referenceId: 'cash', description: 'رصيد افتتاحي',
      },
      {
        id: 'expense', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
        dateKey: '2026-12-06', type: 'expense', amount: 750, direction: 'out',
        referenceId: 'expense-1', description: 'مصروف',
      },
      {
        id: 'future-sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
        dateKey: '2026-12-07', type: 'sale', amount: 500, direction: 'in',
        referenceId: 'sale-1', description: 'بيع اليوم التالي',
      },
    ])
    const key = '00000000-0000-4000-8000-000000000003'
    const close = await closeDay('s1', 1200, 'فرق عيني', '2026-12-06', key)
    expect(close.expectedCash).toBe(1250)
    expect(close.difference).toBe(-50)
    expect(await isDayClosed('s1', '2026-12-06')).toBe(true)
    await expect(closeDay('s1', 1300, undefined, '2026-12-06', '00000000-0000-4000-8000-000000000004'))
      .rejects.toThrow('تم إقفال هذا اليوم بمبلغ فعلي مختلف')
    const closeAgain = await closeDay('s1', 1200, 'فرق عيني', '2026-12-06', '00000000-0000-4000-8000-000000000004')
    expect(closeAgain.id).toBe(close.id)
    const queued = await db.syncOutbox.where('[storeId+idempotencyKey]')
      .equals(['s1', key]).first()
    expect(queued).toMatchObject({
      eventType: 'day_close.created',
      idempotencyKey: key,
      payload: { schemaVersion: 1, dayClose: { id: close.id, storeId: 's1', difference: -50 } },
    })
    expect(await db.syncOutbox.where('storeId').equals('s1').count()).toBe(1)
    await expect(closeDay('s1', 1200, 'ملاحظة مختلفة', '2026-12-06', key))
      .rejects.toThrow('مفتاح إقفال اليوم مستخدم لطلب مختلف')
  })
})
