import type { Product, SaleQuantityUnit } from '../../domain/types'

export interface ProductBarcodeMatch {
  product: Product
  unit: SaleQuantityUnit
}

/** A legacy alias and unit code are one piece match, not two. A carton
 * match, however, must remain distinct so ambiguous old data fails closed. */
export function findProductBarcodeMatches(
  products: readonly Product[],
  rawCode: string,
): ProductBarcodeMatch[] {
  const code = rawCode.trim()
  if (!code) return []
  const matches: ProductBarcodeMatch[] = []
  for (const product of products) {
    if (product.archived) continue
    if (product.unit === 'piece' && product.cartonBarcode?.trim() === code) {
      matches.push({ product, unit: 'carton' })
    }
    if (product.unitBarcode?.trim() === code || product.barcode?.trim() === code) {
      matches.push({ product, unit: product.unit === 'gram' ? 'kilogram' : 'piece' })
    }
  }
  return matches
}

export function findProductBarcodeMatch(
  products: readonly Product[],
  rawCode: string,
): ProductBarcodeMatch | undefined {
  const matches = findProductBarcodeMatches(products, rawCode)
  return matches.length === 1 ? matches[0] : undefined
}
