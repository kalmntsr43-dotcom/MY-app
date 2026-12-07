export interface PosSearchableProduct {
  name: string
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
    [product.name, product.unitBarcode, product.cartonBarcode, product.extraField]
      .some((value) => value?.toLocaleLowerCase().includes(needle)),
  )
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

/**
 * Prevents a camera scanner from adding the same visible barcode on every
 * video frame. The same code becomes eligible again after it has disappeared
 * from the camera view for the configured quiet period.
 */
export function shouldAcceptCameraBarcode(
  code: string,
  previousCode: string,
  lastSeenAt: number,
  now: number,
  quietPeriodMs = 900,
): boolean {
  const cleanCode = code.trim()
  if (!cleanCode) return false
  return cleanCode !== previousCode || now - lastSeenAt >= quietPeriodMs
}
