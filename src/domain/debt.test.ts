import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { createPayment } from './operations'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('تسديد الديون', () => {
  it('يوزع تسديد العميل على الأقدم ويحافظ على الصندوق', async () => {
    const timestamp = new Date().toISOString()
    await db.customers.put({
      id: 'c1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'عميل', creditLimit: 1000, balance: 500,
    })
    await db.cashAccounts.put({
      id: 'cash1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      balance: 100, openingBalance: 100, openedDateKey: '2026-12-06',
    })
    await db.debts.bulkPut([
      { id: 'd1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp, partyType: 'customer', partyId: 'c1', referenceId: 'r1', originalAmount: 200, remainingAmount: 200, dateKey: '2026-12-01', settled: false },
      { id: 'd2', storeId: 's1', createdAt: timestamp, updatedAt: timestamp, partyType: 'customer', partyId: 'c1', referenceId: 'r2', originalAmount: 300, remainingAmount: 300, dateKey: '2026-12-02', settled: false },
    ])

    await createPayment({
      storeId: 's1',
      partyType: 'customer',
      partyId: 'c1',
      amount: 250,
      idempotencyKey: '00000000-0000-4000-8000-000000000001',
      dateKey: '2026-12-06',
    })

    expect((await db.debts.get('d1'))?.settled).toBe(true)
    expect((await db.debts.get('d2'))?.remainingAmount).toBe(250)
    expect((await db.customers.get('c1'))?.balance).toBe(250)
    expect((await db.cashAccounts.where('storeId').equals('s1').first())?.balance).toBe(350)
  })
})
