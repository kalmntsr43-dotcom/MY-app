import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../data/db'
import { archiveProduct, importProductCsv, listProducts, previewProductCsv, saveProduct } from './products'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('إدارة المنتجات', () => {
  it('repairs optional null prices already present in an older device record', async () => {
    const product = await saveProduct('store-1', {
      name: 'صنف قديم', quantity: 0, unit: 'piece', unitsPerCarton: 1, stockValue: 0,
      lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
    })
    const legacy = { ...product, retailPriceHalfKg: null as unknown as undefined, retailPriceQuarterKg: 0 }
    await db.products.put(legacy)
    const edited = await saveProduct('store-1', { ...legacy, retailPrice: 160 }, product.id)
    expect(edited.retailPriceHalfKg).toBeUndefined()
    expect(edited.retailPriceQuarterKg).toBe(0)
  })

  it('assigns distinct durable keys to edits made at the same clock instant', async () => {
    const clock = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-12-10T10:00:00.000Z')
    try {
      const product = await saveProduct('store-1', {
        name: 'صنف', quantity: 0, unit: 'piece', unitsPerCarton: 1, stockValue: 0,
        lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 1, archived: false,
      })
      const first = await saveProduct('store-1', { ...product, retailPrice: 160 }, product.id)
      await saveProduct('store-1', { ...first, retailPrice: 170 }, product.id)
      const events = await db.syncOutbox.where('storeId').equals('store-1').toArray()
      expect(events).toHaveLength(3)
      expect(new Set(events.map(event => event.idempotencyKey)).size).toBe(3)
      expect((await db.products.get(product.id))?.retailPrice).toBe(170)
    } finally {
      clock.mockRestore()
    }
  })

  it('يحفظ ويبحث ويؤرشف منتجًا معزولًا للمحل', async () => {
    const product = await saveProduct('store-1', {
      name: 'شاحن',
      barcode: '123',
      category: 'إلكترونيات',
      quantity: 0,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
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

  it('يسجل إنشاء المنتج وتعديله وأرشفته في الطابور المحلي', async () => {
    const product = await saveProduct('store-1', {
      name: 'شاحن',
      quantity: 0,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 100,
      retailPrice: 150,
      wholesalePrice: 130,
      reorderLevel: 1,
      archived: false,
    })
    let events = await db.syncOutbox.where('storeId').equals('store-1').toArray()
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      eventType: 'product.created',
      payload: {
        schemaVersion: 1,
        baseProduct: null,
        product: { id: product.id, name: 'شاحن', quantity: 0 },
      },
    })

    const updated = await saveProduct('store-1', { ...product, retailPrice: 175 }, product.id)
    await archiveProduct('store-1', product.id)
    events = await db.syncOutbox.where('storeId').equals('store-1').toArray()
    const eventByType = new Map(events.map((event) => [event.eventType, event]))
    expect([...eventByType.keys()].sort()).toEqual([
      'product.archived', 'product.created', 'product.updated',
    ])
    expect(eventByType.get('product.updated')?.payload).toMatchObject({
      product: { id: updated.id, retailPrice: 175 },
      baseProduct: { id: product.id, retailPrice: 150, archived: false },
    })
    expect(eventByType.get('product.archived')?.payload).toMatchObject({
      product: { id: product.id, archived: true },
      baseProduct: { id: product.id, retailPrice: 175, archived: false },
    })
  })

  it('يتراجع عن إنشاء المنتج وحركة المخزون إذا تعذر تسجيل حدث المزامنة', async () => {
    const add = vi.spyOn(db.syncOutbox, 'add').mockRejectedValueOnce(new Error('queue_failed'))
    await expect(saveProduct('store-1', {
      name: 'صنف تجريبي',
      quantity: 5,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 100,
      retailPrice: 150,
      wholesalePrice: 130,
      reorderLevel: 0,
      archived: false,
    })).rejects.toThrow('queue_failed')
    expect(await db.products.where('storeId').equals('store-1').count()).toBe(0)
    expect(await db.stockMovements.where('storeId').equals('store-1').count()).toBe(0)
    add.mockRestore()
  })

  it('يعرض أخطاء CSV ولا يحفظ شيئًا عند وجود خطأ', async () => {
    const preview = previewProductCsv('الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف\nسكر,10,100,150,130,111,مواد غذائية\nشاي,خطأ,200,250,220,112,مشروبات')
    expect(preview).toHaveLength(2)
    expect(preview[1].error).toBe('تنسيق رقم غير صحيح')
    await expect(importProductCsv('store-1', 'الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف\nسكر,خطأ,100,150,130,111,مواد غذائية'))
      .rejects.toThrow('يوجد أخطاء')
  })

  it('يقرأ الفواصل وعلامات الاقتباس داخل حقول CSV', () => {
    const preview = previewProductCsv(
      'الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف\n"شاي ""فاخر"", كبير",١,١٠٠,١٥٠,١٣٠,111,"مشروبات، ساخنة"',
    )
    expect(preview).toHaveLength(1)
    expect(preview[0]).toMatchObject({
      name: 'شاي "فاخر", كبير',
      category: 'مشروبات، ساخنة',
      quantity: 1,
    })
  })

  it('يرفض ملف CSV بعلامات اقتباس غير مكتملة', () => {
    expect(() => previewProductCsv('"اسم غير مكتمل,10,100')).toThrow('علامات الاقتباس')
  })

  it('يرفض استيراد ملف CSV فارغ', async () => {
    await expect(importProductCsv('store-1', '  \n , , \n')).rejects.toThrow('لا يحتوي على منتجات')
    expect(await db.products.where('storeId').equals('store-1').count()).toBe(0)
  })

  it('يستورد الصفوف الصحيحة ويحافظ على الأرقام العربية', async () => {
    const count = await importProductCsv('store-1',
      'الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف\nسكر,١٠,١٠٠,١٥٠,١٣٠,111,مواد غذائية')
    expect(count).toBe(1)
    const product = await db.products.where('storeId').equals('store-1').first()
    expect(product).toMatchObject({ name: 'سكر', quantity: 10, lastKnownCost: 100, retailPrice: 150 })
  })
  it('يسجل الرصيد الافتتاحي بحركة مخزون عند إنشاء منتج بكمية', async () => {
    const product = await saveProduct('store-1', {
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

    const movements = await db.stockMovements.where('productId').equals(product.id).toArray()
    expect(product.stockValue).toBe(1000)
    expect(movements).toHaveLength(1)
    expect(movements[0]).toMatchObject({
      type: 'opening',
      quantityChange: 10,
      costImpact: 1000,
      referenceId: product.id,
    })
  })

  it('يحافظ على تقييم المخزون ويمنع تغيير كميته أو وحدته من شاشة بيانات المنتج', async () => {
    const product = await saveProduct('store-1', {
      name: 'بن',
      quantity: 2000,
      unit: 'gram',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 1200,
      retailPrice: 1500,
      wholesalePrice: 1300,
      reorderLevel: 100,
      archived: false,
    })

    await expect(saveProduct('store-1', {
      ...product,
      quantity: 1500,
    }, product.id)).rejects.toThrow('لا تعدل المخزون')

    await expect(saveProduct('store-1', {
      ...product,
      unit: 'piece',
    }, product.id)).rejects.toThrow('لا يمكن تغيير وحدة تخزين الصنف')

    const updated = await saveProduct('store-1', {
      ...product,
      lastKnownCost: 1400,
      retailPrice: 1600,
    }, product.id)
    expect(updated.quantity).toBe(2000)
    expect(updated.stockValue).toBe(2400)
    expect(updated.lastKnownCost).toBe(1400)
  })

  it('يتراجع عن استيراد CSV بالكامل عند تكرار الباركود بين صفوف الملف', async () => {
    const csv = `الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف
سكر,10,100,150,130,111,مواد غذائية
شاي,5,200,250,220,111,مشروبات`
    expect(previewProductCsv(csv)).toHaveLength(2)
    await expect(importProductCsv('store-1', csv)).rejects.toThrow('الباركود مستخدم')
    expect(await db.products.where('storeId').equals('store-1').count()).toBe(0)
    expect(await db.stockMovements.where('storeId').equals('store-1').count()).toBe(0)
  })


  it('يرفض باركود المنتج إذا كان مستخدماً لأحد متغيرات المنتجات في المحل نفسه', async () => {
    const parent = await saveProduct('store-1', {
      name: 'حذاء',
      quantity: 0,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 100,
      retailPrice: 500,
      wholesalePrice: 450,
      reorderLevel: 0,
      archived: false,
    })
    const { createProductVariant } = await import('./productVariants')
    await createProductVariant('store-1', { productId: parent.id, size: '42', barcode: 'SHOE-42' })
    await expect(saveProduct('store-1', {
      name: 'منتج آخر',
      barcode: 'SHOE-42',
      unitBarcode: 'SHOE-42',
      quantity: 0,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 100,
      retailPrice: 150,
      wholesalePrice: 130,
      reorderLevel: 0,
      archived: false,
    })).rejects.toThrow('خيارات المنتجات')
    expect(await db.products.where('storeId').equals('store-1').count()).toBe(1)
  })

  it('يحفظ باركود الحبة والكرتون بشكل منفصل ويمنع تكرارهما بين المنتجات', async () => {
    const base = {
      name: 'ماء',
      quantity: 24,
      unit: 'piece' as const,
      unitsPerCarton: 12,
      stockValue: 2400,
      lastKnownCost: 100,
      retailPrice: 150,
      wholesalePrice: 130,
      reorderLevel: 2,
      archived: false,
    }
    const saved = await saveProduct('store-1', {
      ...base,
      barcode: 'UNIT-1',
      unitBarcode: 'UNIT-1',
      cartonBarcode: 'CARTON-1',
    })
    expect(saved).toMatchObject({ barcode: 'UNIT-1', unitBarcode: 'UNIT-1', cartonBarcode: 'CARTON-1' })

    await expect(saveProduct('store-1', {
      ...base,
      name: 'ماء آخر',
      barcode: 'OTHER-UNIT',
      unitBarcode: 'OTHER-UNIT',
      cartonBarcode: 'CARTON-1',
    })).rejects.toThrow('مستخدم لصنف آخر')

    await expect(saveProduct('store-1', {
      ...base,
      name: 'صنف باركوده مكرر داخلياً',
      barcode: 'SAME',
      unitBarcode: 'SAME',
      cartonBarcode: 'SAME',
    })).rejects.toThrow('يجب أن يكونا مختلفين')
  })
  it('يمنع أرشفة المنتج الأب ما دامت له خيارات نشطة حتى لا يختفي مخزونها من البيع', async () => {
    const product = await saveProduct('store-1', {
      name: 'حذاء',
      quantity: 0,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 0,
      lastKnownCost: 100,
      retailPrice: 500,
      wholesalePrice: 450,
      reorderLevel: 0,
      archived: false,
    })
    const { createProductVariant } = await import('./productVariants')
    const variant = await createProductVariant('store-1', { productId: product.id, size: '42' })

    await expect(archiveProduct('store-1', product.id)).rejects.toThrow('أرشف خيارات المنتج أولاً')
    expect((await db.products.get(product.id))?.archived).toBe(false)
    expect((await db.productVariants.get(variant.id))?.archived).toBe(false)
  })

  it('يمنع أرشفة منتج عادي ما زال لديه مخزون متاح', async () => {
    const product = await saveProduct('store-1', {
      name: 'شاحن بمخزون',
      quantity: 3,
      unit: 'piece',
      unitsPerCarton: 1,
      stockValue: 1500,
      lastKnownCost: 500,
      retailPrice: 700,
      wholesalePrice: 650,
      reorderLevel: 1,
      archived: false,
    })

    await expect(archiveProduct('store-1', product.id)).rejects.toThrow('لديه مخزون')
    expect((await db.products.get(product.id))?.archived).toBe(false)
    expect((await db.products.get(product.id))?.quantity).toBe(3)
  })

})
describe('INV04 opening stock and barcode integrity',()=>{
  const input={name:'fixture',quantity:3,unit:'piece' as const,unitsPerCarton:12,stockValue:300,lastKnownCost:100,retailPrice:150,wholesalePrice:130,reorderLevel:1,archived:false}
  it('rejects an opening balance in the closed Aden ledger prefix without any partial writes',async()=>{
    const stamp='2026-12-10T10:00:00.000Z'
    const clock=vi.spyOn(Date.prototype,'toISOString').mockReturnValue(stamp)
    try {
      await db.dayCloses.put({id:'close',storeId:'store-1',createdAt:stamp,updatedAt:stamp,dateKey:'2026-12-11',expectedCash:0,actualCash:0,difference:0,idempotencyKey:'inv04-close'})
      await expect(saveProduct('store-1',input)).rejects.toThrow('تم إقفال هذا اليوم')
      expect(await db.products.count()).toBe(0)
      expect(await db.stockMovements.count()).toBe(0)
      expect(await db.syncOutbox.count()).toBe(0)
      const csv='الاسم,الكمية,التكلفة,سعر التجزئة,سعر الجملة,الباركود,التصنيف\nzero,0,100,150,130,111,food\npositive,2,100,150,130,112,food'
      await expect(importProductCsv('store-1',csv)).rejects.toThrow('تم إقفال هذا اليوم')
      expect(await db.products.count()).toBe(0)
      expect(await db.syncOutbox.count()).toBe(0)
      expect((await saveProduct('store-1',{...input,quantity:0})).quantity).toBe(0)
      expect((await saveProduct('store-2',input)).quantity).toBe(3)
    } finally { clock.mockRestore() }
  })
  it('rejects either unit alias as a carton code and trims old stored barcodes before checking uniqueness',async()=>{
    await expect(saveProduct('store-1',{...input,barcode:' C1 ',unitBarcode:'U1',cartonBarcode:'C1'})).rejects.toThrow('يجب أن يكونا مختلفين')
    const existing=await saveProduct('store-1',{...input,barcode:'U1',unitBarcode:'U1',cartonBarcode:'C1'})
    await db.products.update(existing.id,{barcode:' U1 ',unitBarcode:' U1 '})
    await expect(saveProduct('store-1',{...input,barcode:'U1'})).rejects.toThrow('الباركود مستخدم')
    expect(await db.products.count()).toBe(1)
    expect(await db.stockMovements.count()).toBe(1)
    expect(await db.syncOutbox.count()).toBe(1)
  })
})
