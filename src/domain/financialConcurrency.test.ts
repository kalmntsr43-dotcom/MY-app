import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import {
  cancelSale,
  createPayment,
  createSale,
  createSaleReturn,
  createWithdrawal,
  openCash,
  createPurchase,
  recordStockCount,
} from './operations'
import type { Customer, Product, Store } from './types'

const timestamp = '2026-12-10T10:00:00.000Z'

async function seed() {
  const store: Store = {
    id: 'concurrency-store',
    storeId: 'concurrency-store',
    createdAt: timestamp,
    updatedAt: timestamp,
    name: 'محل اختبار التداخل',
    activity: 'grocery',
    role: 'owner',
    preventNegativeStock: true,
  }
  const product: Product = {
    id: 'concurrency-product',
    storeId: store.id,
    createdAt: timestamp,
    updatedAt: timestamp,
    name: 'صنف اختبار',
    quantity: 0,
    unit: 'piece',
    unitsPerCarton: 1,
    stockValue: 0,
    lastKnownCost: 100,
    retailPrice: 150,
    wholesalePrice: 130,
    reorderLevel: 1,
    archived: false,
  }
  const customer: Customer = {
    id: 'concurrency-customer',
    storeId: store.id,
    createdAt: timestamp,
    updatedAt: timestamp,
    name: 'عميل اختبار',
    creditLimit: 5000,
    balance: 0,
  }
  await db.stores.put(store)
  await db.products.put(product)
  await db.customers.put(customer)
  return { store, product, customer }
}

async function seedCash(storeId: string, amount = 5000) {
  await openCash({ storeId, openingBalance: amount, idempotencyKey: 'concurrency-opening' })
}

