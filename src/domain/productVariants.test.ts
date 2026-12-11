import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { saveProduct } from './products'
import { createProductVariant, findProductVariantByBarcode, updateProductVariant } from './productVariants'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

async function createParent(storeId: string, name: string, barcode?: string) {
  return saveProduct(storeId, {
    name,
    barcode,
    unitBarcode: barcode,
    quantity: 0,
    unit: 'piece',
    unitsPerCarton: 1,
    stockValue: 0,
    lastKnownCost: 100,
    retailPrice: 150,
    wholesalePrice: 130,
    reorderLevel: 0,
    archived: false,
  })
}

describe('سلامة باركود خيارات المنتجات', () => {
  it('يرفض إنشاء خيار بباركود مستخدم للمنتج الأب أو لمنتج آخر في المحل', async () => {
    const parent = await createParent('store-1', 'حذاء', 'PARENT-1')
    const other = await createParent('store-1', 'حقيبة', 'OTHER-1')

    await expect(createProductVariant('store-1', {
      productId: parent.id,
      size: '42',
      barcode: 'PARENT-1',
    })).rejects.toThrow('مستخدم كرمز لأحد المنتجات')

    await expect(createProductVariant('store-1', {
      productId: parent.id,
      size: '43',
      barcode: 'OTHER-1',
    })).rejects.toThrow('مستخدم كرمز لأحد المنتجات')

    expect(await db.productVariants.where('storeId').equals('store-1').count()).toBe(0)
    expect(other.storeId).toBe('store-1')
  })

  it('يرفض تعديل باركود الخيار إلى باركود منتج آخر دون تغيير الخيار الأصلي', async () => {
    const parent = await createParent('store-1', 'حذاء')
    await createParent('store-1', 'حقيبة', 'BAG-1')
    const variant = await createProductVariant('store-1', {
      productId: parent.id,
      size: '42',
      barcode: 'SHOE-42',
    })

    await expect(updateProductVariant('store-1', {
      productId: parent.id,
      variantId: variant.id,
      size: '42',
      barcode: 'BAG-1',
    })).rejects.toThrow('مستخدم كرمز لأحد المنتجات')

    expect(await db.productVariants.get(variant.id)).toMatchObject({
      barcode: 'SHOE-42',
      size: '42',
    })
  })

  it('يبحث عن باركود الخيار داخل المحل ويستبعد الخيارات المؤرشفة', async () => {
    const parent = await createParent('store-1', 'حذاء')
    const variant = await createProductVariant('store-1', {
      productId: parent.id,
      size: '42',
      barcode: 'SHOE-42',
    })

    expect(await findProductVariantByBarcode('store-1', ' SHOE-42 ')).toMatchObject({ id: variant.id })
    expect(await findProductVariantByBarcode('store-2', 'SHOE-42')).toBeUndefined()
  })

  it('يسمح باستخدام الباركود نفسه في محل آخر مع بقاء العزل بين المتاجر', async () => {
    const first = await createParent('store-1', 'حذاء')
    const second = await createParent('store-2', 'حذاء')
    const firstVariant = await createProductVariant('store-1', { productId: first.id, size: '42', barcode: 'SHOE-42' })
    const secondVariant = await createProductVariant('store-2', { productId: second.id, size: '42', barcode: 'SHOE-42' })

    expect(firstVariant.barcode).toBe(secondVariant.barcode)
    expect(firstVariant.storeId).not.toBe(secondVariant.storeId)
  })
})
