import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { createProductVariant } from './productVariants'
import { saveProduct } from './products'
import {
  createPurchase,
  createPurchaseReturn,
  createSale,
  createSaleReturn,
  openCash,
  recordDamage,
  recordStockCount,
} from './operations'
import type { Store } from './types'

const timestamp = '2026-12-11T09:00:00.000Z'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('دورة حياة مخزون متغير المنتج', () => {
  it('يحافظ على تطابق رصيد المنتج التجميعي مع الخيار عبر الشراء والمرتجعات والبيع والتالف والجرد', async () => {
    const store: Store = {
      id: 'variant-lifecycle-store', storeId: 'variant-lifecycle-store',
      createdAt: timestamp, updatedAt: timestamp, name: 'محل اختبار الخيارات',
      activity: 'clothing', role: 'owner', preventNegativeStock: true,
    }
    await db.stores.put(store)

    const product = await saveProduct(store.id, {
      name: 'قميص قطني', category: 'ملابس', quantity: 0, unit: 'piece',
      unitsPerCarton: 1, stockValue: 0, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 1, archived: false,
    })
    const variant = await createProductVariant(store.id, {
      productId: product.id, size: 'M', color: 'أزرق', barcode: 'SHIRT-M-BLUE',
    })

    await openCash({ storeId: store.id, openingBalance: 10_000, idempotencyKey: 'variant-lifecycle-opening' })
    const purchase = await createPurchase({
      storeId: store.id,
      lines: [{ productId: product.id, variantId: variant.id, quantity: 8, unit: 'piece', unitCost: 100 }],
      cashPaid: 800, creditPaid: 0, idempotencyKey: 'variant-lifecycle-purchase',
    })
    expect(purchase.lines[0]).toMatchObject({ productId: product.id, variantId: variant.id, quantity: 8 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 8, stockValue: 800 })
    expect(await db.productVariants.get(variant.id)).toMatchObject({ quantity: 8, stockValue: 800 })

    await createPurchaseReturn({
      storeId: store.id, purchaseId: purchase.id,
      lines: [{ productId: product.id, purchaseLineId: purchase.lines[0].lineId, quantity: 1 }],
      idempotencyKey: 'variant-lifecycle-purchase-return',
    })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 7, stockValue: 700 })
    expect(await db.productVariants.get(variant.id)).toMatchObject({ quantity: 7, stockValue: 700 })

    const sale = await createSale({
      storeId: store.id,
      lines: [{ productId: product.id, variantId: variant.id, quantity: 2, unit: 'piece', unitPrice: 150 }],
      cashPaid: 300, creditPaid: 0, idempotencyKey: 'variant-lifecycle-sale',
    })
    expect(sale.lines[0]).toMatchObject({ productId: product.id, variantId: variant.id, quantity: 2 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 5, stockValue: 500 })
    expect(await db.productVariants.get(variant.id)).toMatchObject({ quantity: 5, stockValue: 500 })

    await createSaleReturn({
      storeId: store.id, saleId: sale.id,
      lines: [{ productId: product.id, saleLineId: sale.lines[0].lineId, quantity: 1 }],
      refundMode: 'cash', idempotencyKey: 'variant-lifecycle-sale-return',
    })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 6, stockValue: 600 })
    expect(await db.productVariants.get(variant.id)).toMatchObject({ quantity: 6, stockValue: 600 })

    await recordDamage({
      storeId: store.id, productId: product.id, variantId: variant.id,
      quantity: 1, note: 'تالف اختبار', idempotencyKey: 'variant-lifecycle-damage',
    })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 5, stockValue: 500 })
    expect(await db.productVariants.get(variant.id)).toMatchObject({ quantity: 5, stockValue: 500 })

    const count = await recordStockCount({
      storeId: store.id,
      productId: product.id,
      variantId: variant.id,
      actualQuantity: 4,
      note: 'جرد اختبار',
      idempotencyKey: 'variant-lifecycle-count',
    })
    expect(count).toMatchObject({ productId: product.id, variantId: variant.id, systemQuantity: 5, actualQuantity: 4, difference: -1 })
    expect(await db.products.get(product.id)).toMatchObject({ quantity: 4, stockValue: 400 })
    expect(await db.productVariants.get(variant.id)).toMatchObject({ quantity: 4, stockValue: 400 })

    const movements = await db.stockMovements.where('productId').equals(product.id).toArray()
    expect(movements.filter((movement) => movement.variantId === variant.id).map((movement) => movement.type))
      .toEqual(expect.arrayContaining(['purchase', 'purchase_return', 'sale', 'sale_return', 'damage', 'count']))
  })
})
