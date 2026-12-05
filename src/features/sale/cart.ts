import type { Product } from '../../domain/types'

export interface CartLine {
  product: Product
  quantity: number
  unit: Product['unit']
  unitPrice: number
}

export function unitQuantity(quantity: number, product: Product, unit: Product['unit']): number {
  if (unit === product.unit) return quantity
  if (unit === 'carton') return quantity * product.conversionFactor
  if (unit === 'kilogram' && product.unit === 'gram') return quantity * 1000
  return quantity
}

export function cartSubtotal(lines: CartLine[], discount: number): number {
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
  return Math.max(0, subtotal - discount)
}

export function cartGrossSubtotal(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
}
