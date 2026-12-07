import type { Product, SaleQuantityUnit } from '../../domain/types'

export interface ProductBarcodeMatch {
  product: Product
  unit: SaleQuantityUnit
}

export function findProductBarcodeMatch(
  products: readonly Product[],
  rawCode: string,
): ProductBarcodeMatch | undefined {
  const code = rawCode.trim()
  if (!code) return undefined

  const cartonProduct = products.find(
    (product) => product.unit === 'piece' && product.cartonBarcode?.trim() === code,
  )
  if (cartonProduct) return { product: cartonProduct, unit: 'carton' }

  const unitProduct = products.find(
    (product) =>
      product.unitBarcode?.trim() === code ||
      product.barcode?.trim() === code,
  )
  if (!unitProduct) return undefined
  return {
    product: unitProduct,
    unit: unitProduct.unit === 'gram' ? 'kilogram' : 'piece',
  }
}
