import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import {
  cancelPurchase,
  cancelSale,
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
import { saveProduct } from './products'
import { buildStoreReport } from './reports'
import type { Store } from './types'

const dateKey = '2026-12-07'
const timestamp = new Date().toISOString()

async function seedStore(): Promise<Store> {
  const store: Store = {
    id: 'ledger-store',
    storeId: 'ledger-store',
    createdAt: timestamp,
    updatedAt: timestamp,
    name: 'محل اختبار تسوية الدفاتر',
    activity: 'grocery',
    role: 'owner',
    preventNegativeStock: true,
  }
  await db.stores.put(store)
  return store
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('تطابق سجل الحركات مع الأرصدة', () => {
  it('يطابق المخزون والصندوق بعد الشراء والبيع والمرتجع والتلف والجرد', async () => {
    const store = await seedStore()
    const product = await saveProduct(store.id, {
      name: 'سكر',
      quantity: 10,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 100,
      retailPrice: 150,
      wholesalePrice: 130,
      reorderLevel: 2,
      archived: false,
    })

    await openCash({
      storeId: store.id,
      openingBalance: 10_000,
      dateKey,
      idempotencyKey: 'ledger-opening',
    })

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 500,
      creditPaid: 0,
      dateKey,
      idempotencyKey: 'ledger-purchase',
    })

    await createPurchaseReturn({
      storeId: store.id,
      purchaseId: purchase.id,
      lines: [{ productId: product.id, quantity: 1 }],
      dateKey,
      idempotencyKey: 'ledger-purchase-return',
    })

    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 3, unitPrice: 150 }],
      cashPaid: 450,
      creditPaid: 0,
      dateKey,
      idempotencyKey: 'ledger-sale',
    })

    await createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash',
      dateKey,
      idempotencyKey: 'ledger-sale-return',
    })

    await recordDamage({
      storeId: store.id,
      productId: product.id,
      quantity: 1,
      dateKey,
      idempotencyKey: 'ledger-damage',
    })

    await recordStockCount({
      storeId: store.id,
      productId: product.id,
      actualQuantity: 11,
      dateKey,
      idempotencyKey: 'ledger-stock-count',
    })

    const finalProduct = await db.products.get(product.id)
    const stockMovements = await db.stockMovements
      .where('storeId').equals(store.id)
      .filter((movement) => movement.productId === product.id)
      .toArray()
    const cashMovements = await db.cashMovements
      .where('storeId').equals(store.id)
      .toArray()
    const cashAccount = await db.cashAccounts.where('storeId').equals(store.id).first()

    const ledgerStock = stockMovements.reduce((sum, movement) => sum + movement.quantityChange, 0)
    const ledgerCash = cashMovements.reduce(
      (sum, movement) => sum + (movement.direction === 'in' ? movement.amount : -movement.amount),
      0,
    )
    const ledgerStockValue = stockMovements.reduce((sum, movement) => sum + movement.costImpact, 0)

    expect(finalProduct?.quantity).toBe(11)
    expect(ledgerStock).toBe(finalProduct?.quantity)
    expect(finalProduct?.stockValue).toBe(1_100)
    expect(ledgerStockValue).toBe(finalProduct?.stockValue)
    expect(cashAccount?.balance).toBe(9_900)
    expect(ledgerCash).toBe(cashAccount?.balance)
    expect(stockMovements.map((movement) => movement.type)).toEqual(
      expect.arrayContaining(['opening', 'purchase', 'purchase_return', 'sale', 'sale_return', 'damage', 'count']),
    )
    expect(cashMovements.map((movement) => movement.type)).toEqual(
      expect.arrayContaining(['opening', 'purchase', 'purchase_return', 'sale', 'sale_return']),
    )
  })

  it('يسجل قيوداً عكسية عند إلغاء فاتورة البيع والشراء', async () => {
    const store = await seedStore()
    const product = await saveProduct(store.id, {
      name: 'دفتر',
      quantity: 10,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 100,
      retailPrice: 150,
      wholesalePrice: 130,
      reorderLevel: 1,
      archived: false,
    })
    await openCash({
      storeId: store.id,
      openingBalance: 5_000,
      dateKey,
      idempotencyKey: 'cancel-ledger-opening',
    })
    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 200,
      creditPaid: 0,
      dateKey,
      idempotencyKey: 'cancel-ledger-purchase',
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      dateKey,
      idempotencyKey: 'cancel-ledger-sale',
    })

    await cancelSale(store.id, sale.id, 'cancel-ledger-sale-reversal', 'اختبار القيد العكسي', dateKey)
    await cancelPurchase(store.id, purchase.id, 'cancel-ledger-purchase-reversal', 'اختبار القيد العكسي', dateKey)

    const finalProduct = await db.products.get(product.id)
    const stockMovements = await db.stockMovements
      .where('storeId').equals(store.id)
      .filter((movement) => movement.productId === product.id)
      .toArray()
    const cashMovements = await db.cashMovements.where('storeId').equals(store.id).toArray()
    const cashAccount = await db.cashAccounts.where('storeId').equals(store.id).first()
    const ledgerStock = stockMovements.reduce((sum, movement) => sum + movement.quantityChange, 0)
    const ledgerStockValue = stockMovements.reduce((sum, movement) => sum + movement.costImpact, 0)
    const ledgerCash = cashMovements.reduce(
      (sum, movement) => sum + (movement.direction === 'in' ? movement.amount : -movement.amount),
      0,
    )

    expect(finalProduct?.quantity).toBe(10)
    expect(ledgerStock).toBe(finalProduct?.quantity)
    expect(finalProduct?.stockValue).toBe(1_000)
    expect(ledgerStockValue).toBe(finalProduct?.stockValue)
    expect(cashAccount?.balance).toBe(5_000)
    expect(ledgerCash).toBe(cashAccount?.balance)
    expect(stockMovements.map((movement) => movement.type)).toEqual(
      expect.arrayContaining(['sale_cancel', 'purchase_cancel']),
    )
  })


  it('يطابق رحلة التاجر الكاملة من الرصيد الافتتاحي حتى التقرير وإقفال الدفاتر', async () => {
    const store = await seedStore()
    const product = await saveProduct(store.id, {
      name: 'أرز',
      quantity: 0,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 0,
      retailPrice: 200,
      wholesalePrice: 180,
      reorderLevel: 2,
      archived: false,
    })
    const timestamp = new Date().toISOString()
    await db.customers.put({
      id: 'journey-customer', storeId: store.id, createdAt: timestamp, updatedAt: timestamp,
      name: 'عميل الرحلة', creditLimit: 2_000, balance: 0,
    })
    await db.suppliers.put({
      id: 'journey-supplier', storeId: store.id, createdAt: timestamp, updatedAt: timestamp,
      name: 'مورد الرحلة', balance: 0,
    })

    await openCash({ storeId: store.id, openingBalance: 10_000, dateKey, idempotencyKey: 'journey-opening' })
    const purchase = await createPurchase({
      storeId: store.id, supplierId: 'journey-supplier',
      lines: [{ productId: product.id, quantity: 10, unitCost: 100 }],
      cashPaid: 600, creditPaid: 400, dateKey, idempotencyKey: 'journey-purchase',
    })
    const sale = await createSale({
      storeId: store.id, customerId: 'journey-customer',
      lines: [{ productId: product.id, quantity: 4, unitPrice: 200 }],
      cashPaid: 300, creditPaid: 500, dateKey, idempotencyKey: 'journey-sale',
    })
    const saleRetry = await createSale({
      storeId: store.id, customerId: 'journey-customer',
      lines: [{ productId: product.id, quantity: 4, unitPrice: 200 }],
      cashPaid: 300, creditPaid: 500, dateKey, idempotencyKey: 'journey-sale',
    })
    expect(saleRetry.id).toBe(sale.id)

    const customerPayment = await createPayment({
      storeId: store.id, partyType: 'customer', partyId: 'journey-customer',
      amount: 200, dateKey, idempotencyKey: 'journey-customer-payment',
    })
    const customerPaymentRetry = await createPayment({
      storeId: store.id, partyType: 'customer', partyId: 'journey-customer',
      amount: 200, dateKey, idempotencyKey: 'journey-customer-payment',
    })
    expect(customerPaymentRetry.id).toBe(customerPayment.id)
    await createPayment({
      storeId: store.id, partyType: 'supplier', partyId: 'journey-supplier',
      amount: 100, dateKey, idempotencyKey: 'journey-supplier-payment',
    })

    await createPurchaseReturn({
      storeId: store.id, purchaseId: purchase.id,
      lines: [{ productId: product.id, quantity: 1 }],
      dateKey, idempotencyKey: 'journey-purchase-return',
    })
    await createSaleReturn({
      storeId: store.id, saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash', dateKey, idempotencyKey: 'journey-sale-return',
    })
    await recordDamage({
      storeId: store.id, productId: product.id, quantity: 1,
      dateKey, idempotencyKey: 'journey-damage',
    })
    await createExpense({
      storeId: store.id, amount: 50, category: 'كهرباء',
      dateKey, idempotencyKey: 'journey-expense',
    })
    await createWithdrawal({
      storeId: store.id, amount: 25, note: 'سحب شخصي',
      dateKey, idempotencyKey: 'journey-withdrawal',
    })

    const finalProduct = await db.products.get(product.id)
    const cash = await db.cashAccounts.where('storeId').equals(store.id).first()
    const customer = await db.customers.get('journey-customer')
    const supplier = await db.suppliers.get('journey-supplier')
    const customerDebt = await db.debts.where('storeId').equals(store.id)
      .filter((debt) => debt.partyType === 'customer').first()
    const supplierDebt = await db.debts.where('storeId').equals(store.id)
      .filter((debt) => debt.partyType === 'supplier').first()
    const stockMovements = await db.stockMovements.where('storeId').equals(store.id).toArray()
    const cashMovements = await db.cashMovements.where('storeId').equals(store.id).toArray()
    const report = await buildStoreReport(store.id, 'today', new Date('2026-12-07T12:00:00+03:00'))

    expect(finalProduct).toMatchObject({ quantity: 5, stockValue: 500 })
    expect(stockMovements.reduce((sum, item) => sum + item.quantityChange, 0)).toBe(5)
    expect(stockMovements.reduce((sum, item) => sum + item.costImpact, 0)).toBe(500)
    expect(cash?.balance).toBe(9_725)
    expect(cashMovements.reduce((sum, item) => sum + (item.direction === 'in' ? item.amount : -item.amount), 0)).toBe(9_725)
    expect(customer?.balance).toBe(100)
    expect(customerDebt).toMatchObject({ originalAmount: 500, remainingAmount: 100, settled: false })
    expect(supplier?.balance).toBe(200)
    expect(supplierDebt).toMatchObject({ originalAmount: 400, remainingAmount: 200, settled: false })
    expect(await db.sales.where('storeId').equals(store.id).count()).toBe(1)
    expect(await db.payments.where('storeId').equals(store.id).count()).toBe(2)
    expect(await db.saleReturns.where('storeId').equals(store.id).count()).toBe(1)
    expect(await db.purchaseReturns.where('storeId').equals(store.id).count()).toBe(1)

    const cashReferences = await Promise.all(cashMovements.map(async (movement) => {
      if (movement.type === 'opening' || movement.type === 'withdrawal') return db.cashAccounts.get(movement.referenceId)
      if (movement.type === 'purchase') return db.purchases.get(movement.referenceId)
      if (movement.type === 'sale') return db.sales.get(movement.referenceId)
      if (movement.type === 'customer_payment' || movement.type === 'supplier_payment') return db.payments.get(movement.referenceId)
      if (movement.type === 'expense') return db.expenses.get(movement.referenceId)
      if (movement.type === 'sale_return') return db.saleReturns.get(movement.referenceId)
      if (movement.type === 'purchase_return') return db.purchaseReturns.get(movement.referenceId)
      if (movement.type === 'damage') return db.damages.get(movement.referenceId)
      if (movement.type === 'stock_count') return db.stockCounts.get(movement.referenceId)
      if (movement.type === 'sale_cancel') return db.sales.get(movement.referenceId)
      return db.purchases.get(movement.referenceId)
    }))
    expect(cashReferences.every((reference) => reference?.storeId === store.id)).toBe(true)

    const stockReferences = await Promise.all(stockMovements.map(async (movement) => {
      if (movement.type === 'opening') return db.products.get(movement.referenceId)
      if (movement.type === 'purchase' || movement.type === 'purchase_cancel') return db.purchases.get(movement.referenceId)
      if (movement.type === 'sale' || movement.type === 'sale_cancel') return db.sales.get(movement.referenceId)
      if (movement.type === 'purchase_return') return db.purchaseReturns.get(movement.referenceId)
      if (movement.type === 'sale_return') return db.saleReturns.get(movement.referenceId)
      if (movement.type === 'damage') return db.damages.get(movement.referenceId)
      return db.stockCounts.get(movement.referenceId)
    }))
    expect(stockReferences.every((reference) => reference?.storeId === store.id)).toBe(true)

    expect(report).toMatchObject({
      grossSales: 800,
      returnedSales: 200,
      sales: 600,
      costOfGoods: 300,
      expenses: 50,
      damageCost: 100,
      profit: 150,
      cashIn: 500,
      cashOut: 775,
      cashBalance: 9_725,
      currentCustomerDebt: 100,
      currentSupplierDebt: 200,
    })
  })

})
