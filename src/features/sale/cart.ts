import type { Product, ProductVariant, Sale, SaleQuantityUnit } from '../../domain/types'
import { allocateStockCost, calculatePerKilogramLineTotal, normalizeStockQuantity } from '../../domain/quantity'
import { parseIntegerAmount, sumSafeIntegers } from '../../domain/money'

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

/** Convert a whole percentage into the existing integer-rial discount once.
 * The saved command, suspended cart and returned items retain a single amount. */
export function percentageDiscount(subtotal: number, percentage: string): number {
  const value = parseIntegerAmount(percentage)
  if (!Number.isSafeInteger(subtotal) || subtotal < 0 || value < 0 || value > 100) throw new Error('أدخل نسبة خصم صحيحة من 0 إلى 100')
  return Number((BigInt(subtotal) * BigInt(value) + 50n) / 100n)
}

/** Read-only estimate using current stock snapshots. The committed sale lines
 * remain authoritative; never represent unknown cost as zero profit. */
export function estimateCartCost(lines: CartLine[], products: Product[], variants: ProductVariant[]): number | null {
  try {
    const groups = new Map<string, { product: Product; variant?: ProductVariant; quantity: number }>()
    for (const line of lines) {
      const product = products.find(item => item.id === line.product.id && !item.archived)
      if (!product) return null
      const variant = line.variantId ? variants.find(item => item.id === line.variantId && item.productId === product.id && !item.archived) : undefined
      if (line.variantId && !variant) return null
      if (!line.variantId && variants.some(item => item.productId === product.id && !item.archived)) return null
      const key = JSON.stringify([product.id, variant?.id])
      const quantity = unitQuantity(line.quantity, product, line.unit)
      if (!Number.isSafeInteger(quantity) || quantity <= 0) return null
      groups.set(key, { product, variant, quantity: sumSafeIntegers([groups.get(key)?.quantity ?? 0, quantity]) })
    }
    const costs: number[] = []
    for (const { product, variant, quantity } of groups.values()) {
      const stock = variant ?? product
      const reference = variant ? variant.unitCost : product.lastKnownCost
      if (![stock.quantity, stock.stockValue, reference].every(Number.isSafeInteger) || stock.stockValue < 0 || reference < 0) return null
      if (stock.stockValue <= 0 && reference <= 0) return null
      if (stock.quantity <= 0 && stock.stockValue !== 0) return null
      const known = Math.min(Math.max(0, stock.quantity), quantity)
      const referenceCost = (amount: number) => product.unit === 'gram' && !variant ? calculatePerKilogramLineTotal(amount, reference) : amount * reference
      const carried = known > 0 && stock.stockValue > 0 ? allocateStockCost(stock.stockValue, stock.quantity, known) : referenceCost(known)
      costs.push(sumSafeIntegers([carried, referenceCost(quantity - known)]))
    }
    return sumSafeIntegers(costs)
  } catch { return null }
}

export function savedSaleProfit(sale: Sale): number | null {
  if (!sale.lines.length || sale.lines.some(line => line.costKnown !== true)) return null
  try { return sumSafeIntegers([sale.total, -sumSafeIntegers(sale.lines.map(line => line.cost))]) } catch { return null }
}
