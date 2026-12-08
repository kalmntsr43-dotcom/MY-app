import type { Product, SaleQuantityUnit } from '../../domain/types'
import { normalizeStockQuantity } from '../../domain/quantity'

export interface CartLine {
  product: Product
  variantId?: string
  variantLabel?: string
  quantity: number
  unit: SaleQuantityUnit
  unitPrice: number
}

export function unitQuantity(quantity: number, product: Product, unit: SaleQuantityUnit): number {
  return normalizeStockQuantity(quantity, unit, product.unit, product.unitsPerCarton)
}

export function cartSubtotal(lines: CartLine[], discount: number): number {
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
  return Math.max(0, subtotal - discount)
}

export function cartGrossSubtotal(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
}
