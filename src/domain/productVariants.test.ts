import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { saveProduct } from './products'
import { archiveProductVariant, createProductVariant, findProductVariantByBarcode, listProductVariants, updateProductVariant } from './productVariants'
import { archiveProduct, listProducts } from './products'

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
  it('يسمح بإضافة خيار جديد بعد بدء حركة المنتج عندما يطابق رصيد الأب مجموع الخيارات الحالية', async () => {
    const parent = await createParent('store-1', 'حذاء')
    const first = await createProductVariant('store-1', { productId: parent.id, size: '42' })
    await db.productVariants.put({ ...first, quantity: 5, stockValue: 500, unitCost: 100 })
    await db.products.update(parent.id, { quantity: 5, stockValue: 500 })

    const second = await createProductVariant('store-1', { productId: parent.id, size: '43' })

    expect(second).toMatchObject({ productId: parent.id, size: '43', quantity: 0, stockValue: 0 })
    expect(await db.products.get(parent.id)).toMatchObject({ quantity: 5, stockValue: 500 })
    expect(await db.productVariants.get(first.id)).toMatchObject({ quantity: 5, stockValue: 500 })
  })

  it('يرفض إضافة خيار إذا لم يطابق رصيد المنتج الإجمالي مجموع الخيارات النشطة', async () => {
    const parent = await createParent('store-1', 'حذاء')
    const first = await createProductVariant('store-1', { productId: parent.id, size: '42' })
    await db.productVariants.update(first.id, { quantity: 5, stockValue: 500 })
    await db.products.update(parent.id, { quantity: 6, stockValue: 600 })

    await expect(createProductVariant('store-1', { productId: parent.id, size: '43' }))
      .rejects.toThrow('لا يطابق مجموع أرصدة خياراته')
    expect(await db.productVariants.where('productId').equals(parent.id).count()).toBe(1)
  })

  it('يرفض إضافة خيارات إلى منتج ذي مخزون عام قديم لا توجد له خيارات مطابقة', async () => {
    const parent = await createParent('store-1', 'حذاء')
    await db.products.update(parent.id, { quantity: 3, stockValue: 300 })

    await expect(createProductVariant('store-1', { productId: parent.id, size: '42' }))
      .rejects.toThrow('لا يطابق مجموع أرصدة خياراته')
  })

  it('يرفض إضافة خيار عندما توجد أرصدة خيارات غير منعكسة في رصيد المنتج الأب حتى لو كان رصيد الأب صفراً', async () => {
    const parent = await createParent('store-1', 'حذاء')
    const first = await createProductVariant('store-1', { productId: parent.id, size: '42' })
    await db.productVariants.update(first.id, { quantity: 5, stockValue: 500, unitCost: 100 })

    await expect(createProductVariant('store-1', { productId: parent.id, size: '43' }))
      .rejects.toThrow('لا يطابق مجموع أرصدة خياراته')
    expect(await db.productVariants.where('productId').equals(parent.id).count()).toBe(1)
  })

  it('يرفض أرشفة خيار ما زال لديه كمية أو قيمة مخزون ويحافظ على بياناته', async () => {
    const parent = await createParent('store-1', 'حذاء')
    const variant = await createProductVariant('store-1', { productId: parent.id, size: '42', barcode: 'SHOE-42' })
    await db.productVariants.update(variant.id, { quantity: 2, stockValue: 200, unitCost: 100 })
    await db.products.update(parent.id, { quantity: 2, stockValue: 200 })

    await expect(archiveProductVariant('store-1', variant.id))
      .rejects.toThrow('لا يمكن أرشفة خيار لديه مخزون')
    expect(await db.productVariants.get(variant.id)).toMatchObject({
      archived: false, quantity: 2, stockValue: 200, barcode: 'SHOE-42',
    })
    expect(await findProductVariantByBarcode('store-1', 'SHOE-42')).toMatchObject({ id: variant.id })
  })

  it('يتيح أرشفة الخيار الصفري ثم المنتج الأب دون حذف السجل أو إظهاره في القوائم النشطة', async () => {
    const parent = await createParent('store-1', 'حذاء')
    const variant = await createProductVariant('store-1', { productId: parent.id, size: '42', barcode: 'SHOE-42' })

    await archiveProductVariant('store-1', variant.id)

    expect(await db.productVariants.get(variant.id)).toMatchObject({ archived: true, quantity: 0, stockValue: 0 })
    expect(await listProductVariants('store-1', parent.id)).toHaveLength(0)
    expect(await findProductVariantByBarcode('store-1', 'SHOE-42')).toBeUndefined()
    await expect(archiveProduct('store-1', parent.id)).resolves.toBeUndefined()
    expect(await listProducts('store-1')).toHaveLength(0)
    expect(await listProducts('store-1', true)).toMatchObject([{ id: parent.id, archived: true }])
    expect(await db.productVariants.get(variant.id)).toMatchObject({ id: variant.id, archived: true })
    const events = await db.syncOutbox.where('storeId').equals('store-1').toArray()
    expect(events.map((event) => event.eventType)).toEqual(expect.arrayContaining([
      'productVariant.archived', 'product.archived',
    ]))
  })

})