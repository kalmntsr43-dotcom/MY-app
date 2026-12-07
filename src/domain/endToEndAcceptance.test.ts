import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { closeDay } from './closing'
import { buildStoreReport } from './reports'
import {
  createExpense,
  createPayment,
  createPurchase,
  createPurchaseReturn,
  createSale,
  createSaleReturn,
  createWithdrawal,
  openCash,
  recordDamage,
  recordStockCount,
} from './operations'
import type { Customer, Product, Store, Supplier } from './types'

const timestamp = '2026-12-07T08:00:00.000Z'
const dateKey = '2026-12-07'

async function seedAcceptanceStore() {
  const store: Store = {
    id: 'acceptance-store',
    storeId: 'acceptance-store',
    createdAt: timestamp,
    updatedAt: timestamp,
    name: 'محل اختبار رحلة متكاملة',
    activity: 'grocery',
    role: 'owner',
    preventNegativeStock: true,
  }
  const product: Product = {
    id: 'acceptance-product',
    storeId: store.id,
    createdAt: timestamp,
    updatedAt: timestamp,
    name: 'صنف اختبار',
    quantity: 0,
    unit: 'piece',
    unitsPerCarton: 12,
    stockValue: 0,
    lastKnownCost: 0,
    retailPrice: 150,
    wholesalePrice: 130,
    reorderLevel: 2,
    archived: false,
  }
  const customer: Customer = {
    id: 'acceptance-customer',
    storeId: store.id,
    createdAt: timestamp,
    updatedAt: timestamp,
    name: 'عميل اختبار',
    creditLimit: 1000,
    balance: 0,
  }
  const supplier: Supplier = {
    id: 'acceptance-supplier',
    storeId: store.id,
    createdAt: timestamp,
    updatedAt: timestamp,
    name: 'مورد اختبار',
    balance: 0,
  }
  await db.stores.put(store)
  await db.products.put(product)
  await db.customers.put(customer)
  await db.suppliers.put(supplier)
  return { store, product, customer, supplier }
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('قبول الرحلات التجارية المتكاملة - المرحلة 8.2', () => {
  it('يربط الشراء والبيع والديون والتسديد والمرتجعات والتالف والجرد والمصروفات وإقفال اليوم في رحلة واحدة', async () => {
    const { store, product, customer, supplier } = await seedAcceptanceStore()

    await openCash({
      storeId: store.id,
      openingBalance: 5000,
      dateKey,
      idempotencyKey: 'acceptance-opening',
    })

    const purchase = await createPurchase({
      storeId: store.id,
      supplierId: supplier.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100 }],
      cashPaid: 500,
      creditPaid: 500,
      dateKey,
      idempotencyKey: 'acceptance-purchase',
    })

    const sale = await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 4, unitPrice: 150 }],
      cashPaid: 300,
      creditPaid: 300,
      dateKey,
      idempotencyKey: 'acceptance-sale',
    })

    await createPayment({
      storeId: store.id,
      partyType: 'customer',
      partyId: customer.id,
      amount: 100,
      channel: 'cash',
      dateKey,
      idempotencyKey: 'acceptance-customer-payment',
    })

    await createPayment({
      storeId: store.id,
      partyType: 'supplier',
      partyId: supplier.id,
      amount: 200,
      channel: 'cash',
      dateKey,
      idempotencyKey: 'acceptance-supplier-payment',
    })

    const saleReturn = await createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'credit',
      dateKey,
      idempotencyKey: 'acceptance-sale-return',
    })

    const purchaseReturn = await createPurchaseReturn({
      storeId: store.id,
      purchaseId: purchase.id,
      lines: [{ productId: product.id, quantity: 1 }],
      dateKey,
      idempotencyKey: 'acceptance-purchase-return',
    })

    await recordDamage({
      storeId: store.id,
      productId: product.id,
      quantity: 1,
      note: 'تالف أثناء التخزين',
      dateKey,
      idempotencyKey: 'acceptance-damage',
    })

    const count = await recordStockCount({
      storeId: store.id,
      productId: product.id,
      actualQuantity: 4,
      note: 'مطابقة الجرد الفعلي',
      dateKey,
      idempotencyKey: 'acceptance-stock-count',
    })

    await createExpense({
      storeId: store.id,
      amount: 100,
      category: 'مصاريف تشغيل',
      note: 'مصروف يومي',
      dateKey,
      idempotencyKey: 'acceptance-expense',
    })

    await createWithdrawal({
      storeId: store.id,
      amount: 50,
      note: 'سحب شخصي',
      dateKey,
      idempotencyKey: 'acceptance-withdrawal',
    })

    const finalProduct = await db.products.get(product.id)
    const finalCustomer = await db.customers.get(customer.id)
    const finalSupplier = await db.suppliers.get(supplier.id)
    const cash = await db.cashAccounts.where('storeId').equals(store.id).first()
    const cashMovements = await db.cashMovements.where('storeId').equals(store.id).toArray()
    const stockMovements = await db.stockMovements.where('storeId').equals(store.id).toArray()
    const debts = await db.debts.where('storeId').equals(store.id).toArray()

    expect(saleReturn.totalAmount).toBe(150)
    expect(purchaseReturn.totalAmount).toBe(100)
    expect(count.difference).toBe(-1)

    expect(finalProduct).toMatchObject({ quantity: 4, stockValue: 400 })
    expect(finalCustomer?.balance).toBe(50)
    expect(finalSupplier?.balance).toBe(200)
    expect(cash?.balance).toBe(4550)
    expect(debts.filter((debt) => debt.partyType === 'customer').reduce((sum, debt) => sum + debt.remainingAmount, 0)).toBe(50)
    expect(debts.filter((debt) => debt.partyType === 'supplier').reduce((sum, debt) => sum + debt.remainingAmount, 0)).toBe(200)

    const stockQuantityFromLedger = stockMovements.reduce((sum, movement) => sum + movement.quantityChange, 0)
    const stockValueFromLedger = stockMovements.reduce((sum, movement) => sum + movement.costImpact, 0)
    expect(stockQuantityFromLedger).toBe(4)
    expect(stockValueFromLedger).toBe(400)

    const report = await buildStoreReport(store.id, 'today', new Date('2026-12-07T12:00:00+03:00'))
    expect(report.grossSales).toBe(600)
    expect(report.returnedSales).toBe(150)
    expect(report.sales).toBe(450)
    expect(report.costOfGoods).toBe(300)
    expect(report.damageCost).toBe(100)
    expect(report.expenses).toBe(100)
    expect(report.profit).toBe(-50)
    expect(report.cashIn).toBe(400)
    expect(report.cashOut).toBe(850)
    expect(report.cashBalance).toBe(4550)
    expect(report.currentCustomerDebt).toBe(50)
    expect(report.currentSupplierDebt).toBe(200)
    expect(report.productQuantities.find((item) => item.productId === product.id)?.quantity).toBe(3) // Net units sold after the one-unit return, not stock on hand.

    const close = await closeDay(store.id, 4550, 'مطابق للصندوق الفعلي', dateKey, 'acceptance-close')
    expect(close.expectedCash).toBe(4550)
    expect(close.actualCash).toBe(4550)
    expect(close.difference).toBe(0)
  })

  it('لا يترك أثراً جزئياً عند رفض مصروف يتجاوز رصيد الصندوق أو بيع يتجاوز المخزون', async () => {
    const { store, product } = await seedAcceptanceStore()
    await openCash({
      storeId: store.id,
      openingBalance: 100,
      dateKey,
      idempotencyKey: 'rollback-opening',
    })

    await expect(createExpense({
      storeId: store.id,
      amount: 200,
      category: 'مصروف غير ممكن',
      dateKey,
      idempotencyKey: 'rollback-expense',
    })).rejects.toThrow('لا يمكن أن يصبح الصندوق سالباً')

    expect(await db.expenses.where('storeId').equals(store.id).count()).toBe(0)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(100)
    expect(await db.cashMovements.where('storeId').equals(store.id).filter((movement) => movement.type === 'expense').count()).toBe(0)

    await expect(createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      dateKey,
      idempotencyKey: 'rollback-sale',
    })).rejects.toThrow('لا يمكن بيع')

    expect(await db.sales.where('storeId').equals(store.id).count()).toBe(0)
    expect((await db.products.get(product.id))?.quantity).toBe(0)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(100)
    expect(await db.stockMovements.where('storeId').equals(store.id).count()).toBe(0)
  })
})
