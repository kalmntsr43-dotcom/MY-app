import type { Product, ProductVariant } from '../../domain/types'

export interface ProductInventorySummary {
  quantity: number
  stockValue: number
  variantCount: number
  lowStockVariantCount: number
  isLowStock: boolean
}

export interface InventorySummary {
  totalStockValue: number
  lowStockProductCount: number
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
  let lowStockProductCount = 0

  for (const product of products) {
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

    const isLowStock = productVariants.length > 0
      ? lowStockVariantCount > 0
      : product.quantity <= product.reorderLevel

    if (isLowStock) lowStockProductCount += 1
    totalStockValue = addSafe(totalStockValue, stockValue, 'إجمالي قيمة المخزون')
    byProductId.set(product.id, {
      quantity,
      stockValue,
      variantCount: productVariants.length,
      lowStockVariantCount,
      isLowStock,
    })
  }

  return { totalStockValue, lowStockProductCount, byProductId }
}
