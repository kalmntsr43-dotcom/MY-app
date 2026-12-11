// SQL NULL is absence for these optional product fields, not a numeric zero.
const OPTIONAL_PRODUCT_FIELDS = [
  'barcode', 'unitBarcode', 'cartonBarcode', 'category', 'retailPriceHalfKg',
  'retailPriceQuarterKg', 'size', 'color', 'serialNumber', 'warranty', 'attributes',
] as const

export function normalizeProductOptionals<T extends object>(row: T): T {
  const result = { ...row }
  const fields = result as Record<string, unknown>
  for (const field of OPTIONAL_PRODUCT_FIELDS) {
    if (fields[field] === null) fields[field] = undefined
  }
  return result
}
