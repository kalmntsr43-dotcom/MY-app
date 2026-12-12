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
} from './operations'
import type { Product, Store } from './types'

const timestamp = '2026-12-11T09:00:00.000Z'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

function productInput(overrides: Partial<Product> & Pick<Product, 'name' | 'category' | 'unit'>) {
  return {
    name: overrides.name,
    category: overrides.category,
    quantity: 0,
    unit: overrides.unit,
    unitsPerCarton: overrides.unitsPerCarton ?? 1,
    stockValue: 0,
    lastKnownCost: overrides.lastKnownCost ?? 100,
    retailPrice: overrides.retailPrice ?? 200,
    wholesalePrice: overrides.wholesalePrice ?? 180,
    reorderLevel: overrides.reorderLevel ?? 0,
    archived: false,
    barcode: overrides.barcode,
    unitBarcode: overrides.unitBarcode,
    cartonBarcode: overrides.cartonBarcode,
    serialNumber: overrides.serialNumber,
    warranty: overrides.warranty,
    size: overrides.size,
    color: overrides.color,
    attributes: overrides.attributes,
  }
}

describe('قبول كتالوج المنتجات للأنشطة المختلطة', () => {
  it('يحافظ على استقلال مخزون الوزن والكرتون والإلكترونيات والملابس والعطور عبر الشراء والبيع والمرتجعات', async () => {
    const store: Store = {
      id: 'mixed-catalog-acceptance', storeId: 'mixed-catalog-acceptance',
      createdAt: timestamp, updatedAt: timestamp, name: 'متجر مختلط لاختبار الكتالوج',
      activity: 'mixed', role: 'owner', preventNegativeStock: true,
    }
    await db.stores.put(store)

    const weighted = await saveProduct(store.id, productInput({
      name: 'قهوة بالوزن', category: 'مواد غذائية وبقالة', unit: 'gram',
      lastKnownCost: 1200, retailPrice: 1800,
      attributes: { expiryDate: '2027-06-30', origin: 'Yemen' },
    }))
    const carton = await saveProduct(store.id, productInput({
      name: 'منظف بالكرتون', category: 'جملة وتوزيع', unit: 'piece',
      unitsPerCarton: 12, lastKnownCost: 1000, retailPrice: 2000,
      cartonBarcode: 'CLEANER-CARTON-01',
    }))
    const electronics = await saveProduct(store.id, productInput({
      name: 'هاتف ذكي', category: 'جوالات وإلكترونيات', unit: 'piece',
      lastKnownCost: 5000, retailPrice: 8000,
      serialNumber: 'PHONE-SERIAL-01', warranty: '12 شهر',
      attributes: { warrantyProvider: 'ضمان الوكيل', capacity: '256GB' },
    }))
    const clothing = await saveProduct(store.id, productInput({
      name: 'قميص قطني', category: 'ملابس', unit: 'piece',
      lastKnownCost: 1000, retailPrice: 1500,
      attributes: { material: 'cotton' },
    }))
    const perfume = await saveProduct(store.id, productInput({
      name: 'عطر', category: 'عطور وتجميل', unit: 'piece',
      lastKnownCost: 2000, retailPrice: 4000,
      attributes: { volume: '100ml', concentration: 'EDP' },
    }))

    const shirtVariant = await createProductVariant(store.id, {
      productId: clothing.id, size: 'M', color: 'أزرق', barcode: 'SHIRT-M-BLUE',
      attributes: { material: 'cotton', season: 'winter' },
    })
    const perfumeVariant = await createProductVariant(store.id, {
      productId: perfume.id, size: '100ml', color: 'عود', barcode: 'PERFUME-OUD-100',
      attributes: { scent: 'oud', concentration: 'EDP' },
    })

    await openCash({ storeId: store.id, openingBalance: 100_000, idempotencyKey: 'mixed-catalog-opening' })
    const purchase = await createPurchase({
      storeId: store.id,
      lines: [
        { productId: weighted.id, quantity: 2, unit: 'kilogram', unitCost: 1200 },
        { productId: carton.id, quantity: 2, unit: 'carton', unitCost: 1000 },
        { productId: electronics.id, quantity: 2, unit: 'piece', unitCost: 5000 },
        { productId: clothing.id, variantId: shirtVariant.id, quantity: 4, unit: 'piece', unitCost: 1000 },
        { productId: perfume.id, variantId: perfumeVariant.id, quantity: 3, unit: 'piece', unitCost: 2000 },
      ],
      cashPaid: 24_400, creditPaid: 0, idempotencyKey: 'mixed-catalog-purchase',
    })

    expect(await db.products.get(weighted.id)).toMatchObject({ quantity: 2000, stockValue: 2400 })
    expect(await db.products.get(carton.id)).toMatchObject({ quantity: 24, stockValue: 2000 })
    expect(await db.products.get(electronics.id)).toMatchObject({ quantity: 2, stockValue: 10_000, serialNumber: 'PHONE-SERIAL-01', warranty: '12 شهر' })
    expect(await db.products.get(clothing.id)).toMatchObject({ quantity: 4, stockValue: 4000 })
    expect(await db.products.get(perfume.id)).toMatchObject({ quantity: 3, stockValue: 6000 })
    expect(await db.productVariants.get(shirtVariant.id)).toMatchObject({ quantity: 4, stockValue: 4000 })
    expect(await db.productVariants.get(perfumeVariant.id)).toMatchObject({ quantity: 3, stockValue: 6000 })

    const sale = await createSale({
      storeId: store.id,
      lines: [
        { productId: weighted.id, quantity: 500, unit: 'gram', unitPrice: 1 },
        { productId: carton.id, quantity: 1, unit: 'carton', unitPrice: 2000 },
        { productId: electronics.id, quantity: 1, unit: 'piece', unitPrice: 8000 },
        { productId: clothing.id, variantId: shirtVariant.id, quantity: 2, unit: 'piece', unitPrice: 1500 },
        { productId: perfume.id, variantId: perfumeVariant.id, quantity: 1, unit: 'piece', unitPrice: 4000 },
      ],
      cashPaid: 17_500, creditPaid: 0, idempotencyKey: 'mixed-catalog-sale',
    })

    expect(sale.lines).toHaveLength(5)
    expect(sale.lines.find((line) => line.productId === clothing.id)).toMatchObject({ variantId: shirtVariant.id, variantLabelSnapshot: 'M / أزرق / material: cotton / season: winter' })
    expect(sale.lines.find((line) => line.productId === perfume.id)).toMatchObject({ variantId: perfumeVariant.id, variantLabelSnapshot: '100ml / عود / scent: oud / concentration: EDP' })

    const saleReturn = await createSaleReturn({
      storeId: store.id, saleId: sale.id,
      lines: sale.lines.map((line) => ({
        productId: line.productId,
        saleLineId: line.lineId,
        quantity: line.productId === weighted.id ? 250
          : line.productId === carton.id ? 6
            : line.productId === clothing.id ? 1 : 1,
      })),
      refundMode: 'cash', idempotencyKey: 'mixed-catalog-sale-return',
    })
    expect(saleReturn.lines.find((line) => line.productId === clothing.id)).toMatchObject({ variantId: shirtVariant.id })
    expect(saleReturn.lines.find((line) => line.productId === perfume.id)).toMatchObject({ variantId: perfumeVariant.id })

    const purchaseReturn = await createPurchaseReturn({
      storeId: store.id, purchaseId: purchase.id,
      lines: purchase.lines.map((line) => ({
        productId: line.productId,
        purchaseLineId: line.lineId,
        quantity: line.productId === weighted.id ? 250
          : line.productId === carton.id ? 12 : 1,
      })),
      idempotencyKey: 'mixed-catalog-purchase-return',
    })
    expect(purchaseReturn.lines.find((line) => line.productId === clothing.id)).toMatchObject({ variantId: shirtVariant.id })
    expect(purchaseReturn.lines.find((line) => line.productId === perfume.id)).toMatchObject({ variantId: perfumeVariant.id })

    expect(await db.products.get(weighted.id)).toMatchObject({ quantity: 1500, unit: 'gram' })
    expect(await db.products.get(carton.id)).toMatchObject({ quantity: 6, unitsPerCarton: 12 })
    expect(await db.products.get(electronics.id)).toMatchObject({ quantity: 1, serialNumber: 'PHONE-SERIAL-01', warranty: '12 شهر' })
    expect(await db.products.get(clothing.id)).toMatchObject({ quantity: 2 })
    expect(await db.products.get(perfume.id)).toMatchObject({ quantity: 2 })
    expect(await db.productVariants.get(shirtVariant.id)).toMatchObject({ quantity: 2 })
    expect(await db.productVariants.get(perfumeVariant.id)).toMatchObject({ quantity: 2 })

    expect(await db.products.get(weighted.id)).toMatchObject({ attributes: { expiryDate: '2027-06-30', origin: 'Yemen' } })
    expect(await db.products.get(electronics.id)).toMatchObject({ attributes: { warrantyProvider: 'ضمان الوكيل', capacity: '256GB' } })
    expect(await db.productVariants.get(shirtVariant.id)).toMatchObject({ attributes: { material: 'cotton', season: 'winter' } })
    expect(await db.productVariants.get(perfumeVariant.id)).toMatchObject({ attributes: { scent: 'oud', concentration: 'EDP' } })

    const productIds = new Set([weighted.id, carton.id, electronics.id, clothing.id, perfume.id])
    const movements = await db.stockMovements.where('storeId').equals(store.id).toArray()
    expect(movements.every((movement) => productIds.has(movement.productId))).toBe(true)
    expect(movements.filter((movement) => movement.productId === clothing.id).every((movement) => !movement.variantId || movement.variantId === shirtVariant.id)).toBe(true)
    expect(movements.filter((movement) => movement.productId === perfume.id).every((movement) => !movement.variantId || movement.variantId === perfumeVariant.id)).toBe(true)
  })
})

