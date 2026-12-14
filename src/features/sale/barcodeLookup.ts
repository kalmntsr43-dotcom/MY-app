import type { Product, ProductVariant, SaleQuantityUnit } from '../../domain/types'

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

/** Index an immutable catalog snapshot once for repeated scanner reads.
 * Preserve every ambiguous match, its order, and unit/legacy alias deduplication. */
export function createProductBarcodeLookup(products: readonly Product[]): (rawCode: string) => ProductBarcodeMatch[] {
  const index = new Map<string, ProductBarcodeMatch[]>()
  function add(code: string | undefined, match: ProductBarcodeMatch) {
    if (!code) return
    const matches = index.get(code)
    if (matches) matches.push(match)
    else index.set(code, [match])
  }
  for (const product of products) {
    if (product.archived) continue
    if (product.unit === 'piece') add(product.cartonBarcode?.trim(), { product, unit: 'carton' })
    const unitCode = product.unitBarcode?.trim()
    const legacyCode = product.barcode?.trim()
    const match: ProductBarcodeMatch = { product, unit: product.unit === 'gram' ? 'kilogram' : 'piece' }
    add(unitCode, match)
    if (legacyCode !== unitCode) add(legacyCode, match)
  }
  return rawCode => (index.get(rawCode.trim()) ?? []).map(match => ({ ...match }))
}

/** Keep variant collisions intact, including variants with a missing parent,
 * so the existing scanner ambiguity guard can still reject ambiguous codes. */
export function createVariantBarcodeLookup(variants: readonly ProductVariant[]): (rawCode: string) => readonly ProductVariant[] {
  const index = new Map<string, ProductVariant[]>()
  for (const variant of variants) {
    const code = variant.barcode?.trim()
    if (variant.archived || !code) continue
    const matches = index.get(code)
    if (matches) matches.push(variant)
    else index.set(code, [variant])
  }
  return rawCode => [...(index.get(rawCode.trim()) ?? [])]
}

export function findProductBarcodeMatch(
  products: readonly Product[],
  rawCode: string,
): ProductBarcodeMatch | undefined {
  const matches = findProductBarcodeMatches(products, rawCode)
  return matches.length === 1 ? matches[0] : undefined
}
