export interface PosSearchableProduct {
  name: string
  barcode?: string
  category?: string
  unitBarcode?: string
  cartonBarcode?: string
  extraField?: string
}

export function filterPosProducts<T extends PosSearchableProduct>(
  products: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return [...products]

  return products.filter((product) =>
    [product.name, product.barcode, product.unitBarcode, product.cartonBarcode, product.category, product.extraField]
      .some((value) => value?.toLocaleLowerCase().includes(needle)),
  )
}

// Build once per catalog snapshot, not on every keystroke. Keep fields
// separate so a query cannot accidentally match across field boundaries.
export function createPosProductSearch<T extends PosSearchableProduct>(products: readonly T[]): (query: string) => T[] {
  const index = products.map(product => ({
    product,
    fields: [product.name, product.barcode, product.unitBarcode, product.cartonBarcode, product.category, product.extraField]
      .filter((value): value is string => Boolean(value)).map(value => value.toLocaleLowerCase()),
  }))
  return query => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return [...products]
    const matches: T[] = []
    for (const { product, fields } of index) {
      for (const value of fields) {
        if (value.includes(needle)) {
          matches.push(product)
          break
        }
      }
    }
    return matches
  }
}

export function createInvoiceId(
  timestamp = Date.now(),
  uniquePart: string = crypto.randomUUID(),
): string {
  return `INV-${timestamp}-${uniquePart.slice(0, 8).toUpperCase()}`
}

export interface PosSaleSignatureInput {
  cart: readonly {
    productId: string
    saleMode: string
    qty: number
    unitPriceYer: number
  }[]
  discount: number
  paid: number
  due: number
  customerId?: string
  wallet: string
}

export function createSaleSubmissionSignature(input: PosSaleSignatureInput): string {
  return JSON.stringify({
    cart: input.cart.map((line) => ({
      productId: line.productId,
      saleMode: line.saleMode,
      qty: line.qty,
      unitPriceYer: line.unitPriceYer,
    })),
    discount: input.discount,
    paid: input.paid,
    due: input.due,
    customerId: input.customerId ?? null,
    wallet: input.wallet,
  })
}

export interface PosStockLine {
  productId: string
  saleMode: 'unit' | 'carton' | 'kg' | 'half_kg' | 'quarter_kg'
  qty: number
  unitsPerCarton: number
}

export function calculateRequiredStockUnits(lines: readonly PosStockLine[]): Map<string, number> {
  const required = new Map<string, number>()
  for (const line of lines) {
    const multiplier = line.saleMode === 'carton'
      ? Math.max(1, line.unitsPerCarton)
      : line.saleMode === 'half_kg'
        ? 0.5
        : line.saleMode === 'quarter_kg'
          ? 0.25
          : 1
    required.set(
      line.productId,
      (required.get(line.productId) ?? 0) + line.qty * multiplier,
    )
  }
  return required
}

export type PosSettlementType = 'نقد' | 'آجل'

export interface CartCheckoutDetails {
  discountInput: number
  settlementType: PosSettlementType
  paidAmountInput: number
  selectedCustomerId: string
  selectedWallet: string
}

export function getCartCheckoutDetails(
  details: readonly CartCheckoutDetails[],
  index: number,
  defaultCustomerId = '',
  defaultWallet = 'نقد كاش',
): CartCheckoutDetails {
  return details[index] ?? {
    discountInput: 0,
    settlementType: 'نقد',
    paidAmountInput: 0,
    selectedCustomerId: defaultCustomerId,
    selectedWallet: defaultWallet,
  }
}

export function updateCartCheckoutDetails(
  details: readonly CartCheckoutDetails[],
  index: number,
  patch: Partial<CartCheckoutDetails>,
  defaultCustomerId = '',
  defaultWallet = 'نقد كاش',
): CartCheckoutDetails[] {
  const next = [...details]
  next[index] = {
    ...getCartCheckoutDetails(details, index, defaultCustomerId, defaultWallet),
    ...patch,
  }
  return next
}

export interface CameraBarcodeGate {
  lastCode: string
  emptyFrames: number
}

export interface CameraBarcodeDecision {
  accepted: boolean
  next: CameraBarcodeGate
}

/**
 * Accept each visible barcode once. Re-arm it only after several empty
 * camera frames, so a barcode held in view cannot add repeated quantities.
 */
export function shouldAcceptCameraBarcode(
  code: string | null | undefined,
  gate: CameraBarcodeGate,
  requiredEmptyFrames = 3,
): CameraBarcodeDecision {
  const cleanCode = code?.trim() ?? ''
  if (!cleanCode) {
    const emptyFrames = gate.emptyFrames + 1
    return {
      accepted: false,
      next: emptyFrames >= Math.max(1, requiredEmptyFrames)
        ? { lastCode: '', emptyFrames: 0 }
        : { ...gate, emptyFrames },
    }
  }

  if (cleanCode === gate.lastCode) {
    return { accepted: false, next: { ...gate, emptyFrames: 0 } }
  }

  return { accepted: true, next: { lastCode: cleanCode, emptyFrames: 0 } }
}

export interface PosCheckoutTotalsInput {
  subtotal: number
  cost: number
  discount: number
  paid: number
  settlementType: PosSettlementType
  allowDiscount: boolean
}

export function calculatePosCheckoutTotals(input: PosCheckoutTotalsInput) {
  const subtotalDisplay = Math.round(input.subtotal)
  const totalCostYer = Math.round(input.cost)
  const effectiveDiscountRaw = input.allowDiscount ? input.discount : 0
  const cleanDiscountDisplay = Math.max(
    0,
    Math.min(subtotalDisplay, Math.round(effectiveDiscountRaw)),
  )
  const totalDisplay = Math.max(0, subtotalDisplay - cleanDiscountDisplay)
  const effectivePaidDisplay =
    input.settlementType === 'نقد'
      ? input.paid > 0
        ? Math.min(totalDisplay, Math.round(input.paid))
        : totalDisplay
      : Math.max(0, Math.min(totalDisplay, Math.round(input.paid)))
  const dueDisplay = Math.max(0, totalDisplay - effectivePaidDisplay)

  return {
    subtotalDisplay,
    cleanDiscountDisplay,
    totalDisplay,
    paidDisplay: effectivePaidDisplay,
    dueDisplay,
    totalCostYer,
    profitYer: totalDisplay - totalCostYer,
  }
}

export interface PosStockAvailability {
  id: string
  stockUnits: number
}

export function findInsufficientStockProduct<T extends PosStockAvailability>(
  products: readonly T[],
  requiredStock: ReadonlyMap<string, number>,
): T | undefined {
  return products.find(
    (product) => (requiredStock.get(product.id) ?? 0) > product.stockUnits,
  )
}
