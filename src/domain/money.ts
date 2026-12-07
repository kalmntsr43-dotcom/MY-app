export function arabicDigitsToEnglish(value: string): string {
  const arabic = '٠١٢٣٤٥٦٧٨٩'
  const eastern = '۰۱۲۳۴۵۶۷۸۹'
  return Array.from(value, (char) => {
    const arabicIndex = arabic.indexOf(char)
    if (arabicIndex >= 0) return String(arabicIndex)
    const easternIndex = eastern.indexOf(char)
    return easternIndex >= 0 ? String(easternIndex) : char
  }).join('')
}

export function parseIntegerAmount(value: string | number): number {
  const normalized = typeof value === 'number' ? String(value) : arabicDigitsToEnglish(value).trim()
  if (!/^[-]?\d+$/.test(normalized)) throw new Error('يرجى إدخال مبلغ صحيح بالأرقام')
  const amount = Number(normalized)
  if (!Number.isSafeInteger(amount)) throw new Error('المبلغ خارج نطاق الأرقام المدعومة')
  return amount
}

export function proportionalAllocation(total: number, weights: number[]): number[] {
  if (
    !Number.isSafeInteger(total) ||
    total < 0 ||
    weights.length === 0 ||
    weights.some((weight) => !Number.isSafeInteger(weight) || weight < 0)
  ) {
    throw new Error('تعذر توزيع المبلغ')
  }

  const weightTotal = weights.reduce((sum, weight) => sum + BigInt(weight), 0n)
  if (weightTotal === 0n) return weights.map(() => 0)

  const allocations = weights.map((weight, index) =>
    index === weights.length - 1
      ? 0
      : Number((BigInt(total) * BigInt(weight)) / weightTotal),
  )
  const allocated = allocations.reduce((sum, amount) => sum + BigInt(amount), 0n)
  allocations[allocations.length - 1] = Number(BigInt(total) - allocated)
  return allocations
}


/** Format Yemen rial amounts consistently without fractional units. */
export function formatMoney(value: number): string {
  if (!Number.isSafeInteger(value)) return '— ر.ي'
  return `${value.toLocaleString('en-US')} ر.ي`
}