describe('الكتالوج لا يقيّد أنواع البضاعة بنشاط المحل', () => {
  it.each(['grocery','electronics','clothing','perfume','household','wholesale','mixed'] as const)('يحفظ الإكسسوارات والتصنيفات المخصصة في نشاط %s', async activity => {
    const store: Store = {
      id: 'open-catalog-'+activity, storeId: 'open-catalog-'+activity,
      createdAt: timestamp, updatedAt: timestamp, name: 'متجر الاختبار',
      activity, role: 'owner', preventNegativeStock: true,
    }
    await db.stores.put(store)
    const accessory = await saveProduct(store.id, productInput({
      name:'سوار', category:'إكسسوارات', unit:'piece',
      attributes:{ model:'سوار', material:'معدن' },
    }))
    const variant = await createProductVariant(store.id, {
      productId:accessory.id, size:'متوسط', color:'فضي', barcode:'ACCESSORY-'+activity,
      attributes:{ material:'معدن' },
    })
    const custom = await saveProduct(store.id, productInput({
      name:'دفتر مدرسي', category:'قرطاسية', unit:'piece',
    }))
    expect(await db.products.get(accessory.id)).toMatchObject({storeId:store.id,category:'إكسسوارات',attributes:{model:'سوار',material:'معدن'}})
    expect(await db.productVariants.get(variant.id)).toMatchObject({productId:accessory.id,color:'فضي'})
    expect(await db.products.get(custom.id)).toMatchObject({storeId:store.id,category:'قرطاسية'})
  })
})
