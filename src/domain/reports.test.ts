import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { buildStoreReport, getReportRange } from './reports'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('التقارير', () => {
  it('يحسب اليوم ويحسب كمية كل منتج والداخل للمصرفات والديون', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await db.sales.put({
      id: 'sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', lines: [
        { productId: 'p1', quantity: 2, enteredQuantity: 2, enteredUnit: 'piece', unitPrice: 150, lineTotal: 300, cost: 200, costKnown: true },
        { productId: 'p2', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 100, lineTotal: 100, cost: 50, costKnown: true },
      ],
      subtotal: 400, discount: 0, total: 400, cashPaid: 250, creditPaid: 150,
      status: 'confirmed', idempotencyKey: 'sale-key',
    })
    await db.expenses.put({
      id: 'e1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', amount: 50, category: 'تشغيل',
    })
    await db.cashMovements.put({
      id: 'm1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', type: 'sale', amount: 250, direction: 'in', referenceId: 'sale', description: 'بيع',
    })
    await db.debts.put({
      id: 'd1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      partyType: 'customer', partyId: 'c1', referenceId: 'sale', originalAmount: 150,
      remainingAmount: 150, dateKey: '2026-12-06', settled: false,
    })
    // A shop has one running cash account; its opening date may be older than today.
    await db.cashAccounts.put({
      id: 'cash1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      openedDateKey: '2026-12-01', openingBalance: 500, balance: 777,
    })

    const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
    expect(report.sales).toBe(400)
    expect(report.costOfGoods).toBe(250)
    expect(report.expenses).toBe(50)
    expect(report.profit).toBe(100)
    expect(report.cashIn).toBe(250)
    expect(report.cashBalance).toBe(777)
    expect(report.customerDebt).toBe(150)
    expect(report.currentCustomerDebt).toBe(150)
    expect(report.currentSupplierDebt).toBe(0)
    expect(report.productQuantities.find((item) => item.productId === 'p1')?.quantity).toBe(2)
  })

  it('يبني نطاق الأسبوع والشهر والسنة', () => {
    const date = new Date('2026-12-06T12:00:00Z')
    expect(getReportRange('week', date)).toEqual({ start: '2026-11-30', end: '2026-12-06' })
    expect(getReportRange('month', date)).toEqual({ start: '2026-12-01', end: '2026-12-06' })
    expect(getReportRange('year', date)).toEqual({ start: '2026-01-01', end: '2026-12-06' })
  })
})
