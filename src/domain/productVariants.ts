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

export async function findProductVariantByBarcode(storeId: EntityId, rawBarcode: string): Promise<ProductVariant | undefined> {
  const barcode = rawBarcode.trim()
  if (!barcode) return undefined
  return db.productVariants.where('storeId').equals(storeId)
    .filter((variant) => !variant.archived && variant.barcode?.trim() === barcode)
    .first()
}

async function assertVariantBarcodeAvailable(storeId: EntityId, barcode: string | undefined, excludingVariantId?: EntityId) {
  if (!barcode) return
  const productConflict = await db.products.where('storeId').equals(storeId).filter((product) =>
    [product.barcode, product.unitBarcode, product.cartonBarcode].some((value) => value?.trim() === barcode)
  ).first()
  if (productConflict) throw new Error('باركود الخيار مستخدم كرمز لأحد المنتجات في هذا المحل')
  const variantConflict = await db.productVariants.where('storeId').equals(storeId).filter((variant) =>
    variant.id !== excludingVariantId && variant.barcode?.trim() === barcode
  ).first()
  if (variantConflict) throw new Error('باركود الخيار مستخدم مسبقاً')
}

export async function listProductVariants(storeId: EntityId, productId: EntityId): Promise<ProductVariant[]> {
  return db.productVariants.where('[storeId+productId]').equals([storeId, productId]).toArray()
    .then((items) => items.filter((item) => !item.archived)
      .sort((a, b) => [a.size, a.color, a.model].filter(Boolean).join(' ').localeCompare([b.size, b.color, b.model].filter(Boolean).join(' '), 'ar')))
}

export async function createProductVariant(storeId: EntityId, input: ProductVariantInput): Promise<ProductVariant> {
  return db.transaction('rw', [db.products, db.productVariants, db.stores, db.syncOutbox], async () => {
    const product = await db.products.get(input.productId)
    if (!product || product.storeId !== storeId || product.archived) throw new Error('المنتج غير موجود أو غير نشط')
    if (product.unit !== 'piece') throw new Error('المتغيرات حالياً مخصصة للأصناف ذات الوحدات المنفصلة مثل الملابس والأحذية والجوالات والعطور')
    const activeVariants = await db.productVariants
      .where('[storeId+productId]').equals([storeId, product.id])
      .filter((variant) => !variant.archived)
      .toArray()
    const variantQuantity = activeVariants.reduce((sum, variant) => sum + variant.quantity, 0)
    const variantStockValue = activeVariants.reduce((sum, variant) => sum + variant.stockValue, 0)
    const hasValidVariantAggregate = activeVariants.length > 0 &&
      activeVariants.every((variant) => Number.isSafeInteger(variant.quantity) &&
        Number.isSafeInteger(variant.stockValue) && variant.stockValue >= 0 &&
        (variant.quantity > 0 || variant.stockValue === 0)) &&
      Number.isSafeInteger(variantQuantity) && Number.isSafeInteger(variantStockValue) &&
      product.quantity === variantQuantity && product.stockValue === variantStockValue
    if (!hasValidVariantAggregate && (activeVariants.length > 0 || product.quantity !== 0 || product.stockValue !== 0)) {
      throw new Error('لا يمكن إضافة خيار جديد لأن رصيد المنتج العام لا يطابق مجموع أرصدة خياراته الحالية. سوِّ المخزون أولاً حتى لا تختلط الأرصدة القديمة.')
    }
    const sku = input.sku?.trim() || undefined
    const barcode = input.barcode?.trim() || undefined
    if (sku && await db.productVariants.where('storeId').equals(storeId).filter((v) => v.sku?.toLowerCase() === sku.toLowerCase()).first()) {
      throw new Error('رمز الخيار مستخدم لهذا المنتج')
    }
    await assertVariantBarcodeAvailable(storeId, barcode)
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

export interface UpdateProductVariantInput extends ProductVariantInput {
  variantId: EntityId
}

export async function updateProductVariant(storeId: EntityId, input: UpdateProductVariantInput): Promise<ProductVariant> {
  return db.transaction('rw', [db.products, db.productVariants, db.stores, db.syncOutbox], async () => {
    const current = await db.productVariants.get(input.variantId)
    if (!current || current.storeId !== storeId || current.productId !== input.productId || current.archived) {
      throw new Error('خيار المنتج غير موجود أو غير نشط')
    }
    const product = await db.products.get(input.productId)
    if (!product || product.storeId !== storeId || product.archived) throw new Error('المنتج المرتبط غير موجود أو غير نشط')
    const sku = input.sku?.trim() || undefined
    const barcode = input.barcode?.trim() || undefined
    const duplicateSku = sku && await db.productVariants.where('storeId').equals(storeId).filter((v) => v.id !== current.id && v.sku?.toLowerCase() === sku.toLowerCase()).first()
    if (duplicateSku) throw new Error('رمز الخيار مستخدم مسبقاً')
    await assertVariantBarcodeAvailable(storeId, barcode, current.id)
    if ([input.retailPrice, input.wholesalePrice, input.reorderLevel].some((n) => n !== undefined && (!Number.isSafeInteger(n) || n < 0))) {
      throw new Error('تحقق من الأسعار وحد التنبيه')
    }
    const next: ProductVariant = {
      ...current,
      sku, barcode,
      size: input.size?.trim() || undefined,
      color: input.color?.trim() || undefined,
      model: input.model?.trim() || undefined,
      attributes: input.attributes ?? {},
      retailPrice: input.retailPrice ?? current.retailPrice,
      wholesalePrice: input.wholesalePrice ?? current.wholesalePrice,
      reorderLevel: input.reorderLevel ?? current.reorderLevel,
      updatedAt: new Date().toISOString(),
    }
    if (!next.size && !next.color && !next.model && Object.keys(next.attributes).length === 0) {
      throw new Error('أدخل خاصية واحدة على الأقل تميز هذا الخيار')
    }
    await db.productVariants.put(next)
    await enqueueSyncEvent({
      storeId, eventType: 'productVariant.updated',
      idempotencyKey: 'product-variant-update:' + next.id + ':' + next.updatedAt,
      payload: { schemaVersion: 1, variant: next, baseVariant: current },
    })
    return next
  })
}

export async function archiveProductVariant(storeId: EntityId, variantId: EntityId): Promise<void> {
  await db.transaction('rw', [db.productVariants, db.stockMovements, db.stores, db.syncOutbox], async () => {
    const variant = await db.productVariants.get(variantId)
    if (!variant || variant.storeId !== storeId || variant.archived) throw new Error('خيار المنتج غير موجود أو مؤرشف')
    if (variant.quantity !== 0 || variant.stockValue !== 0) {
      throw new Error('لا يمكن أرشفة خيار لديه مخزون. صفّر رصيده عبر البيع أو التسوية أولاً.')
    }
    const next = { ...variant, archived: true, updatedAt: new Date().toISOString() }
    await db.productVariants.put(next)
    await enqueueSyncEvent({
      storeId, eventType: 'productVariant.archived',
      idempotencyKey: 'product-variant-archive:' + next.id + ':' + next.updatedAt,
      payload: { schemaVersion: 1, variant: next, baseVariant: variant },
    })
  })
}
