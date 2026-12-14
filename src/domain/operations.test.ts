import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { cancelPurchase, cancelSale, createExpense, createPayment, createWithdrawal, createPurchase, createPurchaseReturn, createSale, createSaleReturn, getStoreProfitSnapshot, openCash, recordDamage, recordStockCount } from './operations'
import { archiveProduct } from './products'
import { closeDay } from './closing'
import { archiveProductVariant } from './productVariants'
import type { Customer, Product, ProductVariant, Store, Supplier } from './types'

const now = new Date().toISOString()

async function seedStore() {
  const store: Store = {
    id: 'store-1',
    storeId: 'store-1',
    createdAt: now,
    updatedAt: now,
    name: 'محل تجريبي',
    activity: 'grocery',
    role: 'owner',
    preventNegativeStock: true,
  }
  await db.stores.put(store)

  const product: Product = {
    id: 'product-1',
    storeId: store.id,
    createdAt: now,
    updatedAt: now,
    name: 'قلم',
    quantity: 0,
    unit: 'piece',
    unitsPerCarton: 1,
    stockValue: 0,
    lastKnownCost: 0,
    retailPrice: 150,
    wholesalePrice: 130,
    reorderLevel: 2,
    archived: false,
  }
  await db.products.put(product)

  const customer: Customer = {
    id: 'customer-1',
    storeId: store.id,
    createdAt: now,
    updatedAt: now,
    name: 'عميل تجريبي',
    creditLimit: 1000,
    balance: 0,
  }
  await db.customers.put(customer)

  const supplier: Supplier = {
    id: 'supplier-1',
    storeId: store.id,
    createdAt: now,
    updatedAt: now,
    name: 'مورد تجريبي',
    balance: 0,
  }
  await db.suppliers.put(supplier)
  return { store, product, customer, supplier }
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('معاملات المرحلة 2A', () => {
  it('يحفظ سطرين للمنتج نفسه بمعرفين مستقلين ويخصم إجمالي الكمية مرة واحدة', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'duplicate-product-lines-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'duplicate-product-lines-stock-in',
    })

    const sale = await createSale({
      storeId: store.id,
      lines: [
        { productId: product.id, quantity: 1, unitPrice: 150 },
        { productId: product.id, quantity: 2, unitPrice: 140 },
      ],
      cashPaid: 430,
      creditPaid: 0,
      idempotencyKey: 'duplicate-product-lines-sale',
    })

    expect(sale.lines).toHaveLength(2)
    expect(sale.lines.map((line) => line.productId)).toEqual([product.id, product.id])
    expect(sale.lines[0].lineId).toBeTruthy()
    expect(sale.lines[1].lineId).toBeTruthy()
    expect(sale.lines[0].lineId).not.toBe(sale.lines[1].lineId)
    expect((await db.products.get(product.id))?.quantity).toBe(2)
    expect(await db.stockMovements.where('referenceId').equals(sale.id).count()).toBe(2)

    const event = await db.syncOutbox.where('idempotencyKey').equals('duplicate-product-lines-sale').first()
    expect(event?.payload).toMatchObject({
      lines: [
        { productId: product.id, quantity: 1, unitPrice: 150 },
        { productId: product.id, quantity: 2, unitPrice: 140 },
      ],
    })
  })

  it('يربط البيع والشراء بطابور المزامنة داخل المعاملة المحلية نفسها', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 5000, idempotencyKey: 'outbox-purchase-opening' })
    const purchaseInput = {
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'outbox-purchase-atomic-001',
    }
    const purchase = await createPurchase(purchaseInput)
    const saleInput = {
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'outbox-sale-atomic-001',
    }
    const sale = await createSale(saleInput)

    expect(purchase.lines[0].lineId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
    expect(sale.lines[0].lineId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
    expect(sale.lines[0].lineId).not.toBe(purchase.lines[0].lineId)

    const queued = await db.syncOutbox.where('storeId').equals(store.id).sortBy('createdAt')
    expect(queued).toHaveLength(3)
    const byType = new Map(queued.map((event) => [event.eventType, event]))
    expect([...byType.keys()].sort()).toEqual(['cash.opening_created', 'purchase.created', 'sale.created'].sort())
    expect(byType.get('cash.opening_created')?.payload).toMatchObject({ schemaVersion: 1, account: { balance: 5000 }, movement: { type: 'opening', amount: 5000 } })
    expect(byType.get('purchase.created')?.payload).toMatchObject({
      schemaVersion: 1,
      purchase: { id: purchase.id, total: 500 },
      lines: [{ productId: product.id, quantity: 5, unitCost: 100 }],
    })
    expect(byType.get('sale.created')?.payload).toMatchObject({
      schemaVersion: 1,
      sale: { id: sale.id, total: 150 },
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
    })

    await createSale(saleInput)
    expect(await db.syncOutbox.where('storeId').equals(store.id).count()).toBe(3)
  })

  it('يسجل بقية العمليات المحاسبية والمخزنية في الطابور مع بياناتها المرتبطة', async () => {
    const { store, product, customer } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 10_000, idempotencyKey: 'outbox-coverage-opening' })

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100 }],
      cashPaid: 1000, creditPaid: 0, idempotencyKey: 'outbox-coverage-purchase',
    })
    const cashSale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 300, creditPaid: 0, idempotencyKey: 'outbox-coverage-cash-sale',
    })
    const saleReturn = await createSaleReturn({
      storeId: store.id, saleId: cashSale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash', idempotencyKey: 'outbox-coverage-sale-return',
    })
    const purchaseReturn = await createPurchaseReturn({
      storeId: store.id, purchaseId: purchase.id,
      lines: [{ productId: product.id, quantity: 1 }],
      idempotencyKey: 'outbox-coverage-purchase-return',
    })

    await createSale({
      storeId: store.id, customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 0, creditPaid: 150, idempotencyKey: 'outbox-coverage-credit-sale',
    })
    const payment = await createPayment({
      storeId: store.id, partyType: 'customer', partyId: customer.id,
      amount: 50, idempotencyKey: 'outbox-coverage-payment',
    })
    const expense = await createExpense({
      storeId: store.id, amount: 100, category: 'نقل',
      idempotencyKey: 'outbox-coverage-expense',
    })
    await createWithdrawal({
      storeId: store.id, amount: 50, note: 'سحب',
      idempotencyKey: 'outbox-coverage-withdrawal',
    })
    const saleToCancel = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150, creditPaid: 0, idempotencyKey: 'outbox-coverage-cancel-sale',
    })
    await cancelSale(store.id, saleToCancel.id, 'outbox-coverage-sale-cancel')
    const purchaseToCancel = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitCost: 100 }],
      cashPaid: 100, creditPaid: 0, idempotencyKey: 'outbox-coverage-cancel-purchase',
    })
    await cancelPurchase(store.id, purchaseToCancel.id, 'outbox-coverage-purchase-cancel')

    const damage = await recordDamage({
      storeId: store.id, productId: product.id, quantity: 1,
      idempotencyKey: 'outbox-coverage-damage',
    })
    const currentProduct = await db.products.get(product.id)
    const count = await recordStockCount({
      storeId: store.id, productId: product.id,
      actualQuantity: currentProduct!.quantity,
      idempotencyKey: 'outbox-coverage-count',
    })


    const events = await db.syncOutbox.where('storeId').equals(store.id).toArray()
    const eventTypes = events.map((event) => event.eventType)
    for (const expected of [
      'cash.opening_created', 'purchase.created', 'sale.created',
      'sale_return.created', 'purchase_return.created', 'payment.created',
      'expense.created', 'cash.withdrawal_created', 'inventory.damage_created',
      'inventory.stock_count_created', 'sale.cancelled', 'purchase.cancelled',
    ]) expect(eventTypes).toContain(expected)

    const payloadFor = (type: string) => events.find((event) => event.eventType === type)!.payload
    expect(payloadFor('payment.created')).toMatchObject({
      payment: { id: payment.id, amount: 50 },
      allocations: [{ amount: 50 }],
    })
    expect(payloadFor('sale_return.created')).toMatchObject({ saleReturn: { id: saleReturn.id }, sale: { id: cashSale.id } })
    expect(payloadFor('purchase_return.created')).toMatchObject({ purchaseReturn: { id: purchaseReturn.id }, purchase: { id: purchase.id } })
    expect(payloadFor('inventory.damage_created')).toMatchObject({ damage: { id: damage.id }, product: { id: product.id } })
    expect(payloadFor('inventory.stock_count_created')).toMatchObject({ count: { id: count.id }, product: { id: product.id } })
    expect(payloadFor('expense.created')).toMatchObject({ expense: { id: expense.id } })
    expect(payloadFor('sale.cancelled')).toMatchObject({ sale: { id: saleToCancel.id, status: 'cancelled' } })
    expect(payloadFor('purchase.cancelled')).toMatchObject({ purchase: { id: purchaseToCancel.id, status: 'cancelled' } })
    expect(events.every((event) => event.payload.schemaVersion === 1)).toBe(true)
  })

  it('يرفض إتمام البيع محلياً إذا تعذر تسجيل حدثه في طابور المزامنة', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 500, idempotencyKey: 'outbox-rollback-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'outbox-rollback-purchase',
    })
    await db.syncOutbox.add({
      id: 'existing-outbox-event',
      storeId: store.id,
      eventType: 'purchase.created',
      idempotencyKey: 'outbox-rollback-sale',
      payload: { schemaVersion: 1 },
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    })

    await expect(createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'outbox-rollback-sale',
    })).rejects.toThrow('مفتاح المزامنة مستخدم لعملية مختلفة.')

    expect(await db.sales.count()).toBe(0)
    expect((await db.products.get(product.id))?.quantity).toBe(2)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(300)
  })
  it('يرفض إعادة استخدام مفتاح الرصيد الافتتاحي بمبلغ مختلف', async () => {
    const { store } = await seedStore()
    const original = await openCash({
      storeId: store.id,
      openingBalance: 700,
      idempotencyKey: 'opening-idempotency-conflict',
      dateKey: '2026-12-07',
    })
    await expect(openCash({
      storeId: store.id,
      openingBalance: 900,
      idempotencyKey: 'opening-idempotency-conflict',
      dateKey: '2026-12-07',
    })).rejects.toThrow('مفتاح الرصيد الافتتاحي مستخدم لطلب مختلف')
    expect((await db.cashAccounts.get(original.id))?.balance).toBe(700)
    expect(await db.cashMovements.where('storeId').equals(store.id).count()).toBe(1)
  })

  it('يرفض إعادة استخدام مفتاح التسديد مع قناة أو ملاحظة مختلفة', async () => {
    const { store, product, customer } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'payment-idempotency-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'payment-idempotency-purchase',
    })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 0,
      creditPaid: 150,
      idempotencyKey: 'payment-idempotency-sale',
    })
    await createPayment({
      storeId: store.id,
      partyType: 'customer',
      partyId: customer.id,
      amount: 50,
      channel: 'cash',
      note: 'دفعة أولى',
      idempotencyKey: 'payment-idempotency-conflict',
    })
    await expect(createPayment({
      storeId: store.id,
      partyType: 'customer',
      partyId: customer.id,
      amount: 50,
      channel: 'wallet',
      note: 'دفعة أولى',
      idempotencyKey: 'payment-idempotency-conflict',
    })).rejects.toThrow('مفتاح التسديد مستخدم لعملية مختلفة')
    expect(await db.payments.count()).toBe(1)
    expect((await db.customers.get(customer.id))?.balance).toBe(100)
  })

  it('يرفض إعادة استخدام مفتاح التلف والجرد لمدخلات مختلفة دون تكرار الأثر', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 2000, idempotencyKey: 'damage-count-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100 }],
      cashPaid: 1000,
      creditPaid: 0,
      idempotencyKey: 'damage-count-stock',
    })
    await recordDamage({
      storeId: store.id, productId: product.id, quantity: 2,
      note: 'تالف', idempotencyKey: 'damage-payload-conflict',
    })
    await expect(recordDamage({
      storeId: store.id, productId: product.id, quantity: 3,
      note: 'تالف', idempotencyKey: 'damage-payload-conflict',
    })).rejects.toThrow('مفتاح التلف مستخدم لطلب مختلف')
    expect((await db.products.get(product.id))?.quantity).toBe(8)
    expect(await db.damages.count()).toBe(1)

    const count = await recordStockCount({
      storeId: store.id, productId: product.id, actualQuantity: 7,
      note: 'جرد أول', idempotencyKey: 'count-payload-conflict',
    })
    await expect(recordStockCount({
      storeId: store.id, productId: product.id, actualQuantity: 6,
      note: 'جرد أول', idempotencyKey: 'count-payload-conflict',
    })).rejects.toThrow('مفتاح الجرد مستخدم لطلب مختلف')
    expect((await db.products.get(product.id))?.quantity).toBe(7)
    expect(await db.stockCounts.count()).toBe(1)
    expect((await db.stockCounts.get(count.id))?.actualQuantity).toBe(7)
  })

  it('يرفض إعادة استخدام مفتاح مرتجع البيع مع فاتورة أو طريقة رد مختلفة', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 2000, idempotencyKey: 'return-idempotency-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 4, unitCost: 100 }],
      cashPaid: 400,
      creditPaid: 0,
      idempotencyKey: 'return-idempotency-purchase',
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'return-idempotency-sale',
    })
    await createSaleReturn({
      storeId: store.id, saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash', idempotencyKey: 'return-payload-conflict',
    })
    await expect(createSaleReturn({
      storeId: store.id, saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'credit', idempotencyKey: 'return-payload-conflict',
    })).rejects.toThrow('مفتاح مرتجع البيع مستخدم لطلب مختلف')
    expect((await db.products.get(product.id))?.quantity).toBe(3)
    expect(await db.saleReturns.count()).toBe(1)
  })

  it('يرفض إعادة استخدام مفتاح البيع مع بيانات مختلفة دون تكرار الأثر المالي أو المخزني', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'sale-idempotency-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'sale-idempotency-stock',
    })
    const original = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'sale-idempotency-conflict',
    })

    await expect(createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'sale-idempotency-conflict',
    })).rejects.toThrow('مفتاح البيع مستخدم لطلب مختلف')

    expect(await db.sales.count()).toBe(1)
    expect((await db.sales.toArray())[0].id).toBe(original.id)
    expect((await db.products.get(product.id))?.quantity).toBe(4)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(650)
  })

  it('يرفض إعادة استخدام مفتاح الشراء مع بيانات مختلفة دون تكرار أثر المخزون', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 500, idempotencyKey: 'purchase-idempotency-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'purchase-idempotency-conflict',
    })

    await expect(createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 3, unitCost: 100, lineTotal: 300 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'purchase-idempotency-conflict',
    })).rejects.toThrow('مفتاح الشراء مستخدم لطلب مختلف')

    expect(await db.purchases.count()).toBe(1)
    expect((await db.products.get(product.id))?.quantity).toBe(2)
    expect((await db.products.get(product.id))?.stockValue).toBe(200)
  })

  it('يرفض إعادة استخدام مفتاح المصروف مع مبلغ أو وصف مختلف', async () => {
    const { store } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'expense-idempotency-opening' })
    const original = await createExpense({
      storeId: store.id,
      amount: 100,
      category: 'نقل',
      note: 'مشوار',
      idempotencyKey: 'expense-idempotency-conflict',
    })

    await expect(createExpense({
      storeId: store.id,
      amount: 200,
      category: 'نقل',
      note: 'مشوار',
      idempotencyKey: 'expense-idempotency-conflict',
    })).rejects.toThrow('مفتاح المصروف مستخدم لطلب مختلف')

    expect(await db.expenses.count()).toBe(1)
    expect((await db.expenses.toArray())[0].id).toBe(original.id)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(900)
  })

  it('preserves explicit cash deficit policy on financial retries and sync events', async () => {
    const { store, product, supplier } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 10, idempotencyKey: 'stage4-expense-policy-opening' })
    const expense = { storeId: store.id, amount: 20, category: 'نقل', idempotencyKey: 'stage4-expense-policy', allowNegativeCash: true }
    await createExpense(expense)
    await createExpense(expense)
    await expect(createExpense({ ...expense, allowNegativeCash: false })).rejects.toThrow('مفتاح المصروف')
    const withdrawal = { storeId: store.id, amount: 5, note: 'سحب', idempotencyKey: 'stage4-withdraw-policy', allowNegativeCash: true }
    await createWithdrawal(withdrawal)
    await expect(createWithdrawal({ ...withdrawal, allowNegativeCash: false })).rejects.toThrow('مفتاح السحب')
    await createPurchase({ storeId: store.id, supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitCost: 100 }], cashPaid: 0, creditPaid: 100, idempotencyKey: 'stage4-policy-purchase' })
    const payment = { storeId: store.id, partyType: 'supplier' as const, partyId: supplier.id, amount: 5, idempotencyKey: 'stage4-payment-policy', allowNegativeCash: true }
    await createPayment(payment)
    await expect(createPayment({ ...payment, allowNegativeCash: false })).rejects.toThrow('مفتاح التسديد')
    expect(await db.expenses.count()).toBe(1)
    expect(await db.payments.count()).toBe(1)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(-20)
    const queued = await db.syncOutbox.where('[storeId+idempotencyKey]').equals([store.id, expense.idempotencyKey]).first()
    expect(queued?.payload).toMatchObject({ allowNegativeCash: true })
  })

  it('يرفض إعادة استخدام مفاتيح البيع والشراء والمصروف بتاريخ صريح مختلف', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 5000, idempotencyKey: 'date-replay-opening' })

    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'date-replay-purchase',
      dateKey: '2026-12-06',
    })
    await expect(createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'date-replay-purchase',
      dateKey: '2026-12-07',
    })).rejects.toThrow('مفتاح الشراء مستخدم لطلب مختلف')

    await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'date-replay-sale',
      dateKey: '2026-12-06',
    })
    await expect(createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'date-replay-sale',
      dateKey: '2026-12-07',
    })).rejects.toThrow('مفتاح البيع مستخدم لطلب مختلف')

    await createExpense({
      storeId: store.id, amount: 50, category: 'نقل',
      idempotencyKey: 'date-replay-expense', dateKey: '2026-12-06',
    })
    await expect(createExpense({
      storeId: store.id, amount: 50, category: 'نقل',
      idempotencyKey: 'date-replay-expense', dateKey: '2026-12-07',
    })).rejects.toThrow('مفتاح المصروف مستخدم لطلب مختلف')

    expect(await db.purchases.count()).toBe(1)
    expect(await db.sales.count()).toBe(1)
    expect(await db.expenses.count()).toBe(1)
  })

  it('يرفض اختلاف وحدة البيع أو الشراء عند إعادة استخدام المفتاح', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 3000, idempotencyKey: 'unit-replay-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100 }],
      cashPaid: 500, creditPaid: 0, idempotencyKey: 'unit-replay-stock',
    })

    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unit: 'carton', unitCost: 100 }],
      cashPaid: 100, creditPaid: 0, idempotencyKey: 'unit-replay-purchase',
    })
    await expect(createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitCost: 100 }],
      cashPaid: 100, creditPaid: 0, idempotencyKey: 'unit-replay-purchase',
    })).rejects.toThrow('مفتاح الشراء مستخدم لطلب مختلف')

    await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unit: 'carton', unitPrice: 150 }],
      cashPaid: 150, creditPaid: 0, idempotencyKey: 'unit-replay-sale',
    })
    await expect(createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150, creditPaid: 0, idempotencyKey: 'unit-replay-sale',
    })).rejects.toThrow('مفتاح البيع مستخدم لطلب مختلف')

    expect(await db.purchases.count()).toBe(2)
    expect(await db.sales.count()).toBe(1)
  })

  it('يسجل السحب كنوع مستقل ويرفض إعادة استخدام مفتاحه لطلب مختلف', async () => {
    const { store } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'withdrawal-idempotency-opening' })
    await createWithdrawal({
      storeId: store.id,
      amount: 100,
      note: 'سحب المالك',
      idempotencyKey: 'withdrawal-idempotency-conflict',
    })

    await expect(createWithdrawal({
      storeId: store.id,
      amount: 200,
      note: 'سحب المالك',
      idempotencyKey: 'withdrawal-idempotency-conflict',
    })).rejects.toThrow('مفتاح السحب مستخدم لطلب مختلف')

    const operation = await db.operations.where('idempotencyKey').equals('withdrawal-idempotency-conflict').first()
    expect(operation?.operation).toBe('withdrawal')
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(900)
    expect(await db.cashMovements.where('storeId').equals(store.id).filter((movement) => movement.type === 'withdrawal').count()).toBe(1)
  })

  it('تطبق قبول الصندوق والمخزون والربح المطلوب', async () => {
    const { store, product, customer } = await seedStore()
    await openCash({
      storeId: store.id,
      openingBalance: 2000,
      dateKey: '2026-12-06',
      idempotencyKey: 'opening-1',
    })
    await createPurchase({
      storeId: store.id,
      supplierId: 'supplier-1',
      lines: [{ productId: product.id, quantity: 10, unitCost: 100, lineTotal: 1000 }],
      cashPaid: 1000,
      creditPaid: 0,
      idempotencyKey: 'purchase-1',
      dateKey: '2026-12-06',
    })
    await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'sale-cash-1',
      dateKey: '2026-12-06',
    })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 0,
      creditPaid: 300,
      idempotencyKey: 'sale-credit-1',
      dateKey: '2026-12-06',
    })
    await createExpense({
      storeId: store.id,
      amount: 50,
      category: 'مصاريف تشغيل',
      idempotencyKey: 'expense-1',
      dateKey: '2026-12-06',
    })

    const snapshot = await getStoreProfitSnapshot(store.id, '2026-12-06')
    const finalProduct = await db.products.get(product.id)
    expect(finalProduct?.quantity).toBe(6)
    expect(snapshot.sales).toBe(600)
    expect(snapshot.customerDebt).toBe(300)
    expect(snapshot.cost).toBe(400)
    expect(snapshot.profit).toBe(150)
    expect(snapshot.cash).toBe(1250)

    await createSaleReturn({
      storeId: store.id,
      saleId: (await db.sales.where('storeId').equals(store.id).filter((sale) => sale.creditPaid === 300).first())!.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash',
      idempotencyKey: 'sale-return-1',
      dateKey: '2026-12-06',
    })
    const returnedSnapshot = await getStoreProfitSnapshot(store.id, '2026-12-06')
    const returnedProduct = await db.products.get(product.id)
    expect(returnedProduct?.quantity).toBe(7)
    expect(returnedSnapshot.sales).toBe(450)
    expect(returnedSnapshot.customerDebt).toBe(150)
    expect(returnedSnapshot.cost).toBe(300)
    expect(returnedSnapshot.profit).toBe(100)
    expect(returnedSnapshot.cash).toBe(1250)
  })

  it('يحول شراء وبيع الوزن إلى جرامات مع حفظ سعر الكيلو ووحدة الفاتورة', async () => {
    const { store } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 5000, idempotencyKey: 'weight-opening-cash' })
    const weightProduct: Product = {
      id: 'weight-product',
      storeId: store.id,
      createdAt: now,
      updatedAt: now,
      name: 'بن',
      quantity: 0,
      unit: 'gram',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 0,
      retailPrice: 1500,
      wholesalePrice: 1300,
      reorderLevel: 100,
      archived: false,
    }
    await db.products.put(weightProduct)

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: weightProduct.id, quantity: 2, unit: 'kilogram', unitCost: 1200, lineTotal: 2400 }],
      cashPaid: 2400,
      creditPaid: 0,
      idempotencyKey: 'weight-purchase',
    })
    expect(purchase.lines[0]).toMatchObject({
      quantity: 2000,
      enteredQuantity: 2,
      enteredUnit: 'kilogram',
      unitCost: 1200,
      lineTotal: 2400,
    })
    expect(await db.products.get(weightProduct.id)).toMatchObject({
      quantity: 2000,
      stockValue: 2400,
      lastKnownCost: 1200,
    })

    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: weightProduct.id, quantity: 1, unit: 'half_kilogram', unitPrice: 700 }],
      cashPaid: 700,
      creditPaid: 0,
      idempotencyKey: 'weight-half-kilo-sale',
    })
    expect(sale.lines[0]).toMatchObject({
      quantity: 500,
      enteredQuantity: 1,
      enteredUnit: 'half_kilogram',
      lineTotal: 700,
      cost: 600,
    })
    expect(await db.products.get(weightProduct.id)).toMatchObject({
      quantity: 1500,
      stockValue: 1800,
    })
  })

  it('يحول شراء وبيع الكرتون إلى قطع ويحتفظ بسعر الكرتون', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 5000, idempotencyKey: 'carton-opening-cash' })
    const cartonProduct = { ...product, id: 'carton-product', unitsPerCarton: 12 }
    await db.products.put(cartonProduct)

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: cartonProduct.id, quantity: 2, unit: 'carton', unitCost: 1000, lineTotal: 2000 }],
      cashPaid: 2000,
      creditPaid: 0,
      idempotencyKey: 'carton-purchase',
    })
    expect(purchase.lines[0]).toMatchObject({
      quantity: 24,
      enteredQuantity: 2,
      enteredUnit: 'carton',
      conversionFactorSnapshot: 12,
      lineTotal: 2000,
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: cartonProduct.id, quantity: 1, unit: 'carton', unitPrice: 1500 }],
      cashPaid: 1500,
      creditPaid: 0,
      idempotencyKey: 'carton-sale',
    })
    expect(sale.lines[0]).toMatchObject({
      quantity: 12,
      enteredQuantity: 1,
      enteredUnit: 'carton',
      conversionFactorSnapshot: 12,
      lineTotal: 1500,
      cost: 1000,
    })
    expect((await db.products.get(cartonProduct.id))?.quantity).toBe(12)
  })

  it('يمنع تنفيذ البيع مرتين بنفس مفتاح الحفظ', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 500, idempotencyKey: 'opening-2' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'purchase-2',
    })
    const input = {
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'sale-double-click',
    }
    await createSale(input)
    await createSale(input)
    const finalProduct = await db.products.get(product.id)
    const snapshot = await getStoreProfitSnapshot(store.id)
    expect(finalProduct?.quantity).toBe(4)
    expect(snapshot.sales).toBe(150)
  })

  it('يوزع خصم الفاتورة على الأسطر ويتعقب بقايا الديون', async () => {
    const { store, product, customer } = await seedStore()
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100, lineTotal: 1000 }],
      cashPaid: 0,
      creditPaid: 1000,
      supplierId: 'supplier-1',
      idempotencyKey: 'purchase-credit',
    })
    await db.products.add({
      ...product,
      id: 'product-2',
      name: 'علبة',
      retailPrice: 200,
      wholesalePrice: 180,
    })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: 'product-2', quantity: 10, unitCost: 100, lineTotal: 1000 }],
      cashPaid: 0,
      creditPaid: 1000,
      supplierId: 'supplier-1',
      idempotencyKey: 'purchase-product-2',
    })
    const sale = await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [
        { productId: product.id, quantity: 1, unitPrice: 100 },
        { productId: 'product-2', quantity: 1, unitPrice: 200 },
      ],
      discount: 25,
      cashPaid: 275,
      creditPaid: 0,
      idempotencyKey: 'sale-discount',
    })
    expect(sale.lines.map((line) => line.lineTotal)).toEqual([92, 183])
    await createPayment({
      storeId: store.id,
      partyType: 'supplier',
      partyId: 'supplier-1',
      amount: 400,
      idempotencyKey: 'supplier-payment-1',
      allowNegativeCash: true,
    })
    const supplier = await db.suppliers.get('supplier-1')
    expect(supplier?.balance).toBe(1600)
  })

  it('يحسب خسارة التلف ويحظر إلغاء فاتورة لها مرتجع', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'opening-damage' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'purchase-damage',
      dateKey: '2026-12-06',
    })
    await recordDamage({
      storeId: store.id,
      productId: product.id,
      quantity: 2,
      idempotencyKey: 'damage-1',
      dateKey: '2026-12-06',
    })
    const damagedProduct = await db.products.get(product.id)
    expect(damagedProduct?.quantity).toBe(3)
    const snapshot = await getStoreProfitSnapshot(store.id, '2026-12-06')
    expect(snapshot.damage).toBe(200)

    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'sale-before-return',
      dateKey: '2026-12-06',
    })
    await createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash',
      idempotencyKey: 'sale-return-before-cancel',
      dateKey: '2026-12-06',
    })
    await expect(cancelSale(store.id, sale.id, 'cancel-with-return')).rejects.toThrow('لا يمكن إلغاء فاتورة لها مرتجعات')
  })

  it('يرفض إلغاء بيع إذا أصبح الصنف تابعاً لمحل آخر دون تغيير الفاتورة', async () => {
    const { store, product } = await seedStore()
    await openCash({
      storeId: store.id,
      openingBalance: 500,
      dateKey: '2026-12-06',
      idempotencyKey: 'cancel-sale-cross-store-opening',
    })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'cancel-sale-cross-store-purchase',
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'cancel-sale-cross-store-sale',
    })
    const storedProduct = await db.products.get(product.id)
    await db.products.put({ ...storedProduct!, storeId: 'another-store' })

    await expect(cancelSale(store.id, sale.id, 'cancel-sale-cross-store'))
      .rejects.toThrow('الصنف لا ينتمي لهذا المحل')

    expect((await db.products.get(product.id))?.quantity).toBe(1)
    expect((await db.sales.get(sale.id))?.status).toBe('confirmed')
  })

  it('يرفض رد المرتجع كرصيد عندما لا يغطي دين العميل كامل القيمة', async () => {
    const { store, product, customer } = await seedStore()
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 0,
      creditPaid: 500,
      supplierId: 'supplier-1',
      idempotencyKey: 'return-credit-stock',
    })
    const sale = await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 100,
      creditPaid: 50,
      idempotencyKey: 'return-credit-mixed-sale',
    })

    await expect(createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'credit',
      idempotencyKey: 'return-credit-too-large',
    })).rejects.toThrow('لا يمكن رد كامل المبلغ كرصيد')

    expect((await db.products.get(product.id))?.quantity).toBe(4)
    expect((await db.customers.get(customer.id))?.balance).toBe(50)
    expect(await db.saleReturns.count()).toBe(0)
  })

  it('يرفض رد مبلغ كرصيد لعملية بيع نقدية غير مرتبطة بعميل', async () => {
    const { store, product } = await seedStore()
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 0,
      creditPaid: 200,
      supplierId: 'supplier-1',
      idempotencyKey: 'return-credit-no-customer-stock',
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'return-credit-no-customer-sale',
    })

    await expect(createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'credit',
      idempotencyKey: 'return-credit-no-customer',
    })).rejects.toThrow('لا يمكن رد المبلغ كرصيد دون ربط الفاتورة بعميل')

    expect((await db.products.get(product.id))?.quantity).toBe(1)
    expect(await db.saleReturns.count()).toBe(0)
  })

  it('يرفض مرتجع البيع إذا كان رصيد العميل أقل من الدين دون تغيير المخزون', async () => {
    const { store, product, customer } = await seedStore()
    await createPurchase({
      storeId: store.id,
      supplierId: 'supplier-1',
      lines: [{ productId: product.id, quantity: 3, unitCost: 100, lineTotal: 300 }],
      cashPaid: 0,
      creditPaid: 300,
      idempotencyKey: 'sale-return-customer-mismatch-stock',
    })
    const sale = await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 0,
      creditPaid: 150,
      idempotencyKey: 'sale-return-customer-mismatch-sale',
    })
    await db.customers.put({ ...customer, balance: 0 })

    await expect(createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash',
      idempotencyKey: 'sale-return-customer-mismatch',
    })).rejects.toThrow('رصيد العميل لا يطابق الدين المسجل')

    expect((await db.products.get(product.id))?.quantity).toBe(2)
    expect((await db.debts.where('partyId').equals(customer.id).first())?.remainingAmount).toBe(150)
    expect(await db.saleReturns.count()).toBe(0)
  })

  it('يرفض مرتجع الشراء إذا كان رصيد المورد أقل من الدين دون تغيير المخزون', async () => {
    const { store, product, supplier } = await seedStore()
    const purchase = await createPurchase({
      storeId: store.id,
      supplierId: supplier.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 0,
      creditPaid: 200,
      idempotencyKey: 'purchase-return-supplier-mismatch-purchase',
    })
    await db.suppliers.put({ ...supplier, balance: 0 })

    await expect(createPurchaseReturn({
      storeId: store.id,
      purchaseId: purchase!.id,
      lines: [{ productId: product.id, quantity: 1 }],
      idempotencyKey: 'purchase-return-supplier-mismatch',
    })).rejects.toThrow('رصيد المورد لا يطابق الدين المسجل')

    expect((await db.products.get(product.id))?.quantity).toBe(2)
    expect((await db.debts.where('partyId').equals(supplier.id).first())?.remainingAmount).toBe(200)
    expect(await db.purchaseReturns.count()).toBe(0)
  })

  it('يرفض مرتجع البيع إذا أصبح الصنف تابعاً لمحل آخر', async () => {
    const { store, product } = await seedStore()
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 0,
      creditPaid: 200,
      supplierId: 'supplier-1',
      idempotencyKey: 'return-cross-store-stock',
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'return-cross-store-sale',
    })
    const storedProduct = await db.products.get(product.id)
    await db.products.put({ ...storedProduct!, storeId: 'another-store' })

    await expect(createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash',
      idempotencyKey: 'return-cross-store',
    })).rejects.toThrow('الصنف لا ينتمي لهذا المحل')

    expect((await db.products.get(product.id))?.quantity).toBe(1)
    expect(await db.saleReturns.count()).toBe(0)
  })

  it('يرفض تسديد دين العميل إذا كان رصيد الحساب أقل من الدين المسجل', async () => {
    const { store, product, customer } = await seedStore()
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 0,
      creditPaid: 200,
      supplierId: 'supplier-1',
      idempotencyKey: 'payment-balance-mismatch-purchase',
    })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 0,
      creditPaid: 150,
      idempotencyKey: 'payment-balance-mismatch-sale',
    })
    await db.customers.put({ ...customer, balance: 50 })

    await expect(createPayment({
      storeId: store.id,
      partyType: 'customer',
      partyId: customer.id,
      amount: 100,
      idempotencyKey: 'payment-balance-mismatch',
    })).rejects.toThrow('رصيد الحساب لا يطابق إجمالي الدين المستحق')

    expect((await db.customers.get(customer.id))?.balance).toBe(50)
    expect((await db.debts.where('partyId').equals(customer.id).first())?.remainingAmount).toBe(150)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance ?? 0).toBe(0)
    expect((await db.cashMovements.toArray()).filter((item) => item.type === 'customer_payment')).toHaveLength(0)
  })

  it('يرفض تسديد دين المورد إذا كان رصيد الحساب أقل من الدين المسجل', async () => {
    const { store, product, supplier } = await seedStore()
    await openCash({
      storeId: store.id,
      openingBalance: 50,
      idempotencyKey: 'supplier-balance-mismatch-opening',
    })
    await createPurchase({
      storeId: store.id,
      supplierId: supplier.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 50,
      creditPaid: 150,
      idempotencyKey: 'supplier-balance-mismatch-purchase',
    })
    await db.suppliers.put({ ...supplier, balance: 50 })

    await expect(createPayment({
      storeId: store.id,
      partyType: 'supplier',
      partyId: supplier.id,
      amount: 100,
      idempotencyKey: 'supplier-balance-mismatch-payment',
      allowNegativeCash: true,
    })).rejects.toThrow('رصيد الحساب لا يطابق إجمالي الدين المستحق')

    expect((await db.suppliers.get(supplier.id))?.balance).toBe(50)
    expect((await db.debts.where('partyId').equals(supplier.id).first())?.remainingAmount).toBe(150)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance ?? 0).toBe(0)
    expect((await db.cashMovements.toArray()).filter((item) => item.type === 'supplier_payment')).toHaveLength(0)
  })

  it('يرفض تحصيل مبلغ أكبر من الدين دون تغيير الأرصدة', async () => {
    const { store, customer } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 100, idempotencyKey: 'payment-opening' })
    await createPurchase({
      storeId: store.id,
      supplierId: 'supplier-1',
      lines: [{ productId: 'product-1', quantity: 1, unitCost: 100, lineTotal: 100 }],
      cashPaid: 100,
      creditPaid: 0,
      idempotencyKey: 'payment-stock-purchase',
    })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: 'product-1', quantity: 1, unitPrice: 150 }],
      cashPaid: 0,
      creditPaid: 150,
      idempotencyKey: 'payment-credit-sale',
    })

    await expect(createPayment({
      storeId: store.id,
      partyType: 'customer',
      partyId: customer.id,
      amount: 200,
      idempotencyKey: 'payment-overpay',
    })).rejects.toThrow('مبلغ التسديد أكبر من إجمالي الدين المستحق')

    const unchangedCustomer = await db.customers.get(customer.id)
    const unchangedDebt = await db.debts.where('partyId').equals(customer.id).first()
    const unchangedCash = await db.cashAccounts.where('storeId').equals(store.id).first()
    expect(unchangedCustomer?.balance).toBe(150)
    expect(unchangedDebt?.remainingAmount).toBe(150)
    expect(unchangedCash?.balance).toBe(0)
    expect((await db.cashMovements.toArray()).filter((movement) => movement.type === 'customer_payment')).toHaveLength(0)
  })

  it('يرفض تسديد حساب تابع لمحل آخر', async () => {
    const { store } = await seedStore()
    const foreignStore: Store = {
      id: 'store-foreign',
      storeId: 'store-foreign',
      createdAt: now,
      updatedAt: now,
      name: 'محل آخر',
      activity: 'grocery',
      role: 'owner',
      preventNegativeStock: true,
    }
    await db.stores.put(foreignStore)
    const foreignCustomer: Customer = {
      id: 'customer-foreign',
      storeId: foreignStore.id,
      createdAt: now,
      updatedAt: now,
      name: 'عميل آخر',
      creditLimit: 500,
      balance: 100,
    }
    await db.customers.put(foreignCustomer)

    await expect(createPayment({
      storeId: store.id,
      partyType: 'customer',
      partyId: foreignCustomer.id,
      amount: 50,
      idempotencyKey: 'payment-cross-store',
    })).rejects.toThrow('الحساب لا ينتمي لهذا المحل')
  })


  it('يرفض أسعار البيع ومبالغ الدفع غير الصحيحة قبل تسجيل العملية', async () => {
    const { store } = await seedStore()
    const invalidPrice = createSale({
      storeId: store.id,
      lines: [{ productId: 'product-1', quantity: 1, unitPrice: 10.5 }],
      cashPaid: 0,
      creditPaid: 0,
      idempotencyKey: 'sale-fractional-price',
    })
    await expect(invalidPrice).rejects.toThrow('سعر البيع يجب أن يكون عدداً صحيحاً غير سالب')

    const invalidPayment = createSale({
      storeId: store.id,
      lines: [{ productId: 'product-1', quantity: 1, unitPrice: 0 }],
      cashPaid: 0.5,
      creditPaid: 0,
      idempotencyKey: 'sale-fractional-payment',
    })
    await expect(invalidPayment).rejects.toThrow('قيمة الدفع يجب أن تكون أعداداً صحيحة غير سالبة')
    expect(await db.sales.count()).toBe(0)
  })


  it('يخصم مخزون الصنف مرة واحدة عند تكراره في عدة أسطر بيع', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'duplicate-lines-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100, lineTotal: 1000 }],
      cashPaid: 1000,
      creditPaid: 0,
      idempotencyKey: 'duplicate-lines-purchase',
    })

    const sale = await createSale({
      storeId: store.id,
      lines: [
        { productId: product.id, quantity: 2, unitPrice: 150 },
        { productId: product.id, quantity: 3, unitPrice: 100 },
      ],
      discount: 50,
      cashPaid: 550,
      creditPaid: 0,
      idempotencyKey: 'duplicate-lines-sale',
    })

    const finalProduct = await db.products.get(product.id)
    expect(finalProduct?.quantity).toBe(5)
    expect(finalProduct?.stockValue).toBe(500)
    expect(sale.lines.map((line) => line.quantity)).toEqual([2, 3])
    expect(sale.lines.map((line) => line.lineTotal)).toEqual([275, 275])
    expect(sale.lines.reduce((sum, line) => sum + line.cost, 0)).toBe(500)
  })


  it('يرفض كميات ومبالغ شراء غير صحيحة قبل تعديل المخزون', async () => {
    const { store, product } = await seedStore()
    await expect(createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1.5, unitCost: 100, lineTotal: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'purchase-fractional-quantity',
    })).rejects.toThrow('كمية الشراء يجب أن تكون عدداً صحيحاً موجباً')

    await expect(createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitCost: 100, lineTotal: 100 }],
      cashPaid: 100.5,
      creditPaid: 0,
      idempotencyKey: 'purchase-fractional-cash',
    })).rejects.toThrow('قيمة الدفع يجب أن تكون أعداداً صحيحة غير سالبة')

    expect((await db.products.get(product.id))?.quantity).toBe(0)
    expect(await db.purchases.count()).toBe(0)
  })


  it('يوزع مرتجعات البيع والشراء على كل أسطر الصنف المكرر دون فقد قيمة التقريب', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 2000, idempotencyKey: 'returns-opening' })

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [
        { productId: product.id, quantity: 1, unitCost: 100, lineTotal: 100 },
        { productId: product.id, quantity: 2, unitCost: 200, lineTotal: 400 },
      ],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'returns-purchase',
    })

    const purchaseReturnOne = await createPurchaseReturn({
      storeId: store.id,
      purchaseId: purchase.id,
      lines: [{ productId: product.id, purchaseLineId: purchase.lines[0].lineId, quantity: 1 }],
      idempotencyKey: 'purchase-return-one',
    })
    const purchaseReturnTwo = await createPurchaseReturn({
      storeId: store.id,
      purchaseId: purchase.id,
      lines: [{ productId: product.id, purchaseLineId: purchase.lines[1].lineId, quantity: 2 }],
      idempotencyKey: 'purchase-return-two',
    })
    expect(purchaseReturnOne.lines[0].purchaseLineId).toBe(purchase.lines[0].lineId)
    expect(purchaseReturnTwo.lines[0].purchaseLineId).toBe(purchase.lines[1].lineId)
    expect(purchaseReturnOne.totalAmount + purchaseReturnTwo.totalAmount).toBe(500)
    expect((await db.products.get(product.id))?.quantity).toBe(0)

    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 3, unitCost: 100, lineTotal: 300 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'returns-restock',
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [
        { productId: product.id, quantity: 1, unitPrice: 100 },
        { productId: product.id, quantity: 2, unitPrice: 200 },
      ],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'returns-sale',
    })
    const saleReturnOne = await createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, saleLineId: sale.lines[0].lineId, quantity: 1 }],
      refundMode: 'cash',
      idempotencyKey: 'sale-return-one',
    })
    const saleReturnTwo = await createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, saleLineId: sale.lines[1].lineId, quantity: 2 }],
      refundMode: 'cash',
      idempotencyKey: 'sale-return-two',
    })
    expect(saleReturnOne.lines[0].saleLineId).toBe(sale.lines[0].lineId)
    expect(saleReturnTwo.lines[0].saleLineId).toBe(sale.lines[1].lineId)
    expect(saleReturnOne.totalAmount + saleReturnTwo.totalAmount).toBe(500)
    expect(saleReturnOne.lines[0].cost + saleReturnTwo.lines[0].cost).toBe(300)
    expect((await db.products.get(product.id))?.quantity).toBe(3)
  })


  it('يرفض تخمين سطر المرتجع عندما يتكرر المنتج في الفاتورة', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 2000, idempotencyKey: 'ambiguous-return-opening' })

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [
        { productId: product.id, quantity: 1, unitCost: 100, lineTotal: 100 },
        { productId: product.id, quantity: 2, unitCost: 200, lineTotal: 400 },
      ],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'ambiguous-return-purchase',
    })

    await expect(createPurchaseReturn({
      storeId: store.id,
      purchaseId: purchase.id,
      lines: [{ productId: product.id, quantity: 1 }],
      idempotencyKey: 'ambiguous-purchase-return',
    })).rejects.toThrow('الصنف مكرر في فاتورة الشراء')
    expect(await db.purchaseReturns.count()).toBe(0)
    expect((await db.products.get(product.id))?.quantity).toBe(3)

    const sale = await createSale({
      storeId: store.id,
      lines: [
        { productId: product.id, quantity: 1, unitPrice: 100 },
        { productId: product.id, quantity: 2, unitPrice: 200 },
      ],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'ambiguous-return-sale',
    })

    await expect(createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash',
      idempotencyKey: 'ambiguous-sale-return',
    })).rejects.toThrow('الصنف مكرر في الفاتورة')
    expect(await db.saleReturns.count()).toBe(0)
    expect((await db.products.get(product.id))?.quantity).toBe(0)
  })

  it('يرفض مرتجع الشراء عند وجود قيمة مخزون غير صالحة دون تسجيل المرتجع', async () => {
    const { store, product } = await seedStore()
    await openCash({
      storeId: store.id,
      openingBalance: 500,
      idempotencyKey: 'purchase-return-invalid-value-opening',
    })
    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 3, unitCost: 100, lineTotal: 300 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'purchase-return-invalid-value-purchase',
    })
    await db.products.put({ ...((await db.products.get(product.id))!), stockValue: -1 })

    await expect(createPurchaseReturn({
      storeId: store.id,
      purchaseId: purchase.id,
      lines: [{ productId: product.id, quantity: 1 }],
      idempotencyKey: 'purchase-return-invalid-value',
    })).rejects.toThrow('قيمة أو كمية المخزون غير صالحة')

    expect((await db.products.get(product.id))?.quantity).toBe(3)
    expect((await db.products.get(product.id))?.stockValue).toBe(-1)
    expect(await db.purchaseReturns.count()).toBe(0)
  })

  it('يسوي الجرد زيادةً ونقصاً مع حفظ قيمة المخزون ومنع التكرار', async () => {
    const { store, product } = await seedStore()
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 0,
      creditPaid: 500,
      supplierId: 'supplier-1',
      idempotencyKey: 'count-opening-purchase',
    })

    const increased = await recordStockCount({
      storeId: store.id,
      productId: product.id,
      actualQuantity: 8,
      note: 'زيادة بعد العد',
      idempotencyKey: 'count-increase',
    })
    expect(increased).toMatchObject({ systemQuantity: 5, actualQuantity: 8, difference: 3 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 8, stockValue: 800 })

    const retried = await recordStockCount({
      storeId: store.id,
      productId: product.id,
      actualQuantity: 8,
      note: 'زيادة بعد العد',
      idempotencyKey: 'count-increase',
    })
    expect(retried.id).toBe(increased.id)
    expect(await db.stockCounts.count()).toBe(1)

    const decreased = await recordStockCount({
      storeId: store.id,
      productId: product.id,
      actualQuantity: 6,
      note: 'نقص بعد العد',
      idempotencyKey: 'count-decrease',
    })
    expect(decreased).toMatchObject({ systemQuantity: 8, actualQuantity: 6, difference: -2 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 6, stockValue: 600 })
    expect(await db.stockMovements.where('type').equals('count').count()).toBe(2)
  })

  it('يعالج الجرد من رصيد مخزون سالب ويقيّم الكمية الموجودة فعلياً فقط', async () => {
    const { store, product } = await seedStore()
    await db.products.put({
      ...product,
      quantity: -2,
      stockValue: 0,
      lastKnownCost: 100,
    })

    const count = await recordStockCount({
      storeId: store.id,
      productId: product.id,
      actualQuantity: 3,
      idempotencyKey: 'count-from-negative-stock',
    })

    expect(count).toMatchObject({ systemQuantity: -2, actualQuantity: 3, difference: 5 })
    expect(await db.products.get(product.id)).toMatchObject({
      quantity: 3,
      stockValue: 300,
    })
  })

  it('يسجل تلف الوزن من المخزون المعروف دون حساب تكلفة صفر جرام', async () => {
    const { store } = await seedStore()
    const weightProduct: Product = {
      id: 'weight-damage-product',
      storeId: store.id,
      createdAt: now,
      updatedAt: now,
      name: 'بن',
      quantity: 0,
      unit: 'gram',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 0,
      retailPrice: 1500,
      wholesalePrice: 1300,
      reorderLevel: 100,
      archived: false,
    }
    await db.products.put(weightProduct)
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: weightProduct.id, quantity: 2, unit: 'kilogram', unitCost: 1200, lineTotal: 2400 }],
      cashPaid: 0,
      creditPaid: 2400,
      supplierId: 'supplier-1',
      idempotencyKey: 'weight-damage-purchase',
    })

    const damage = await recordDamage({
      storeId: store.id,
      productId: weightProduct.id,
      quantity: 500,
      idempotencyKey: 'weight-damage-known-stock',
    })

    expect(damage.cost).toBe(600)
    expect(await db.products.get(weightProduct.id)).toMatchObject({
      quantity: 1500,
      stockValue: 1800,
    })
  })

  it('يرفض تسجيل تلف يتجاوز المخزون عندما يكون منع المخزون السالب مفعلاً', async () => {
    const { store, product } = await seedStore()
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 0,
      creditPaid: 500,
      supplierId: 'supplier-1',
      idempotencyKey: 'damage-stock-purchase',
    })

    await expect(recordDamage({
      storeId: store.id,
      productId: product.id,
      quantity: 6,
      idempotencyKey: 'damage-over-stock',
    })).rejects.toThrow('كمية التلف تتجاوز المخزون المتاح')

    expect((await db.products.get(product.id))?.quantity).toBe(5)
    expect(await db.damages.count()).toBe(0)
    expect(await db.stockMovements.where('type').equals('damage').count()).toBe(0)
  })

  it('يسجل تكلفة التلف على المخزون المتاح ثم تكلفة آخر شراء للكمية الزائدة عند السماح بالسالب', async () => {
    const { store, product } = await seedStore()
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 0,
      creditPaid: 500,
      supplierId: 'supplier-1',
      idempotencyKey: 'damage-negative-stock-purchase',
    })
    await db.stores.put({ ...store, preventNegativeStock: false })

    const damage = await recordDamage({
      storeId: store.id,
      productId: product.id,
      quantity: 7,
      idempotencyKey: 'damage-negative-stock',
    })

    expect(damage.cost).toBe(700)
    expect((await db.products.get(product.id))?.quantity).toBe(-2)
    expect((await db.products.get(product.id))?.stockValue).toBe(0)
  })


  it('يرفض ربط فاتورة شراء بمورد تابع لمحل آخر قبل تعديل المخزون', async () => {
    const { store, product, supplier } = await seedStore()
    await db.suppliers.put({ ...supplier, id: 'foreign-supplier', storeId: 'another-store' })

    await expect(createPurchase({
      storeId: store.id,
      supplierId: 'foreign-supplier',
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'purchase-cross-store-supplier',
    })).rejects.toThrow('المورد لا ينتمي لهذا المحل')

    expect((await db.products.get(product.id))?.quantity).toBe(0)
    expect(await db.purchases.count()).toBe(0)
  })


  it('يلغي الشراء باستخدام قيمة المخزون الدفترية الحالية لا تكلفة الفاتورة التاريخية', async () => {
    const { store, product } = await seedStore()
    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 0,
      creditPaid: 500,
      supplierId: 'supplier-1',
      idempotencyKey: 'cancel-purchase-valuation',
    })
    await db.products.put({ ...((await db.products.get(product.id))!), quantity: 5, stockValue: 300 })

    await cancelPurchase(store.id, purchase.id, 'cancel-purchase-unsafe')

    expect(await db.products.get(product.id)).toMatchObject({ quantity: 0, stockValue: 0 })
    expect((await db.purchases.get(purchase.id))?.status).toBe('cancelled')
    const movement = await db.stockMovements.where('referenceId').equals(purchase.id).filter((item) => item.type === 'purchase_cancel').first()
    expect(movement).toMatchObject({ quantityChange: -5, costImpact: -300 })
  })


  it('يرفض إلغاء شراء إذا كان رصيد المورد أقل من الدين دون تغيير المخزون', async () => {
    const { store, product, supplier } = await seedStore()
    const purchase = await createPurchase({
      storeId: store.id,
      supplierId: supplier.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100, lineTotal: 500 }],
      cashPaid: 0,
      creditPaid: 500,
      idempotencyKey: 'purchase-supplier-balance-mismatch-fixture',
    })
    await db.suppliers.put({ ...supplier, balance: 100 })

    await expect(cancelPurchase(store.id, purchase.id, 'cancel-purchase-supplier-balance-mismatch-cancel'))
      .rejects.toThrow('رصيد المورد أو دين الفاتورة لا يطابق')

    expect((await db.products.get(product.id))?.quantity).toBe(5)
    expect((await db.products.get(product.id))?.stockValue).toBe(500)
    expect((await db.purchases.get(purchase.id))?.status).toBe('confirmed')
    expect((await db.suppliers.get(supplier.id))?.balance).toBe(100)
    expect((await db.debts.where('partyId').equals(supplier.id).first())?.remainingAmount).toBe(500)
  })

  it('يمنع إعادة تعيين رصيد الصندوق الافتتاحي بمفتاح جديد', async () => {
    const { store } = await seedStore()
    await openCash({
      storeId: store.id,
      openingBalance: 750,
      idempotencyKey: 'cash-opening-once',
    })

    await expect(openCash({
      storeId: store.id,
      openingBalance: 5000,
      idempotencyKey: 'cash-opening-again',
    })).rejects.toThrow('تم تسجيل حركة في الصندوق مسبقاً')

    await expect(openCash({
      storeId: store.id,
      openingBalance: -1,
      idempotencyKey: 'cash-opening-negative',
    })).rejects.toThrow('الرصيد الافتتاحي يجب أن يكون عدداً صحيحاً غير سالب')

    const cash = await db.cashAccounts.where('storeId').equals(store.id).first()
    expect(cash?.balance).toBe(750)
    expect(await db.cashMovements.where('storeId').equals(store.id).count()).toBe(1)
  })

  it('يرفض تجاوز الحد الحسابي لرصيد الصندوق والعميل في البيع دون حفظ العملية', async () => {
    const { store, product, customer } = await seedStore()
    await openCash({
      storeId: store.id,
      openingBalance: Number.MAX_SAFE_INTEGER,
      idempotencyKey: 'overflow-sale-cash-opening',
    })
    await db.products.put({ ...product, quantity: 1, stockValue: 100 })

    await expect(createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 1 }],
      cashPaid: 1,
      creditPaid: 0,
      idempotencyKey: 'overflow-sale-cash',
    })).rejects.toThrow('رصيد الصندوق يتجاوز الحد الحسابي الآمن')

    const cash = await db.cashAccounts.where('storeId').equals(store.id).first()
    expect(cash?.balance).toBe(Number.MAX_SAFE_INTEGER)
    expect((await db.products.get(product.id))?.quantity).toBe(1)
    expect(await db.sales.count()).toBe(0)

    await db.cashAccounts.put({ ...cash!, balance: 0 })
    await db.customers.put({ ...customer, balance: Number.MAX_SAFE_INTEGER, creditLimit: 0 })

    await expect(createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 1 }],
      cashPaid: 0,
      creditPaid: 1,
      idempotencyKey: 'overflow-sale-customer',
    })).rejects.toThrow('رصيد العميل يتجاوز الحد الحسابي الآمن')

    expect((await db.customers.get(customer.id))?.balance).toBe(Number.MAX_SAFE_INTEGER)
    expect((await db.products.get(product.id))?.quantity).toBe(1)
    expect(await db.sales.count()).toBe(0)
    expect(await db.debts.count()).toBe(0)
  })

  it('يرفض تجاوز الحد الحسابي لرصيد المورد عند تسجيل شراء آجل', async () => {
    const { store, product, supplier } = await seedStore()
    await db.suppliers.put({ ...supplier, balance: Number.MAX_SAFE_INTEGER })

    await expect(createPurchase({
      storeId: store.id,
      supplierId: supplier.id,
      lines: [{ productId: product.id, quantity: 1, unitCost: 1, lineTotal: 1 }],
      cashPaid: 0,
      creditPaid: 1,
      idempotencyKey: 'overflow-purchase-supplier',
    })).rejects.toThrow('رصيد المورد يتجاوز الحد الحسابي الآمن')

    expect((await db.suppliers.get(supplier.id))?.balance).toBe(Number.MAX_SAFE_INTEGER)
    expect((await db.products.get(product.id))?.quantity).toBe(0)
    expect((await db.products.get(product.id))?.stockValue).toBe(0)
    expect(await db.purchases.count()).toBe(0)
    expect(await db.debts.count()).toBe(0)
  })

  it('يرفض تسجيل المصروف إذا كان رصيد الصندوق تالفاً', async () => {
    const { store } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 100, idempotencyKey: 'invalid-expense-cash-opening' })
    const cash = await db.cashAccounts.where('storeId').equals(store.id).first()
    await db.cashAccounts.put({ ...cash!, balance: Number.NaN })

    await expect(createExpense({
      storeId: store.id,
      amount: 10,
      category: 'اختبار',
      idempotencyKey: 'invalid-expense-cash',
      allowNegativeCash: true,
    })).rejects.toThrow('رصيد الصندوق غير صالح')

    expect(Number.isNaN((await db.cashAccounts.get(cash!.id))?.balance)).toBe(true)
    expect(await db.expenses.count()).toBe(0)
    expect((await db.cashMovements.toArray()).filter((movement) => movement.type === 'expense')).toHaveLength(0)
  })

  it('does not allocate a dated payment to a debt created in the future', async () => {
    const {store,product,customer} = await seedStore()
    await db.products.update(product.id,{quantity:10,stockValue:1000,lastKnownCost:100})
    for (const dateKey of ['2026-12-08','2026-12-10']) await createSale({storeId:store.id,customerId:customer.id,dateKey,lines:[{productId:product.id,quantity:1,unitPrice:100}],cashPaid:0,creditPaid:100,idempotencyKey:'stage4-chronology-sale-'+dateKey})
    const input={storeId:store.id,partyType:'customer' as const,partyId:customer.id,dateKey:'2026-12-09',idempotencyKey:'stage4-chronology-pay'}
    await expect(createPayment({...input,amount:150})).rejects.toThrow('حتى تاريخ التسديد')
    expect(await db.payments.count()).toBe(0)
    await createPayment({...input,amount:100})
    const debts=await db.debts.where('storeId').equals(store.id).sortBy('dateKey')
    expect(debts.map(d=>d.remainingAmount)).toEqual([0,100])
    expect((await db.customers.get(customer.id))?.balance).toBe(100)
  })

  it('يحفظ إيصال التسديد وتوزيعه على أقدم الديون دون تكرار', async () => {
    const { store, product, customer } = await seedStore()
    await db.products.put({ ...product, quantity: 10, stockValue: 1000 })

    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 100 }],
      cashPaid: 0,
      creditPaid: 100,
      idempotencyKey: 'payment-allocation-sale-1',
      dateKey: '2026-12-01',
    })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 100 }],
      cashPaid: 0,
      creditPaid: 200,
      idempotencyKey: 'payment-allocation-sale-2',
      dateKey: '2026-12-02',
    })

    const input = {
      storeId: store.id,
      partyType: 'customer' as const,
      partyId: customer.id,
      amount: 250,
      channel: '  جيب  ',
      note: '  دفعة اختبار  ',
      idempotencyKey: 'payment-allocation-1',
      dateKey: '2026-12-03',
    }
    const payment = await createPayment(input)
    const allocations = (await db.paymentAllocations.where('paymentId').equals(payment.id).toArray()).sort((a, b) => a.allocationOrder - b.allocationOrder)
    expect(allocations.map((item) => item.amount)).toEqual([100, 150])
    expect(allocations.reduce((sum, item) => sum + item.amount, 0)).toBe(payment.amount)
    expect(payment).toMatchObject({ amount: 250, partyType: 'customer', partyId: customer.id, channel: 'جيب' })
    expect((await db.customers.get(customer.id))?.balance).toBe(50)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(250)
    expect((await db.cashMovements.where('referenceId').equals(payment.id).first())?.type).toBe('customer_payment')

    // FIN03-008: replay the exact untrimmed input and its normalized equivalent.
    expect(payment.note).toBe('دفعة اختبار')
    const repeated = await createPayment(input)
    expect(repeated.id).toBe(payment.id)
    expect((await createPayment({...input,channel:'جيب',note:'دفعة اختبار'})).id).toBe(payment.id)
    await expect(createPayment({...input,note:'دفعة مختلفة'})).rejects.toThrow('مفتاح التسديد مستخدم لعملية مختلفة')
    await expect(createPayment({...input,channel:'نقد'})).rejects.toThrow('مفتاح التسديد مستخدم لعملية مختلفة')
    expect(await db.payments.where('storeId').equals(store.id).count()).toBe(1)
    expect(await db.paymentAllocations.where('paymentId').equals(payment.id).count()).toBe(2)
    expect(await db.cashMovements.where('referenceId').equals(payment.id).count()).toBe(1)
    expect((await db.customers.get(customer.id))?.balance).toBe(50)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(250)
  })


  it('يحوّل شراء الكراتين إلى وحدات مخزون صحيحة ويحافظ على قيمة التكلفة', async () => {
    const { store, product } = await seedStore()
    await db.products.put({ ...product, unitsPerCarton: 12 })
    await openCash({ storeId: store.id, openingBalance: 5000, idempotencyKey: 'carton-purchase-opening' })

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unit: 'carton', unitCost: 1200 }],
      cashPaid: 2400,
      creditPaid: 0,
      idempotencyKey: 'carton-purchase-stock',
    })

    const savedProduct = await db.products.get(product.id)
    expect(purchase.lines[0]).toMatchObject({
      enteredQuantity: 2,
      enteredUnit: 'carton',
      quantity: 24,
      conversionFactorSnapshot: 12,
      lineTotal: 2400,
    })
    expect(savedProduct).toMatchObject({ quantity: 24, stockValue: 2400, lastKnownCost: 100 })
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(2600)
    expect((await db.stockMovements.where('referenceId').equals(purchase.id).first())?.quantityChange).toBe(24)
  })

  it('يسجل شراء الوزن بالكيلو في مخزون الجرام دون خلط تكلفة الوحدة', async () => {
    const { store, product } = await seedStore()
    await db.products.put({ ...product, unit: 'gram', quantity: 0, stockValue: 0, lastKnownCost: 0 })
    await openCash({ storeId: store.id, openingBalance: 12000, idempotencyKey: 'weight-purchase-opening' })

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unit: 'kilogram', unitCost: 5000 }],
      cashPaid: 10000,
      creditPaid: 0,
      idempotencyKey: 'weight-purchase-stock',
    })

    const savedProduct = await db.products.get(product.id)
    expect(purchase.lines[0]).toMatchObject({
      enteredQuantity: 2,
      enteredUnit: 'kilogram',
      quantity: 2000,
      lineTotal: 10000,
    })
    expect(savedProduct).toMatchObject({ quantity: 2000, stockValue: 10000, lastKnownCost: 5000 })
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(2000)
  })


  it('يربط البيع الآجل والتحصيل الجزئي والمصروف في رصيد مالي واحد متطابق', async () => {
    const { store, product, customer } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 500, idempotencyKey: 'financial-flow-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100, lineTotal: 200 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'financial-flow-purchase',
    })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 100,
      creditPaid: 200,
      idempotencyKey: 'financial-flow-sale',
    })
    await createPayment({
      storeId: store.id,
      partyType: 'customer',
      partyId: customer.id,
      amount: 75,
      idempotencyKey: 'financial-flow-payment',
    })
    await createExpense({
      storeId: store.id,
      amount: 25,
      category: 'نقل',
      idempotencyKey: 'financial-flow-expense',
    })

    const snapshot = await getStoreProfitSnapshot(store.id)
    expect(snapshot).toMatchObject({
      sales: 300,
      cost: 200,
      expense: 25,
      profit: 75,
      cash: 450,
      customerDebt: 125,
    })
    expect((await db.customers.get(customer.id))?.balance).toBe(125)
    expect((await db.debts.where('partyId').equals(customer.id).first())?.remainingAmount).toBe(125)
    expect((await db.cashMovements.where('storeId').equals(store.id).toArray())
      .filter((movement) => movement.type !== 'opening')
      .reduce((sum, movement) => sum + (movement.direction === 'in' ? movement.amount : -movement.amount), 0)).toBe(-50)
  })

  it('يحافظ على تكلفة المخزون المرجحة عند الشراء بأسعار مختلفة والبيع الجزئي', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 10000, idempotencyKey: 'weighted-stock-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100, lineTotal: 1000 }],
      cashPaid: 1000,
      creditPaid: 0,
      idempotencyKey: 'weighted-stock-purchase-one',
    })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 200, lineTotal: 2000 }],
      cashPaid: 2000,
      creditPaid: 0,
      idempotencyKey: 'weighted-stock-purchase-two',
    })

    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitPrice: 250 }],
      cashPaid: 1250,
      creditPaid: 0,
      idempotencyKey: 'weighted-stock-sale-partial',
    })
    const afterPartialSale = await db.products.get(product.id)
    expect(sale.lines[0].cost).toBe(750)
    expect(afterPartialSale).toMatchObject({ quantity: 15, stockValue: 2250 })

    const finalSale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 15, unitPrice: 250 }],
      cashPaid: 3750,
      creditPaid: 0,
      idempotencyKey: 'weighted-stock-sale-final',
    })
    expect(finalSale.lines[0].cost).toBe(2250)
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 0, stockValue: 0 })
    const movements = await db.stockMovements.where('productId').equals(product.id).toArray()
    expect(movements.reduce((sum, movement) => sum + movement.quantityChange, 0)).toBe(0)
    expect(movements.reduce((sum, movement) => sum + movement.costImpact, 0)).toBe(0)
  })


  it('لا يعتبر تكلفة الصنف معلومة إذا كان المخزون بلا قيمة تكلفة أو تكلفة مرجعية', async () => {
    const { store, product } = await seedStore()
    await db.products.put({ ...product, quantity: 2, stockValue: 0, lastKnownCost: 0 })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 100 }],
      cashPaid: 100,
      creditPaid: 0,
      idempotencyKey: 'unknown-zero-cost-sale',
    })
    expect(sale.lines[0]).toMatchObject({ cost: 0, costKnown: false })
  })


  it('يرفض بيع صنف بكمية أو قيمة مخزون غير متسقة دون تعديل السجلات', async () => {
    const { store, product } = await seedStore()
    await db.products.put({ ...product, quantity: 0, stockValue: 50 })
    await expect(createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 100 }],
      cashPaid: 100,
      creditPaid: 0,
      idempotencyKey: 'sale-inconsistent-stock-value',
    })).rejects.toThrow('بيانات مخزون الصنف غير صالحة للبيع')
    expect(await db.sales.count()).toBe(0)
    expect((await db.products.get(product.id))?.stockValue).toBe(50)
  })

  it('يرفض إدخال شراء فوق رصيد مخزون غير متسق دون تغيير الكمية', async () => {
    const { store, product } = await seedStore()
    await db.products.put({ ...product, quantity: -2, stockValue: 100 })
    await expect(createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitCost: 100, lineTotal: 100 }],
      cashPaid: 100,
      creditPaid: 0,
      idempotencyKey: 'purchase-inconsistent-stock-value',
    })).rejects.toThrow('رصيد مخزون الصنف غير صالح')
    expect(await db.purchases.count()).toBe(0)
    expect((await db.products.get(product.id))?.quantity).toBe(-2)
  })


  it('يحسب تكلفة البيع من التكلفة المرجعية عندما تكون قيمة المخزون صفرية', async () => {
    const { store, product } = await seedStore()
    await db.products.put({ ...product, quantity: 3, stockValue: 0, lastKnownCost: 80 })

    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 120 }],
      cashPaid: 240,
      creditPaid: 0,
      idempotencyKey: 'sale-reference-cost-fallback',
    })

    expect(sale.lines[0]).toMatchObject({ cost: 160, costKnown: true })
    const movement = await db.stockMovements.where('referenceId').equals(sale.id).first()
    expect(movement).toMatchObject({ quantityChange: -2, costImpact: -160 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 1, stockValue: 0 })
  })

  it('يحسب خسارة التلف من التكلفة المرجعية عند غياب قيمة المخزون', async () => {
    const { store, product } = await seedStore()
    await db.products.put({ ...product, quantity: 3, stockValue: 0, lastKnownCost: 80 })

    const damage = await recordDamage({
      storeId: store.id,
      productId: product.id,
      quantity: 2,
      idempotencyKey: 'damage-reference-cost-fallback',
    })

    expect(damage.cost).toBe(160)
    const movement = await db.stockMovements.where('referenceId').equals(damage.id).first()
    expect(movement).toMatchObject({ quantityChange: -2, costImpact: -160 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 1, stockValue: 0 })
  })


  it('يرفض طريقة رد غير معروفة قبل إنشاء مرتجع البيع أو تعديل المخزون', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'return-invalid-mode-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'return-invalid-mode-purchase',
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'return-invalid-mode-sale',
    })

    await expect(createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'unknown' as never,
      idempotencyKey: 'return-invalid-mode',
    })).rejects.toThrow('طريقة رد مبلغ المرتجع غير صالحة')

    expect((await db.products.get(product.id))?.quantity).toBe(1)
    expect(await db.saleReturns.count()).toBe(0)
    expect(await db.stockMovements.where('type').equals('sale_return').count()).toBe(0)
  })

  it('يرفض مرتجع البيع إذا كانت قيمة المخزون الحالية سالبة دون أي تعديل جزئي', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'return-invalid-stock-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'return-invalid-stock-purchase',
    })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'return-invalid-stock-sale',
    })
    await db.products.put({ ...((await db.products.get(product.id))!), stockValue: -1 })

    await expect(createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: product.id, quantity: 1 }],
      refundMode: 'cash',
      idempotencyKey: 'return-invalid-stock',
    })).rejects.toThrow('قيمة أو كمية المخزون غير صالحة لتنفيذ مرتجع البيع')

    expect((await db.products.get(product.id))?.quantity).toBe(1)
    expect((await db.products.get(product.id))?.stockValue).toBe(-1)
    expect(await db.saleReturns.count()).toBe(0)
    expect(await db.stockMovements.where('type').equals('sale_return').count()).toBe(0)
  })


  it('يحافظ على وحدات الوزن عبر الشراء والمرتجع والبيع ومرتجع البيع', async () => {
    const { store } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 5000, idempotencyKey: 'weighted-roundtrip-opening' })
    const weighted: Product = {
      id: 'weighted-roundtrip',
      storeId: store.id,
      createdAt: now,
      updatedAt: now,
      name: 'بن',
      quantity: 0,
      unit: 'gram',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 0,
      retailPrice: 1500,
      wholesalePrice: 1300,
      reorderLevel: 100,
      archived: false,
    }
    await db.products.put(weighted)

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: weighted.id, quantity: 2, unit: 'kilogram', unitCost: 1200 }],
      cashPaid: 2400,
      creditPaid: 0,
      idempotencyKey: 'weighted-roundtrip-purchase',
    })
    expect(await db.products.get(weighted.id)).toMatchObject({ quantity: 2000, stockValue: 2400 })

    const purchaseReturn = await createPurchaseReturn({
      storeId: store.id,
      purchaseId: purchase.id,
      lines: [{ productId: weighted.id, quantity: 500 }],
      idempotencyKey: 'weighted-roundtrip-purchase-return',
    })
    expect(purchaseReturn.totalAmount).toBe(600)
    expect(await db.products.get(weighted.id)).toMatchObject({ quantity: 1500, stockValue: 1800 })

    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: weighted.id, quantity: 500, unit: 'gram', unitPrice: 1 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'weighted-roundtrip-sale',
    })
    expect(await db.products.get(weighted.id)).toMatchObject({ quantity: 1000, stockValue: 1200 })

    const saleReturn = await createSaleReturn({
      storeId: store.id,
      saleId: sale.id,
      lines: [{ productId: weighted.id, quantity: 500 }],
      refundMode: 'cash',
      idempotencyKey: 'weighted-roundtrip-sale-return',
    })
    expect(saleReturn.lines[0]).toMatchObject({ quantity: 500, cost: 600 })
    expect(await db.products.get(weighted.id)).toMatchObject({ quantity: 1500, stockValue: 1800 })

    const movements = await db.stockMovements.where('productId').equals(weighted.id).toArray()
    expect(movements.reduce((sum, movement) => sum + movement.quantityChange, 0)).toBe(1500)
    expect(movements.reduce((sum, movement) => sum + movement.costImpact, 0)).toBe(1800)
  })


  it('يعكس إلغاء شراء جزئي من مخزون متعدد المشتريات بالتكلفة المرجحة الحالية', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 5000, idempotencyKey: 'weighted-cancel-opening' })
    const firstPurchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 100 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'weighted-cancel-first-purchase',
    })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 5, unitCost: 200 }],
      cashPaid: 1000,
      creditPaid: 0,
      idempotencyKey: 'weighted-cancel-second-purchase',
    })
    await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 250 }],
      cashPaid: 500,
      creditPaid: 0,
      idempotencyKey: 'weighted-cancel-sale',
    })

    expect(await db.products.get(product.id)).toMatchObject({ quantity: 8, stockValue: 1200 })
    await cancelPurchase(store.id, firstPurchase.id, 'weighted-cancel-first-invoice')

    expect(await db.products.get(product.id)).toMatchObject({ quantity: 3, stockValue: 450 })
    const movement = await db.stockMovements.where('referenceId').equals(firstPurchase.id).filter((item) => item.type === 'purchase_cancel').first()
    expect(movement).toMatchObject({ quantityChange: -5, costImpact: -750 })
  })


  it('يعيد نتيجة إلغاء البيع عند إعادة نفس الطلب ويرفض مفتاحاً جديداً للإلغاء نفسه', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'cancel-sale-idempotency-opening' })
    await db.products.put({ ...product, quantity: 2, stockValue: 200, lastKnownCost: 100 })
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'cancel-sale-idempotency-sale',
    })

    const cancelled = await cancelSale(store.id, sale.id, 'cancel-sale-idempotency-key', 'خطأ في الفاتورة')
    const retry = await cancelSale(store.id, sale.id, 'cancel-sale-idempotency-key', 'خطأ في الفاتورة')
    expect(retry.status).toBe('cancelled')
    expect(retry.id).toBe(cancelled.id)
    await expect(cancelSale(store.id, sale.id, 'cancel-sale-new-key'))
      .rejects.toThrow('الفاتورة ملغاة مسبقاً')

    expect((await db.products.get(product.id))?.quantity).toBe(2)
    expect(await db.stockMovements.where('type').equals('sale_cancel').count()).toBe(1)
    expect(await db.audits.where('storeId').equals(store.id).filter((item) => item.action === 'sale_cancel').count()).toBe(1)
  })

  it('يعيد نتيجة إلغاء الشراء عند إعادة نفس الطلب ويرفض مفتاحاً جديداً للإلغاء نفسه', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'cancel-purchase-idempotency-opening' })
    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100 }],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'cancel-purchase-idempotency-purchase',
    })

    const cancelled = await cancelPurchase(store.id, purchase.id, 'cancel-purchase-idempotency-key', 'فاتورة مكررة')
    const retry = await cancelPurchase(store.id, purchase.id, 'cancel-purchase-idempotency-key', 'فاتورة مكررة')
    expect(retry.status).toBe('cancelled')
    expect(retry.id).toBe(cancelled.id)
    await expect(cancelPurchase(store.id, purchase.id, 'cancel-purchase-new-key'))
      .rejects.toThrow('فاتورة الشراء ملغاة مسبقاً')

    expect((await db.products.get(product.id))?.quantity).toBe(0)
    expect(await db.stockMovements.where('type').equals('purchase_cancel').count()).toBe(1)
    expect(await db.audits.where('storeId').equals(store.id).filter((item) => item.action === 'purchase_cancel').count()).toBe(1)
  })


  it('يرفض تسديد العميل إذا كان رصيد الحساب أكبر من مجموع الديون المسجلة', async () => {
    const { store, product, customer } = await seedStore()
    await db.products.put({ ...product, quantity: 2, stockValue: 200, lastKnownCost: 100 })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 100 }],
      cashPaid: 0,
      creditPaid: 100,
      idempotencyKey: 'customer-debt-reconciliation-sale',
    })
    await db.customers.put({ ...customer, balance: 150 })

    await expect(createPayment({
      storeId: store.id,
      partyType: 'customer',
      partyId: customer.id,
      amount: 50,
      idempotencyKey: 'customer-debt-reconciliation-payment',
    })).rejects.toThrow('رصيد الحساب لا يطابق إجمالي الدين المستحق')

    expect((await db.customers.get(customer.id))?.balance).toBe(150)
    expect((await db.debts.where('partyId').equals(customer.id).first())?.remainingAmount).toBe(100)
    expect(await db.payments.count()).toBe(0)
    expect(await db.paymentAllocations.count()).toBe(0)
  })

  it('يرفض تسديد المورد إذا كان رصيد الحساب لا يطابق مجموع الديون المسجلة', async () => {
    const { store, product, supplier } = await seedStore()
    await createPurchase({
      storeId: store.id,
      supplierId: supplier.id,
      lines: [{ productId: product.id, quantity: 2, unitCost: 100 }],
      cashPaid: 0,
      creditPaid: 200,
      idempotencyKey: 'supplier-debt-reconciliation-purchase',
    })
    await db.suppliers.put({ ...supplier, balance: 250 })

    await expect(createPayment({
      storeId: store.id,
      partyType: 'supplier',
      partyId: supplier.id,
      amount: 100,
      idempotencyKey: 'supplier-debt-reconciliation-payment',
      allowNegativeCash: true,
    })).rejects.toThrow('رصيد الحساب لا يطابق إجمالي الدين المستحق')

    expect((await db.suppliers.get(supplier.id))?.balance).toBe(250)
    expect((await db.debts.where('partyId').equals(supplier.id).first())?.remainingAmount).toBe(200)
    expect(await db.payments.count()).toBe(0)
    expect(await db.paymentAllocations.count()).toBe(0)
  })

  it('يحسب شراء الجرام من تكلفة الكيلو بدقة دون تقريب تكلفة الجرام', async () => {
    const { store, product } = await seedStore()
    await db.products.put({ ...product, unit: 'gram', quantity: 0, stockValue: 0, lastKnownCost: 1200 })
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'gram-purchase-exact-opening' })

    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 250, unit: 'gram', unitCost: 1200, lineTotal: 300 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'gram-purchase-exact-cost',
    })

    expect(purchase.total).toBe(300)
    expect(purchase.lines[0]).toMatchObject({ quantity: 250, enteredQuantity: 250, enteredUnit: 'gram', unitCost: 1200, lineTotal: 300 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 250, stockValue: 300, lastKnownCost: 1200 })
  })

  it('يرفض بيع أو شراء صنف مؤرشف دون إنشاء أي أثر مخزني أو مالي', async () => {
    const { store, product } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'archived-product-opening' })
    await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 3, unitCost: 100 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'archived-product-seed-stock',
    })
    await db.products.update(product.id, { archived: true })
    await expect(createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150,
      creditPaid: 0,
      idempotencyKey: 'archived-product-sale',
    })).rejects.toThrow('لا يمكن بيع صنف مؤرشف')
    await expect(createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 1, unitCost: 100 }],
      cashPaid: 100,
      creditPaid: 0,
      idempotencyKey: 'archived-product-purchase',
    })).rejects.toThrow('لا يمكن شراء صنف مؤرشف')
    expect((await db.products.get(product.id))?.quantity).toBe(3)
    expect(await db.sales.count()).toBe(0)
    expect(await db.purchases.count()).toBe(1)
    expect(await db.stockMovements.where('productId').equals(product.id).count()).toBe(1)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(700)
  })
  it('يتجاهل الخيارات المؤرشفة عند تحديد ما إذا كان المنتج يحتاج اختيار متغير نشط', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { quantity: 3, stockValue: 300, lastKnownCost: 100 })
    const archivedVariant: ProductVariant = {
      id: 'archived-variant-1', storeId: store.id, productId: product.id, createdAt: now, updatedAt: now,
      size: 'قديم', attributes: {}, quantity: 0, stockValue: 0, unitCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: true,
    }
    await db.productVariants.put(archivedVariant)
    const sale = await createSale({
      storeId: store.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150, creditPaid: 0, idempotencyKey: 'archived-variant-simple-sale',
    })
    expect(sale.lines[0].variantId).toBeUndefined()
    expect((await db.products.get(product.id))?.quantity).toBe(2)
    expect((await db.productVariants.get(archivedVariant.id))?.quantity).toBe(0)
  })
  it('يرفض بيع كمية تتجاوز المخزون عندما تكون سياسة منع السالب مفعلة دون أي أثر جزئي', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { quantity: 2, stockValue: 200, lastKnownCost: 100 })
    await expect(createSale({
      storeId: store.id, lines: [{ productId: product.id, quantity: 3, unitPrice: 150 }],
      cashPaid: 450, creditPaid: 0, idempotencyKey: 'sale-negative-stock-blocked',
    })).rejects.toThrow('لا يمكن بيع')
    expect(await db.sales.count()).toBe(0)
    expect(await db.stockMovements.count()).toBe(0)
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 2, stockValue: 200 })
  })

  it('يسجل تكلفة المخزون المتاح وتكلفة آخر شراء للكمية الزائدة عند السماح بالبيع بالسالب', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { quantity: 2, stockValue: 200, lastKnownCost: 100 })
    await db.stores.put({ ...store, preventNegativeStock: false })
    const sale = await createSale({
      storeId: store.id, lines: [{ productId: product.id, quantity: 3, unitPrice: 150 }],
      cashPaid: 450, creditPaid: 0, idempotencyKey: 'sale-negative-stock-allowed',
    })
    expect(sale.lines[0].cost).toBe(300)
    expect(await db.products.get(product.id)).toMatchObject({ quantity: -1, stockValue: 0 })
    expect(await db.stockMovements.where('referenceId').equals(sale.id).count()).toBe(1)
  })

  it('يعيد مرتجع البيع إلى مخزون عادي سالب دون رسملة وحدات تغطي العجز', async () => {
    const { store, product } = await seedStore()
    await db.stores.put({ ...store, preventNegativeStock: false })
    await db.products.update(product.id, { quantity: 4, stockValue: 400, lastKnownCost: 100 })
    const sale = await createSale({ storeId: store.id, lines: [{ productId: product.id, quantity: 3, unitPrice: 150 }], cashPaid: 450, creditPaid: 0, idempotencyKey: 'deficit-return-sale' })
    await recordDamage({ storeId: store.id, productId: product.id, quantity: 3, idempotencyKey: 'deficit-return-damage' })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: -2, stockValue: 0 })
    for (const [quantity, key, expected] of [[1, 'first', -1], [2, 'second', 1]] as const) {
      const result = await createSaleReturn({ storeId: store.id, saleId: sale.id, lines: [{ productId: product.id, saleLineId: sale.lines[0].lineId, quantity }], refundMode: 'cash', idempotencyKey: 'deficit-return-' + key })
      expect(result.lines[0].cost).toBe(quantity * 100)
      expect(await db.products.get(product.id)).toMatchObject({ quantity: expected, stockValue: Math.max(0, expected) * 100 })
    }
  })

  it('يعالج إلغاء بيع سابق بعد نشوء عجز في المخزون العادي دون قيمة مخزون وهمية', async () => {
    const { store, product } = await seedStore()
    await db.stores.put({ ...store, preventNegativeStock: false })
    await db.products.update(product.id, { quantity: 4, stockValue: 400, lastKnownCost: 100 })
    const sale = await createSale({ storeId: store.id, lines: [{ productId: product.id, quantity: 3, unitPrice: 150 }], cashPaid: 450, creditPaid: 0, idempotencyKey: 'deficit-cancel-sale' })
    await recordDamage({ storeId: store.id, productId: product.id, quantity: 3, idempotencyKey: 'deficit-cancel-damage' })
    await cancelSale(store.id, sale.id, 'deficit-cancel-operation')
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 1, stockValue: 100 })
    expect((await db.sales.get(sale.id))?.status).toBe('cancelled')
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(0)
  })


  it('يحافظ على قيمة المقاس المتاح عند تعادل مجموع المخزون بسبب عجز مقاس آخر', async () => {
    const { store, product } = await seedStore()
    await db.stores.put({ ...store, preventNegativeStock: false })
    await db.products.update(product.id, { quantity: 2, stockValue: 200, lastKnownCost: 100 })
    const makeVariant = (id: string, quantity: number, stockValue: number): ProductVariant => ({
      id, storeId: store.id, productId: product.id, size: id, attributes: {}, quantity, stockValue,
      unitCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false, createdAt: now, updatedAt: now,
    })
    const a = makeVariant('deficit-a', 1, 100)
    const b = makeVariant('deficit-b', 1, 100)
    await db.productVariants.bulkPut([a,b])
    const sale = await createSale({ storeId: store.id, lines: [{ productId: product.id, variantId: a.id, quantity: 2, unitPrice: 150 }], cashPaid: 300, creditPaid: 0, idempotencyKey: 'variant-deficit-sale' })
    expect(sale.lines[0].cost).toBe(200)
    expect(await db.productVariants.get(a.id)).toMatchObject({ quantity: -1, stockValue: 0 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 0, stockValue: 100 })
    const receipt = await createPurchase({ storeId: store.id, supplierId: 'supplier-1', lines: [{ productId: product.id, variantId: a.id, quantity: 2, unitCost: 200 }], cashPaid: 0, creditPaid: 400, idempotencyKey: 'variant-deficit-purchase' })
    expect(await db.productVariants.get(a.id)).toMatchObject({ quantity: 1, stockValue: 200 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 2, stockValue: 300 })
    await recordDamage({ storeId: store.id, productId: product.id, variantId: a.id, quantity: 2, idempotencyKey: 'variant-deficit-damage' })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 0, stockValue: 100 })
    await createSaleReturn({ storeId: store.id, saleId: sale.id, lines: [{ productId: product.id, saleLineId: sale.lines[0].lineId, quantity: 1 }], refundMode: 'cash', idempotencyKey: 'variant-deficit-return' })
    expect(await db.productVariants.get(a.id)).toMatchObject({ quantity: 0, stockValue: 0 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 1, stockValue: 100 })
    await recordStockCount({ storeId: store.id, productId: product.id, variantId: a.id, actualQuantity: 2, idempotencyKey: 'variant-deficit-count' })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 3, stockValue: 500 })
    await expect(createPurchaseReturn({ storeId: store.id, purchaseId: receipt.id, lines: [{ productId: product.id, purchaseLineId: receipt.lines[0].lineId, quantity: 1 }], idempotencyKey: 'variant-deficit-purchase-return' })).rejects.toThrow('دون تحديد الدفعة الأصلية')
    await expect(cancelPurchase(store.id, receipt.id, 'variant-deficit-purchase-cancel')).rejects.toThrow('دون تحديد الدفعة الأصلية')
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 3, stockValue: 500 })
    const variants = await db.productVariants.where('productId').equals(product.id).toArray()
    expect(variants.reduce((sum, v) => sum + v.quantity, 0)).toBe(3)
    expect(variants.reduce((sum, v) => sum + v.stockValue, 0)).toBe(500)
    const movements = await db.stockMovements.where('productId').equals(product.id).toArray()
    expect(movements.every(m => typeof m.carryingValueImpact === 'number')).toBe(true)
    expect(200 + movements.reduce((sum, m) => sum + m.carryingValueImpact!, 0)).toBe(500)
    expect(movements.find(m => m.referenceId === sale.id)?.carryingValueImpact).toBe(-100)
    expect(movements.find(m => m.referenceId === receipt.id)?.carryingValueImpact).toBe(200)
  })

  it('يمنع الجرد والتالف لصنف مؤرشف ويعامل المنتج كصنف عادي بعد أرشفة جميع خياراته', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { quantity: 3, stockValue: 300, lastKnownCost: 100 })
    const archivedVariant: ProductVariant = {
      id: 'archived-inventory-variant', storeId: store.id, productId: product.id, createdAt: now, updatedAt: now,
      size: 'قديم', attributes: {}, quantity: 0, stockValue: 0, unitCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: true,
    }
    await db.productVariants.put(archivedVariant)
    const count = await recordStockCount({ storeId: store.id, productId: product.id, actualQuantity: 2, idempotencyKey: 'archived-variant-stock-count' })
    expect(count.difference).toBe(-1)
    const damage = await recordDamage({ storeId: store.id, productId: product.id, quantity: 1, idempotencyKey: 'archived-variant-damage' })
    expect(damage.variantId).toBeUndefined()
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 1, stockValue: 100 })
    await db.products.update(product.id, { archived: true })
    await expect(recordStockCount({ storeId: store.id, productId: product.id, actualQuantity: 1, idempotencyKey: 'archived-parent-count' })).rejects.toThrow('لا يمكن جرد صنف مؤرشف')
    await expect(recordDamage({ storeId: store.id, productId: product.id, quantity: 1, idempotencyKey: 'archived-parent-damage' })).rejects.toThrow('لا يمكن تسجيل تلف لصنف مؤرشف')
    expect(await db.stockCounts.count()).toBe(1)
    expect(await db.damages.count()).toBe(1)
  })
  it('يطابق تقريب تكلفة مرتجع البيع مع PostgreSQL باستخدام التقريب للأسفل التراكمي', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { quantity: 3, stockValue: 2, lastKnownCost: 1 })
    const sale = await createSale({
      storeId: store.id, lines: [{ productId: product.id, quantity: 3, unitPrice: 100 }],
      cashPaid: 300, creditPaid: 0, idempotencyKey: 'sale-return-floor-opening',
    })
    expect(sale.lines[0].cost).toBe(2)
    const firstReturn = await createSaleReturn({
      storeId: store.id, saleId: sale.id, lines: [{ productId: product.id, saleLineId: sale.lines[0].lineId, quantity: 1 }],
      refundMode: 'cash', allowNegativeCash: true, idempotencyKey: 'sale-return-floor-first',
    })
    expect(firstReturn.lines[0].cost).toBe(0)
    expect((await db.products.get(product.id))?.stockValue).toBe(0)
    const secondReturn = await createSaleReturn({
      storeId: store.id, saleId: sale.id, lines: [{ productId: product.id, saleLineId: sale.lines[0].lineId, quantity: 1 }],
      refundMode: 'cash', allowNegativeCash: true, idempotencyKey: 'sale-return-floor-second',
    })
    expect(secondReturn.lines[0].cost).toBe(1)
    expect((await db.products.get(product.id))?.stockValue).toBe(1)
  })
  it('يعيد تفعيل المنتج المؤرشف عند إرجاع بضاعة مباعة ويزامن التفعيل بعد حدث المرتجع', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { quantity: 1, stockValue: 100, lastKnownCost: 100 })
    const sale = await createSale({
      storeId: store.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150, creditPaid: 0, idempotencyKey: 'archived-return-reactivation-sale',
    })
    await archiveProduct(store.id, product.id)
    const saleReturn = await createSaleReturn({
      storeId: store.id, saleId: sale.id, lines: [{ productId: product.id, saleLineId: sale.lines[0].lineId, quantity: 1 }],
      refundMode: 'cash', idempotencyKey: 'archived-return-reactivation-return',
    })
    expect(await db.products.get(product.id)).toMatchObject({ archived: false, quantity: 1, stockValue: 100 })
    const events = await db.syncOutbox.where('storeId').equals(store.id).toArray()
    const returnEvent = events.find((event) => event.eventType === 'sale_return.created' && event.idempotencyKey === saleReturn.idempotencyKey)
    const reactivation = events.find((event) => event.eventType === 'product.updated' && event.idempotencyKey.includes('product:reactivate:'))
    expect(returnEvent).toBeTruthy()
    expect(reactivation).toBeTruthy()
    expect(reactivation!.createdAt > returnEvent!.createdAt).toBe(true)
    expect(reactivation!.payload).toMatchObject({ baseProduct: { archived: true }, product: { archived: false, quantity: 1 } })
  })

  it('يعيد تفعيل خيار مؤرشف عند إلغاء البيع ويحافظ على ترتيب المزامنة', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { quantity: 1, stockValue: 100, lastKnownCost: 100 })
    const variant: ProductVariant = {
      id: 'variant-cancel-reactivation', storeId: store.id, productId: product.id, createdAt: now, updatedAt: now,
      size: '42', attributes: {}, quantity: 1, stockValue: 100, unitCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
    }
    await db.productVariants.put(variant)
    const sale = await createSale({
      storeId: store.id, lines: [{ productId: product.id, variantId: variant.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 150, creditPaid: 0, idempotencyKey: 'archived-variant-cancel-reactivation-sale',
    })
    await archiveProductVariant(store.id, variant.id)
    await cancelSale(store.id, sale.id, 'archived-variant-cancel-reactivation')
    expect(await db.productVariants.get(variant.id)).toMatchObject({ archived: false, quantity: 1, stockValue: 100 })
    const events = await db.syncOutbox.where('storeId').equals(store.id).toArray()
    const cancelEvent = events.find((event) => event.eventType === 'sale.cancelled' && event.idempotencyKey === 'archived-variant-cancel-reactivation')
    const reactivation = events.find((event) => event.eventType === 'productVariant.updated' && event.idempotencyKey.includes('product-variant:reactivate:'))
    expect(cancelEvent).toBeTruthy()
    expect(reactivation).toBeTruthy()
    expect(reactivation!.createdAt > cancelEvent!.createdAt).toBe(true)
    expect(reactivation!.payload).toMatchObject({ schemaVersion: 1, baseVariant: { archived: true, quantity: 1 }, variant: { archived: false, quantity: 1 } })
  })
  it('يطابق مرتجع الشراء التقريب التراكمي للأسفل للمبلغ والتقريب النصفي لتكلفة المخزون', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { unit: 'gram', quantity: 0, stockValue: 0, lastKnownCost: 1667 })
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'purchase-return-rounding-opening' })
    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 3, unit: 'gram', unitCost: 1667 }],
      cashPaid: 5, creditPaid: 0, idempotencyKey: 'purchase-return-rounding-purchase',
    })
    expect(purchase.lines[0].lineTotal).toBe(5)
    const returned = await createPurchaseReturn({
      storeId: store.id, purchaseId: purchase.id,
      lines: [{ productId: product.id, purchaseLineId: purchase.lines[0].lineId, quantity: 1 }],
      idempotencyKey: 'purchase-return-rounding-partial',
    })
    expect(returned.lines[0].amount).toBe(1)
    expect((await db.products.get(product.id))?.quantity).toBe(2)
    expect((await db.products.get(product.id))?.stockValue).toBe(3)
    const movement = await db.stockMovements.where('referenceId').equals(returned.id).first()
    expect(movement).toMatchObject({ quantityChange: -1, costImpact: -2 })
  })
  it('يطابق دفتر الحركات رصيد المنتج والخيار بعد الشراء والبيع والمرتجع والتالف والجرد', async () => {
    const { store, product } = await seedStore()
    const variant: ProductVariant = {
      id: 'inventory-reconciliation-variant', storeId: store.id, productId: product.id, createdAt: now, updatedAt: now,
      size: 'M', attributes: {}, quantity: 0, stockValue: 0, unitCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
    }
    await db.productVariants.put(variant)
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'inventory-reconciliation-opening' })
    const purchase = await createPurchase({
      storeId: store.id, lines: [{ productId: product.id, variantId: variant.id, quantity: 5, unitCost: 100 }],
      cashPaid: 500, creditPaid: 0, idempotencyKey: 'inventory-reconciliation-purchase',
    })
    const sale = await createSale({
      storeId: store.id, lines: [{ productId: product.id, variantId: variant.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 300, creditPaid: 0, idempotencyKey: 'inventory-reconciliation-sale',
    })
    await createSaleReturn({
      storeId: store.id, saleId: sale.id, lines: [{ productId: product.id, saleLineId: sale.lines[0].lineId, quantity: 1 }],
      refundMode: 'cash', idempotencyKey: 'inventory-reconciliation-sale-return',
    })
    await createPurchaseReturn({
      storeId: store.id, purchaseId: purchase.id,
      lines: [{ productId: product.id, purchaseLineId: purchase.lines[0].lineId, quantity: 1 }],
      idempotencyKey: 'inventory-reconciliation-purchase-return',
    })
    await recordDamage({ storeId: store.id, productId: product.id, variantId: variant.id, quantity: 1, idempotencyKey: 'inventory-reconciliation-damage' })
    await recordStockCount({ storeId: store.id, productId: product.id, variantId: variant.id, actualQuantity: 3, idempotencyKey: 'inventory-reconciliation-count' })
    const movements = await db.stockMovements.where('productId').equals(product.id).toArray()
    const productQuantityFromLedger = movements.reduce((sum, movement) => sum + movement.quantityChange, 0)
    const productValueFromLedger = movements.reduce((sum, movement) => sum + movement.costImpact, 0)
    const variantMovements = movements.filter((movement) => movement.variantId === variant.id)
    expect(variantMovements).toHaveLength(6)
    expect(productQuantityFromLedger).toBe(3)
    expect(productValueFromLedger).toBe(300)
    expect(variantMovements.reduce((sum, movement) => sum + movement.quantityChange, 0)).toBe(3)
    expect(variantMovements.reduce((sum, movement) => sum + movement.costImpact, 0)).toBe(300)
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 3, stockValue: 300 })
    expect(await db.productVariants.get(variant.id)).toMatchObject({ quantity: 3, stockValue: 300, unitCost: 100 })
  })
  it('يحمي البيع والشراء المختلطين من التكرار ويحافظ على أرصدتهما بعد إقفال اليوم', async () => {
    const { store, product, customer, supplier } = await seedStore()
    const dateKey = '2026-12-06'
    await openCash({ storeId: store.id, openingBalance: 1000, dateKey, idempotencyKey: 'mixed-close-opening' })
    const purchaseInput = {
      storeId: store.id, supplierId: supplier.id, dateKey,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100 }],
      cashPaid: 400, creditPaid: 600, idempotencyKey: 'mixed-close-purchase',
    }
    const purchase = await createPurchase(purchaseInput)
    const saleInput = {
      storeId: store.id, customerId: customer.id, dateKey,
      lines: [{ productId: product.id, quantity: 4, unitPrice: 150 }],
      discount: 50, cashPaid: 200, creditPaid: 350, idempotencyKey: 'mixed-close-sale',
    }
    const sale = await createSale(saleInput)
    expect(sale.total).toBe(550)
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 6, stockValue: 600 })
    expect(await db.customers.get(customer.id)).toMatchObject({ balance: 350 })
    expect(await db.suppliers.get(supplier.id)).toMatchObject({ balance: 600 })
    const close = await closeDay(store.id, 800, undefined, dateKey, '00000000-0000-4000-8000-000000000306')
    expect(close.expectedCash).toBe(800)
    expect(close.difference).toBe(0)
    const snapshot = async () => ({
      sales: await db.sales.toArray(), purchases: await db.purchases.toArray(),
      stock: await db.stockMovements.toArray(), cash: await db.cashMovements.toArray(),
      debts: await db.debts.toArray(), operations: await db.operations.toArray(),
      outbox: await db.syncOutbox.toArray(),
    })
    const before = await snapshot()
    expect((await createSale(saleInput)).id).toBe(sale.id)
    expect((await createPurchase(purchaseInput)).id).toBe(purchase.id)
    await expect(createSale({ ...saleInput, discount: 0, cashPaid: 250 })).rejects.toThrow('طلب مختلف')
    await expect(createSale({ ...saleInput, idempotencyKey: 'mixed-close-new-sale' })).rejects.toThrow('تم إقفال هذا اليوم')
    await expect(createPurchase({ ...purchaseInput, idempotencyKey: 'mixed-close-new-purchase' })).rejects.toThrow('تم إقفال هذا اليوم')
    await expect(cancelSale(store.id, sale.id, 'mixed-close-new-cancel', undefined, dateKey)).rejects.toThrow('تم إقفال هذا اليوم')
    await expect(recordStockCount({ storeId: store.id, productId: product.id, actualQuantity: 5, dateKey, idempotencyKey: 'mixed-close-new-count' })).rejects.toThrow('تم إقفال هذا اليوم')
    expect(await snapshot()).toEqual(before)
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 6, stockValue: 600 })
  })

  it('يتراجع عن كامل البيع المختلط عند تجاوز الحد الائتماني بما في ذلك الصندوق والمخزون والطابور', async () => {
    const { store, product, customer, supplier } = await seedStore()
    await createPurchase({
      storeId: store.id, supplierId: supplier.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100 }],
      cashPaid: 0, creditPaid: 1000, idempotencyKey: 'credit-limit-stock',
    })
    await db.customers.update(customer.id, { creditLimit: 200 })
    const before = {
      product: await db.products.get(product.id),
      outbox: await db.syncOutbox.toArray(),
      stock: await db.stockMovements.toArray(),
      debts: await db.debts.toArray(),
    }
    await expect(createSale({
      storeId: store.id, customerId: customer.id,
      lines: [{ productId: product.id, quantity: 3, unitPrice: 150 }],
      cashPaid: 200, creditPaid: 250, idempotencyKey: 'credit-limit-rejected-sale',
    })).rejects.toThrow('تجاوز حد الدين للعميل')
    expect(await db.products.get(product.id)).toEqual(before.product)
    expect(await db.customers.get(customer.id)).toMatchObject({ balance: 0 })
    expect(await db.sales.count()).toBe(0)
    expect(await db.cashAccounts.count()).toBe(0)
    expect(await db.cashMovements.count()).toBe(0)
    expect(await db.stockMovements.toArray()).toEqual(before.stock)
    expect(await db.debts.toArray()).toEqual(before.debts)
    expect(await db.syncOutbox.toArray()).toEqual(before.outbox)
    expect(await db.operations.where('[storeId+idempotencyKey]').equals([store.id, 'credit-limit-rejected-sale']).count()).toBe(0)
  })

  it('يمنع إلغاء البيع والشراء بعد تسديد جزئي ويحافظ على جميع الأرصدة', async () => {
    const { store, product, customer, supplier } = await seedStore()
    await openCash({ storeId: store.id, openingBalance: 1000, idempotencyKey: 'settled-cancel-opening' })
    const purchase = await createPurchase({
      storeId: store.id, supplierId: supplier.id,
      lines: [{ productId: product.id, quantity: 10, unitCost: 100 }],
      cashPaid: 400, creditPaid: 600, idempotencyKey: 'settled-cancel-purchase',
    })
    const sale = await createSale({
      storeId: store.id, customerId: customer.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 100, creditPaid: 200, idempotencyKey: 'settled-cancel-sale',
    })
    await createPayment({ storeId: store.id, partyType: 'customer', partyId: customer.id, amount: 50, idempotencyKey: 'settled-cancel-customer-payment' })
    await createPayment({ storeId: store.id, partyType: 'supplier', partyId: supplier.id, amount: 100, idempotencyKey: 'settled-cancel-supplier-payment' })
    const snapshot = async () => ({
      products: await db.products.toArray(), sales: await db.sales.toArray(),
      purchases: await db.purchases.toArray(), debts: await db.debts.toArray(),
      customers: await db.customers.toArray(), suppliers: await db.suppliers.toArray(),
      cash: await db.cashAccounts.toArray(), movements: await db.cashMovements.toArray(),
      stock: await db.stockMovements.toArray(), operations: await db.operations.toArray(),
      outbox: await db.syncOutbox.toArray(), audits: await db.audits.toArray(),
      payments: await db.payments.toArray(), allocations: await db.paymentAllocations.toArray(),
    })
    const before = await snapshot()
    await expect(cancelSale(store.id, sale.id, 'settled-cancel-sale-rejected')).rejects.toThrow('تسديدات')
    await expect(cancelPurchase(store.id, purchase.id, 'settled-cancel-purchase-rejected')).rejects.toThrow('تسديدات')
    expect(await snapshot()).toEqual(before)
    expect(await db.customers.get(customer.id)).toMatchObject({ balance: 150 })
    expect(await db.suppliers.get(supplier.id)).toMatchObject({ balance: 500 })
  })

  it('لا يخصم تكلفة الخيار المرجعية من القيمة الدفترية لخيار آخر', async () => {
    const { store, product } = await seedStore()
    await db.products.update(product.id, { quantity: 2, stockValue: 100, lastKnownCost: 50 })
    const first: ProductVariant = {
      id: 'fallback-variant-a', storeId: store.id, productId: product.id,
      createdAt: now, updatedAt: now, size: 'A', attributes: {}, quantity: 1,
      stockValue: 0, unitCost: 50, retailPrice: 100, wholesalePrice: 80, reorderLevel: 0, archived: false,
    }
    const second: ProductVariant = { ...first, id: 'fallback-variant-b', size: 'B', stockValue: 100, unitCost: 100 }
    await db.productVariants.bulkPut([first, second])
    const sale = await createSale({
      storeId: store.id, lines: [{ productId: product.id, variantId: first.id, quantity: 1, unitPrice: 100 }],
      cashPaid: 100, creditPaid: 0, idempotencyKey: 'fallback-variant-sale',
    })
    expect(sale.lines[0]).toMatchObject({ cost: 50, costKnown: true })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 1, stockValue: 100 })
    expect(await db.productVariants.get(first.id)).toMatchObject({ quantity: 0, stockValue: 0 })
    expect(await db.productVariants.get(second.id)).toMatchObject({ quantity: 1, stockValue: 100 })
  })

})
describe('INV04 purchase and stock integrity',()=>{
  it('resolves omitted purchase units before pricing and replays a gram receipt exactly',async()=>{
    const {store,product,supplier}=await seedStore()
    await db.products.update(product.id,{unit:'gram'})
    const input={storeId:store.id,supplierId:supplier.id,lines:[{productId:product.id,quantity:250,unitCost:1200}],cashPaid:0,creditPaid:300,idempotencyKey:'inv04-weight'}
    await expect(createPurchase({...input,creditPaid:300000})).rejects.toThrow('توزيع قيمة فاتورة الشراء')
    expect(await db.purchases.count()).toBe(0)
    const purchase=await createPurchase(input)
    expect(purchase.lines[0]).toMatchObject({enteredUnit:'gram',quantity:250,unitCost:1200,lineTotal:300})
    expect((await createPurchase(input)).id).toBe(purchase.id)
    expect((await createPurchase({...input,lines:[{...input.lines[0],unit:'gram',lineTotal:300}]})).id).toBe(purchase.id)
    expect(await db.products.get(product.id)).toMatchObject({quantity:250,stockValue:300,lastKnownCost:1200})
    expect((await db.suppliers.get(supplier.id))?.balance).toBe(300)
    expect(await db.purchases.count()).toBe(1)
    expect(await db.stockMovements.count()).toBe(1)
  })
  it('rejects unsafe count differences and parent variant totals atomically',async()=>{
    const {store,product}=await seedStore()
    const max=Number.MAX_SAFE_INTEGER
    await db.products.update(product.id,{quantity:-max,stockValue:0})
    await expect(recordStockCount({storeId:store.id,productId:product.id,actualQuantity:max,idempotencyKey:'inv04-difference'})).rejects.toThrow('الحد الحسابي الآمن')
    await db.products.update(product.id,{quantity:max,stockValue:0})
    const variant:ProductVariant={id:'v1',storeId:store.id,productId:product.id,size:'M',attributes:{},quantity:1,stockValue:0,unitCost:0,retailPrice:150,wholesalePrice:130,reorderLevel:0,archived:false,createdAt:now,updatedAt:now}
    await db.productVariants.bulkPut([variant,{...variant,id:'v2',size:'L',quantity:max-1}])
    await expect(recordStockCount({storeId:store.id,productId:product.id,variantId:variant.id,actualQuantity:2,idempotencyKey:'inv04-parent'})).rejects.toThrow('الحد الحسابي الآمن')
    expect((await db.products.get(product.id))?.quantity).toBe(max)
    expect((await db.productVariants.get(variant.id))?.quantity).toBe(1)
    expect(await db.stockCounts.count()).toBe(0)
    expect(await db.stockMovements.count()).toBe(0)
    expect(await db.syncOutbox.count()).toBe(0)
  })
  it('rejects a new credit purchase when supplier balance differs from debts, preserving all prior records',async()=>{
    const {store,product,supplier}=await seedStore()
    const input={storeId:store.id,supplierId:supplier.id,lines:[{productId:product.id,quantity:1,unitCost:150}],cashPaid:0,creditPaid:150,idempotencyKey:'inv04-original'}
    const first=await createPurchase(input)
    await db.suppliers.update(supplier.id,{balance:50})
    const before={products:await db.products.toArray(),debts:await db.debts.toArray(),purchases:await db.purchases.toArray(),movements:await db.stockMovements.toArray(),outbox:await db.syncOutbox.toArray()}
    await expect(createPurchase({...input,idempotencyKey:'inv04-mismatch'})).rejects.toThrow('رصيد المورد لا يطابق')
    expect((await createPurchase(input)).id).toBe(first.id)
    expect(await db.products.toArray()).toEqual(before.products)
    expect(await db.debts.toArray()).toEqual(before.debts)
    expect(await db.purchases.toArray()).toEqual(before.purchases)
    expect(await db.stockMovements.toArray()).toEqual(before.movements)
    expect(await db.syncOutbox.toArray()).toEqual(before.outbox)
    expect((await db.suppliers.get(supplier.id))?.balance).toBe(50)
  })
})

