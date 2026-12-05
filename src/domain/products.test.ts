import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { archiveProduct, importProductCsv, listProducts, previewProductCsv, saveProduct } from './products'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('إدارة المنتجات', () => {
  it('يحفظ ويبحث ويؤرشف منتجًا معزولًا للمحل', async () => {
    const product = await saveProduct('store-1', {
      name: 'شاحن',
      barcode: '123',
      category: 'إلكترونيات',
      quantity: 10,
      unit: 'piece',
      conversionFactor: 1,
      stockValue: 5000,
      lastKnownCost: 500,
      retailPrice: 700,
      wholesalePrice: 650,
      reorderLevel: 2,
      archived: false,
    })
    expect(product.storeId).toBe('store-1')
    await archiveProduct('store-1', product.id)
    expect(await listProducts('store-1')).toHaveLength(0)
    expect(await listProducts('store-1', true)).toHaveLength(1)
  })

  it('يعرض أخطاء CSV ولا يحفظ شيئًا عند وجود خطأ', async () => {
    const preview = previewProductCsv('الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف\nسكر,10,100,150,130,111,مواد غذائية\nشاي,خطأ,200,250,220,112,مشروبات')
    expect(preview).toHaveLength(2)
    expect(preview[1].error).toBe('تنسيق رقم غير صحيح')
    await expect(importProductCsv('store-1', 'الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف\nسكر,خطأ,100,150,130,111,مواد غذائية'))
      .rejects.toThrow('يوجد أخطاء')
  })

  it('يستورد الصفوف الصحيحة ويحافظ على الأرقام العربية', async () => {
    const count = await importProductCsv('store-1',
      'الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف\nسكر,١٠,١٠٠,١٥٠,١٣٠,111,مواد غذائية')
    expect(count).toBe(1)
    const product = await db.products.where('storeId').equals('store-1').first()
    expect(product).toMatchObject({ name: 'سكر', quantity: 10, lastKnownCost: 100, retailPrice: 150 })
  })
})
