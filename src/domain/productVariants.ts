import { db } from '../data/db'
import { enqueueSyncEvent } from '../data/syncOutbox'
import type { EntityId, ProductVariant } from './types'

export interface ProductVariantInput {
  productId: EntityId
  sku?: string
  barcode?: string
  size?: string
  color?: string
  model?: string
  attributes?: Record<string, unknown>
  retailPrice?: number
  wholesalePrice?: number
  reorderLevel?: number
}

export async function listProductVariants(storeId: EntityId, productId: EntityId): Promise<ProductVariant[]> {
  return db.productVariants.where('[storeId+productId]').equals([storeId, productId]).toArray()
    .then((items) => items.filter((item) => !item.archived)
      .sort((a, b) => [a.size, a.color, a.model].filter(Boolean).join(' ').localeCompare([b.size, b.color, b.model].filter(Boolean).join(' '), 'ar')))
}

export async function createProductVariant(storeId: EntityId, input: ProductVariantInput): Promise<ProductVariant> {
  return db.transaction('rw', [db.products, db.productVariants, db.syncOutbox], async () => {
    const product = await db.products.get(input.productId)
    if (!product || product.storeId !== storeId || product.archived) throw new Error('المنتج غير موجود أو غير نشط')
    if (product.unit !== 'piece') throw new Error('المتغيرات حالياً مخصصة للأصناف ذات الوحدات المنفصلة مثل الملابس والأحذية والجوالات والعطور')
    if (product.quantity !== 0 || product.stockValue !== 0) {
      throw new Error('قبل تفعيل المقاسات والخيارات، يجب أن يكون مخزون المنتج العام صفراً. سجّل المخزون الجديد عبر فاتورة شراء لكل خيار حتى لا تختلط الأرصدة القديمة.')
    }
    const sku = input.sku?.trim() || undefined
    const barcode = input.barcode?.trim() || undefined
    if (sku && await db.productVariants.where('storeId').equals(storeId).filter((v) => v.sku?.toLowerCase() === sku.toLowerCase()).first()) {
      throw new Error('رمز الخيار مستخدم لهذا المنتج')
    }
    if (barcode && await db.productVariants.where('storeId').equals(storeId).filter((v) => v.barcode === barcode).first()) {
      throw new Error('باركود الخيار مستخدم مسبقاً')
    }
    if ([input.retailPrice, input.wholesalePrice, input.reorderLevel].some((n) => n !== undefined && (!Number.isSafeInteger(n) || n < 0))) {
      throw new Error('تحقق من الأسعار وحد التنبيه')
    }
    const timestamp = new Date().toISOString()
    const variant: ProductVariant = {
      id: crypto.randomUUID(), storeId, productId: product.id,
      sku, barcode, size: input.size?.trim() || undefined, color: input.color?.trim() || undefined,
      model: input.model?.trim() || undefined, attributes: input.attributes ?? {},
      quantity: 0, stockValue: 0, unitCost: 0,
      retailPrice: input.retailPrice ?? product.retailPrice,
      wholesalePrice: input.wholesalePrice ?? product.wholesalePrice,
      reorderLevel: input.reorderLevel ?? product.reorderLevel,
      archived: false, createdAt: timestamp, updatedAt: timestamp,
    }
    if (!variant.size && !variant.color && !variant.model && Object.keys(variant.attributes).length === 0) {
      throw new Error('أدخل مقاساً أو لوناً أو موديلًا أو خاصية تميز هذا الخيار')
    }
    await db.productVariants.put(variant)
    await enqueueSyncEvent({
      storeId, eventType: 'productVariant.created', idempotencyKey: 'product-variant:' + variant.id,
      payload: { schemaVersion: 1, variant, product },
    })
    return variant
  })
}