describe('SALE05 chronology and debt reconciliation',()=>{
  async function fixture() {
    const {store,product,customer,supplier}=await seedStore()
    const purchase=await createPurchase({storeId:store.id,supplierId:supplier.id,dateKey:'2026-12-10',lines:[{productId:product.id,quantity:10,unitCost:100}],cashPaid:0,creditPaid:1000,idempotencyKey:'sale05-purchase'})
    const input={storeId:store.id,customerId:customer.id,dateKey:'2026-12-11',lines:[{productId:product.id,quantity:2,unitPrice:150}],cashPaid:0,creditPaid:300,idempotencyKey:'sale05-sale'}
    const sale=await createSale(input)
    return {store,product,customer,supplier,purchase,sale,input}
  }
  const snapshot=async()=>({products:await db.products.toArray(),sales:await db.sales.toArray(),purchases:await db.purchases.toArray(),customers:await db.customers.toArray(),suppliers:await db.suppliers.toArray(),debts:await db.debts.toArray(),stock:await db.stockMovements.toArray(),cash:await db.cashMovements.toArray(),saleReturns:await db.saleReturns.toArray(),purchaseReturns:await db.purchaseReturns.toArray(),outbox:await db.syncOutbox.toArray(),operations:await db.operations.toArray()})
  it('SALE05-001 refuses new credit sales on unreconciled customer balances but preserves exact replay',async()=>{
    const {customer,input,sale}=await fixture()
    await db.customers.update(customer.id,{balance:400})
    const before=await snapshot()
    await expect(createSale({...input,idempotencyKey:'sale05-new'})).rejects.toThrow('رصيد العميل لا يطابق الدين المسجل')
    expect((await createSale(input)).id).toBe(sale.id)
    expect(await snapshot()).toEqual(before)
  })
  it('SALE05-002 refuses returns and cancellations on unreconciled balances even when balance covers the amount',async()=>{
    const {store,product,customer,supplier,sale,purchase}=await fixture()
    await db.customers.update(customer.id,{balance:400})
    await db.suppliers.update(supplier.id,{balance:1100})
    const before=await snapshot()
    await expect(createSaleReturn({storeId:store.id,saleId:sale.id,lines:[{productId:product.id,quantity:1}],refundMode:'credit',dateKey:'2026-12-12',idempotencyKey:'sale05-return'})).rejects.toThrow('رصيد العميل لا يطابق الدين المسجل')
    await expect(cancelSale(store.id,sale.id,'sale05-cancel',undefined,'2026-12-12')).rejects.toThrow('رصيد العميل لا يطابق الدين المسجل')
    await expect(createPurchaseReturn({storeId:store.id,purchaseId:purchase.id,lines:[{productId:product.id,quantity:1}],dateKey:'2026-12-12',idempotencyKey:'sale05-p-return'})).rejects.toThrow('رصيد المورد لا يطابق الدين المسجل')
    await expect(cancelPurchase(store.id,purchase.id,'sale05-p-cancel',undefined,'2026-12-12')).rejects.toThrow('رصيد المورد لا يطابق الدين المسجل')
    expect(await snapshot()).toEqual(before)
  })
  it('SALE05-003 rejects returns and cancellations before original invoice dates without any writes',async()=>{
    const {store,product,sale,purchase}=await fixture()
    const before=await snapshot()
    await expect(createSaleReturn({storeId:store.id,saleId:sale.id,lines:[{productId:product.id,quantity:1}],refundMode:'credit',dateKey:'2026-12-09',idempotencyKey:'sale05-backdate'})).rejects.toThrow('تاريخ المرتجع يسبق')
    await expect(createPurchaseReturn({storeId:store.id,purchaseId:purchase.id,lines:[{productId:product.id,quantity:1}],dateKey:'2026-12-09',idempotencyKey:'sale05-backdate-purchase'})).rejects.toThrow('تاريخ المرتجع يسبق')
    await expect(cancelSale(store.id,sale.id,'sale05-backdate-cancel',undefined,'2026-12-09')).rejects.toThrow('تاريخ الإلغاء يسبق')
    await expect(cancelPurchase(store.id,purchase.id,'sale05-backdate-p-cancel',undefined,'2026-12-09')).rejects.toThrow('تاريخ الإلغاء يسبق')
    expect(await snapshot()).toEqual(before)
    const result=await createSaleReturn({storeId:store.id,saleId:sale.id,lines:[{productId:product.id,quantity:1}],refundMode:'credit',dateKey:'2026-12-11',idempotencyKey:'sale05-valid-return'})
    expect(result.saleId).toBe(sale.id)
    expect(await db.customers.get('customer-1')).toMatchObject({balance:150})
  })
})

