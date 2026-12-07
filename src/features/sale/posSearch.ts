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
  uniquePart = crypto.randomUUID(),
): string {
  return `INV-${timestamp}-${uniquePart.slice(0, 8).toUpperCase()}`
}
