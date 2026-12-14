import type { Product, ProductVariant } from '../../domain/types'

type StockProduct = Pick<Product, 'id' | 'archived' | 'quantity' | 'reorderLevel'>
type StockVariant = Pick<ProductVariant, 'productId' | 'archived' | 'quantity' | 'reorderLevel'>

export function summarizeCatalogStock(products: StockProduct[], variants: StockVariant[]) {
  const active = products.filter(product => !product.archived)
  const activeVariants = variants.filter(variant => !variant.archived)
  const variantParents = new Set(activeVariants.map(variant => variant.productId))
  const lowVariantParents = new Set(activeVariants.filter(variant => variant.quantity <= variant.reorderLevel).map(variant => variant.productId))
  // A deficit in one option does not consume physical units of another option.
  const availableVariantParents = new Set(activeVariants.filter(variant => variant.quantity > 0).map(variant => variant.productId))
  const outIds = new Set(active.filter(product => variantParents.has(product.id) ? !availableVariantParents.has(product.id) : product.quantity <= 0).map(product => product.id))
  const lowIds = new Set(active.filter(product => !outIds.has(product.id) && (variantParents.has(product.id) ? lowVariantParents.has(product.id) : product.quantity <= product.reorderLevel)).map(product => product.id))
  return { lowIds, outIds, active: active.length, low: lowIds.size, out: outIds.size, archived: products.length - active.length }
}

export interface ProductInventorySummary {
  quantity: number
  stockValue: number
  variantCount: number
  lowStockVariantCount: number
  isLowStock: boolean
  isOutOfStock: boolean
}

export interface InventorySummary {
  totalStockValue: number
  lowStockProductCount: number
  outOfStockProductCount: number
  attentionProductCount: number
  byProductId: Map<string, ProductInventorySummary>
}

function addSafe(left: number, right: number, label: string): number {
  const result = left + right
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) || !Number.isSafeInteger(result)) {
    throw new Error(`قيمة ${label} تتجاوز الحد الحسابي الآمن`)
  }
  return result
}

/** Combines parent-product balances with active sellable variant balances exactly once. */
export function buildInventorySummary(products: Product[], variants: ProductVariant[]): InventorySummary {
  const activeByProduct = new Map<string, ProductVariant[]>()
  for (const variant of variants) {
    if (variant.archived) continue
    const group = activeByProduct.get(variant.productId) ?? []
    group.push(variant)
    activeByProduct.set(variant.productId, group)
  }

  const byProductId = new Map<string, ProductInventorySummary>()
  let totalStockValue = 0
  const catalog = summarizeCatalogStock(products, variants)

  for (const product of products) {
    if (product.archived) continue
    const productVariants = activeByProduct.get(product.id) ?? []
    // Parent product quantity/value are maintained as the aggregate projection
    // by purchase, sale, return and damage transactions. Adding variant balances
    // here would double-count the same stock.
    const quantity = product.quantity
    const stockValue = product.stockValue
    let lowStockVariantCount = 0

    for (const variant of productVariants) {
      if (variant.quantity <= variant.reorderLevel) lowStockVariantCount += 1
    }

    const isLowStock = catalog.lowIds.has(product.id)
    const isOutOfStock = catalog.outIds.has(product.id)
    totalStockValue = addSafe(totalStockValue, stockValue, 'إجمالي قيمة المخزون')
    byProductId.set(product.id, {
      quantity,
      stockValue,
      variantCount: productVariants.length,
      lowStockVariantCount,
      isLowStock,
      isOutOfStock,
    })
  }

  return { totalStockValue, lowStockProductCount: catalog.low, outOfStockProductCount: catalog.out, attentionProductCount: catalog.low + catalog.out, byProductId }
}

/** Presentation grouping; same labels and insertion order, one pass instead of one filter per category. */
export function groupInventoryCategories(products: readonly Pick<Product, 'category'>[]) {
  const counts = new Map<string, number>()
  for (const product of products) {
    const name = product.category?.trim() || 'غير مصنف'
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return Array.from(counts, ([name, count]) => ({ name, count }))
}