it('SALE05-004 preserves exact repeated-product return receipts and rejects ambiguous mixed references',async()=>{
  const {store,product}=await seedStore()
  await openCash({storeId:store.id,openingBalance:2000,idempotencyKey:'sale05-004-opening'})
  const lines=[{productId:product.id,quantity:2,unitCost:100},{productId:product.id,quantity:2,unitCost:200}]
  const purchase=await createPurchase({storeId:store.id,lines,cashPaid:600,creditPaid:0,idempotencyKey:'sale05-004-purchase'})
  const purchaseInput={storeId:store.id,purchaseId:purchase.id,lines:[{productId:product.id,purchaseLineId:purchase.lines[0].lineId,quantity:1},{productId:product.id,purchaseLineId:purchase.lines[1].lineId,quantity:2}],idempotencyKey:'sale05-004-purchase-return'}
  const purchaseReturn=await createPurchaseReturn(purchaseInput)
  expect((await createPurchaseReturn({...purchaseInput,lines:[...purchaseInput.lines].reverse()})).id).toBe(purchaseReturn.id)
  await expect(createPurchaseReturn({...purchaseInput,lines:[{productId:product.id,purchaseLineId:purchase.lines[0].lineId,quantity:2},{productId:product.id,quantity:1}]})).rejects.toThrow('طلب مختلف')
  await createPurchase({storeId:store.id,lines:[{productId:product.id,quantity:4,unitCost:100}],cashPaid:400,creditPaid:0,idempotencyKey:'sale05-004-restock'})
  const sale=await createSale({storeId:store.id,lines:[{productId:product.id,quantity:2,unitPrice:150},{productId:product.id,quantity:2,unitPrice:200}],cashPaid:700,creditPaid:0,idempotencyKey:'sale05-004-sale'})
  const saleInput={storeId:store.id,saleId:sale.id,lines:[{productId:product.id,saleLineId:sale.lines[0].lineId,quantity:1},{productId:product.id,saleLineId:sale.lines[1].lineId,quantity:2}],refundMode:'cash' as const,idempotencyKey:'sale05-004-sale-return'}
  const returned=await createSaleReturn(saleInput)
  const before={stock:await db.stockMovements.toArray(),cash:await db.cashMovements.toArray(),outbox:await db.syncOutbox.toArray()}
  expect((await createSaleReturn({...saleInput,lines:[...saleInput.lines].reverse()})).id).toBe(returned.id)
  await expect(createSaleReturn({...saleInput,lines:[{productId:product.id,saleLineId:sale.lines[0].lineId,quantity:2},{productId:product.id,quantity:1}]})).rejects.toThrow('طلب مختلف')
  expect(await db.saleReturns.count()).toBe(1)
  expect(await db.purchaseReturns.count()).toBe(1)
  expect({stock:await db.stockMovements.toArray(),cash:await db.cashMovements.toArray(),outbox:await db.syncOutbox.toArray()}).toEqual(before)
})
