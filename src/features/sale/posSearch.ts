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
