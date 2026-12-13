import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { completeFirstRun } from './setup'
import { createCustomer, createSupplier } from './contacts'
import { createPurchase, createSale, createPayment, createExpense, createWithdrawal, createSaleReturn } from './operations'
import { buildStoreReport } from './reports'
import { closeDay } from './closing'
import { createRestaurantOrder, emptyRestaurantWorkspace, calculateRestaurantLineTotal } from './restaurantOrders'
import type { Store } from './types'

const dateKey = '2026-12-13'

// These are actual supported activity identifiers, not eight invented UI categories.
// Accessories are covered here under mixed; detailed catalog variants have separate tests.
const retailActivities = ['grocery', 'electronics', 'clothing', 'mixed', 'wholesale', 'perfume', 'household'] as const satisfies readonly Store['activity'][]

beforeEach(async () => {
  // Vitest only: fake-indexeddb/auto, no live browser storage or production connection.
  await db.delete()
  await db.open()
})

describe('Stage 5 training ledger regression (isolated, not field acceptance)', () => {
  it.each(retailActivities)('reconciles the exact training ledger for %s', async (activity) => {
    const store = await completeFirstRun({
      storeName: 'FIELD-TRAINING ' + activity,
      activity,
      openingCash: 10000,
      inventory: [{ name: 'صنف تدريبي', quantity: 20, costPerUnit: 100, retailPrice: 150 }],
      customerDebts: [], supplierDebts: [],
      storeId: 'field-' + activity,
      ownerUserId: 'field-owner-' + activity,
      idempotencyKey: 'field-setup-' + activity,
      dateKey,
    })
    const product = await db.products.where('storeId').equals(store.id).first()
    if (!product) throw new Error('Missing training product')
    const customer = await createCustomer({ storeId: store.id, name: 'عميل تدريبي', creditLimit: 1000 })
    const supplier = await createSupplier({ storeId: store.id, name: 'مورد تدريبي' })
    const common = { storeId: store.id, dateKey }
    async function assertBalances(cash: number, quantity: number, debt: number) {
      expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(cash)
      expect(await db.products.get(product!.id)).toMatchObject({ quantity, stockValue: quantity * 100 })
      expect((await db.customers.get(customer.id))?.balance).toBe(debt)
      const debts = await db.debts.where('storeId').equals(store.id).toArray()
      expect(debts.filter(row => row.partyType === 'customer').reduce((sum, row) => sum + row.remainingAmount, 0)).toBe(debt)
    }
    await assertBalances(10000, 20, 0)
    await createPurchase({ ...common, supplierId: supplier.id, lines: [{ productId: product.id, quantity: 10, unitCost: 100 }], cashPaid: 1000, creditPaid: 0, idempotencyKey: 'field-purchase' })
    await assertBalances(9000, 30, 0)
    const cashSale = await createSale({ ...common, lines: [{ productId: product.id, quantity: 3, unitPrice: 150 }], cashPaid: 450, creditPaid: 0, idempotencyKey: 'field-cash-sale' })
    await assertBalances(9450, 27, 0)
    await createSale({ ...common, customerId: customer.id, lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }], cashPaid: 0, creditPaid: 300, idempotencyKey: 'field-credit-sale' })
    await assertBalances(9450, 25, 300)
    await createPayment({ ...common, partyType: 'customer', partyId: customer.id, amount: 100, channel: 'cash', idempotencyKey: 'field-collection' })
    await assertBalances(9550, 25, 200)
    await createExpense({ ...common, amount: 50, category: 'مصروف تشغيلي', idempotencyKey: 'field-expense' })
    await assertBalances(9500, 25, 200)
    await createWithdrawal({ ...common, amount: 70, note: 'سحب شخصي', idempotencyKey: 'field-withdrawal' })
    await assertBalances(9430, 25, 200)
    const refund = { ...common, saleId: cashSale.id, lines: [{ productId: product.id, saleLineId: cashSale.lines[0].lineId, quantity: 1 }], refundMode: 'cash' as const, idempotencyKey: 'field-return' }
    expect((await createSaleReturn(refund)).totalAmount).toBe(150)
    await createSaleReturn(refund) // replay the same intent: no second return
    await assertBalances(9280, 26, 200)
    expect(await db.saleReturns.where('storeId').equals(store.id).count()).toBe(1)
    expect(await db.sales.where('storeId').equals(store.id).count()).toBe(2)
    expect(await db.expenses.where('storeId').equals(store.id).count()).toBe(1)
    const cashMoves = await db.cashMovements.where('storeId').equals(store.id).toArray()
    expect(cashMoves.filter(row => row.type === 'expense').map(row => row.amount)).toEqual([50])
    expect(cashMoves.filter(row => row.type === 'withdrawal').map(row => row.amount)).toEqual([70])
    expect(cashMoves.reduce((sum, row) => sum + (row.direction === 'in' ? row.amount : -row.amount), 0)).toBe(9280)
    const stockMoves = await db.stockMovements.where('storeId').equals(store.id).toArray()
    expect(stockMoves.reduce((sum, row) => sum + row.quantityChange, 0)).toBe(26)
    expect(stockMoves.reduce((sum, row) => sum + row.costImpact, 0)).toBe(2600)
    const report = await buildStoreReport(store.id, 'today', new Date('2026-12-13T12:00:00+03:00'))
    expect(report).toMatchObject({ grossSales: 750, returnedSales: 150, sales: 600, expenses: 50, cashBalance: 9280, currentCustomerDebt: 200 })
    const close = await closeDay(store.id, 9280, 'مطابقة تدريبية', dateKey, '00000000-0000-4000-8000-000000000085')
    expect(close).toMatchObject({ expectedCash: 9280, actualCash: 9280, difference: 0 })
    await expect(createExpense({ ...common, amount: 1, category: 'اختبار بعد الإقفال', idempotencyKey: 'field-closed-expense' })).rejects.toThrow()
    await assertBalances(9280, 26, 200)
    expect(await db.expenses.where('storeId').equals(store.id).count()).toBe(1)
  })

  it('checks restaurant portion totals separately from the retail ledger', () => {
    const lines = [
      { id: 'field-half', menuItemId: 'rice', itemNameSnapshot: 'رز', portionId: 'half', portionLabelSnapshot: 'نصف', quantity: 1, unitPriceYer: 300, addons: [], lineTotalYer: calculateRestaurantLineTotal(300, 1, []) },
      { id: 'field-full', menuItemId: 'rice', itemNameSnapshot: 'رز', portionId: 'full', portionLabelSnapshot: 'كامل', quantity: 1, unitPriceYer: 600, addons: [], lineTotalYer: calculateRestaurantLineTotal(600, 1, []) },
    ]
    const result = createRestaurantOrder(emptyRestaurantWorkspace(), { lines }, '2026-12-13T09:00:00.000Z')
    expect(result.orders[0].totalYer).toBe(900)
    expect(result.orders[0].lines).toHaveLength(2)
  })
})