async function seedStock(storeId: string, productId: string, quantity: number) {
  await createPurchase({
    storeId,
    lines: [{ productId, quantity, unitCost: 100 }],
    cashPaid: quantity * 100,
    creditPaid: 0,
    idempotencyKey: 'concurrency-stock-in',
  })
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('F14-05 — تداخل العمليات المالية والمخزنية محلياً', () => {
  it('يسمح ببيع واحد فقط عندما يتنافس طلبان على آخر وحدة مع منع المخزون السالب', async () => {
    const { store, product } = await seed()
    await seedCash(store.id)
    await seedStock(store.id, product.id, 1)

    const results = await Promise.allSettled([
      createSale({
        storeId: store.id,
        lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
        cashPaid: 150,
        creditPaid: 0,
        idempotencyKey: 'concurrent-last-unit-sale-a',
      }),
      createSale({
        storeId: store.id,
        lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
        cashPaid: 150,
        creditPaid: 0,
        idempotencyKey: 'concurrent-last-unit-sale-b',
      }),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    expect((await db.products.get(product.id))?.quantity).toBe(0)
    expect(await db.sales.where('storeId').equals(store.id).count()).toBe(1)
    expect(await db.syncOutbox.where('storeId').equals(store.id).filter((event) => event.eventType === 'sale.created').count()).toBe(1)
  })

  it('لا يسمح لتسديدين متزامنين بتجاوز الدين المتبقي نفسه', async () => {
    const { store, product, customer } = await seed()
    await seedCash(store.id)
    await seedStock(store.id, product.id, 2)
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 0,
      creditPaid: 150,
      idempotencyKey: 'concurrent-payment-credit-sale',
    })

    const results = await Promise.allSettled([
      createPayment({
        storeId: store.id, partyType: 'customer', partyId: customer.id,
        amount: 100, idempotencyKey: 'concurrent-debt-payment-a',
      }),
      createPayment({
        storeId: store.id, partyType: 'customer', partyId: customer.id,
        amount: 100, idempotencyKey: 'concurrent-debt-payment-b',
      }),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    expect(await db.payments.where('storeId').equals(store.id).count()).toBe(1)
    expect((await db.customers.get(customer.id))?.balance).toBe(50)
    expect((await db.debts.where('partyId').equals(customer.id).first())?.remainingAmount).toBe(50)
  })

  it('يحفظ تسلسل البيع والجرد المتداخل دون فقد سجل أي من العمليتين', async () => {
    const { store, product } = await seed()
    await seedCash(store.id)
    await seedStock(store.id, product.id, 5)

    const results = await Promise.allSettled([
      createSale({
        storeId: store.id,
        lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
        cashPaid: 300,
        creditPaid: 0,
        idempotencyKey: 'concurrent-sale-during-count',
      }),
      recordStockCount({
        storeId: store.id,
        productId: product.id,
        actualQuantity: 4,
        idempotencyKey: 'concurrent-count-during-sale',
      }),
    ])

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true)
    expect(await db.sales.where('storeId').equals(store.id).count()).toBe(1)
    expect(await db.stockCounts.where('storeId').equals(store.id).count()).toBe(1)
    expect([2, 4]).toContain((await db.products.get(product.id))?.quantity)
    expect(await db.syncOutbox.where('storeId').equals(store.id).filter((event) =>
      event.eventType === 'sale.created' || event.eventType === 'inventory.stock_count_created',
    ).count()).toBe(2)
  })

  it('يسمح إما بالمرتجع أو بإلغاء الفاتورة المتزامن ولا ينفذ الأثرين معاً', async () => {
    const { store, product } = await seed()
    await seedCash(store.id)
    await seedStock(store.id, product.id, 5)
    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, quantity: 2, unitPrice: 150 }],
      cashPaid: 300,
      creditPaid: 0,
      idempotencyKey: 'concurrent-return-cancel-sale',
    })

    const results = await Promise.allSettled([
      createSaleReturn({
        storeId: store.id,
        saleId: sale.id,
        lines: [{ productId: product.id, quantity: 1 }],
        refundMode: 'cash',
        idempotencyKey: 'concurrent-return-vs-cancel',
      }),
      cancelSale(store.id, sale.id, 'concurrent-cancel-vs-return'),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    const storedSale = await db.sales.get(sale.id)
    const returnCount = await db.saleReturns.where('saleId').equals(sale.id).count()
    expect([0, 1]).toContain(returnCount)
    if (returnCount === 1) {
      expect(storedSale?.status).not.toBe('cancelled')
      expect((await db.products.get(product.id))?.quantity).toBe(4)
    } else {
      expect(storedSale?.status).toBe('cancelled')
      expect((await db.products.get(product.id))?.quantity).toBe(5)
    }
  })

  it('لا يسمح بسحبين متزامنين يتجاوز مجموعهما رصيد الصندوق', async () => {
    const { store } = await seed()
    await seedCash(store.id, 100)

    const results = await Promise.allSettled([
      createWithdrawal({
        storeId: store.id, amount: 80, note: 'سحب متزامن أ',
        idempotencyKey: 'concurrent-cash-outflow-a',
      }),
      createWithdrawal({
        storeId: store.id, amount: 80, note: 'سحب متزامن ب',
        idempotencyKey: 'concurrent-cash-outflow-b',
      }),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(20)
    expect(await db.cashMovements.where('storeId').equals(store.id).filter((movement) => movement.type === 'withdrawal').count()).toBe(1)
  })

  it('يحافظ على سلامة عمليتي بيع متداخلتين عند عكس ترتيب المنتجات في الطلبين', async () => {
    const { store, product } = await seed()
    const secondProduct = {
      ...product,
      id: 'concurrency-product-second',
      name: 'الصنف الثاني',
    }
    await db.products.put(secondProduct)
    await seedCash(store.id)
    await createPurchase({
      storeId: store.id,
      lines: [
        { productId: product.id, quantity: 2, unitCost: 100 },
        { productId: secondProduct.id, quantity: 2, unitCost: 100 },
      ],
      cashPaid: 400,
      creditPaid: 0,
      idempotencyKey: 'reverse-product-order-stock',
    })

    const results = await Promise.allSettled([
      createSale({
        storeId: store.id,
        lines: [
          { productId: product.id, quantity: 1, unitPrice: 150 },
          { productId: secondProduct.id, quantity: 1, unitPrice: 150 },
        ],
        cashPaid: 300,
        creditPaid: 0,
        idempotencyKey: 'reverse-product-order-sale-a',
      }),
      createSale({
        storeId: store.id,
        lines: [
          { productId: secondProduct.id, quantity: 1, unitPrice: 150 },
          { productId: product.id, quantity: 1, unitPrice: 150 },
        ],
        cashPaid: 300,
        creditPaid: 0,
        idempotencyKey: 'reverse-product-order-sale-b',
      }),
    ])

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true)
    expect((await db.products.get(product.id))?.quantity).toBe(0)
    expect((await db.products.get(secondProduct.id))?.quantity).toBe(0)
    expect(await db.sales.where('storeId').equals(store.id).count()).toBe(2)
  })

  it('يحافظ على اتساق عدة ديون عند تداخل تسديدين على الحساب نفسه', async () => {
    const { store, product, customer } = await seed()
    const secondProduct = {
      ...product,
      id: 'concurrency-debt-product-second',
      name: 'صنف دين ثانٍ',
    }
    await db.products.put(secondProduct)
    await seedCash(store.id)
    await createPurchase({
      storeId: store.id,
      lines: [
        { productId: product.id, quantity: 1, unitCost: 100 },
        { productId: secondProduct.id, quantity: 1, unitCost: 100 },
      ],
      cashPaid: 200,
      creditPaid: 0,
      idempotencyKey: 'multi-debt-stock',
    })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 0,
      creditPaid: 150,
      idempotencyKey: 'multi-debt-sale-later',
      dateKey: '2026-12-10',
    })
    await createSale({
      storeId: store.id,
      customerId: customer.id,
      lines: [{ productId: secondProduct.id, quantity: 1, unitPrice: 150 }],
      cashPaid: 0,
      creditPaid: 150,
      idempotencyKey: 'multi-debt-sale-earlier',
      dateKey: '2026-12-09',
    })

    const results = await Promise.allSettled([
      createPayment({
        storeId: store.id,
        partyType: 'customer',
        partyId: customer.id,
        amount: 200,
        idempotencyKey: 'multi-debt-payment-a',
      }),
      createPayment({
        storeId: store.id,
        partyType: 'customer',
        partyId: customer.id,
        amount: 200,
        idempotencyKey: 'multi-debt-payment-b',
      }),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    expect(await db.payments.where('storeId').equals(store.id).count()).toBe(1)
    expect((await db.customers.get(customer.id))?.balance).toBe(100)
    const remaining = await db.debts.where('storeId').equals(store.id).toArray()
    expect(remaining.reduce((sum, debt) => sum + debt.remainingAmount, 0)).toBe(100)
  })

})
