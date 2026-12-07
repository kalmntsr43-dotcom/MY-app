import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import {
  createPurchase,
  createPurchaseReturn,
  createSale,
  createSaleReturn,
  openCash,
  recordDamage,
  recordStockCount,
} from './operations'
import { saveProduct } from './products'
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
})
