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
  if (total < 0 || weights.length === 0 || weights.some((weight) => weight < 0)) {
    throw new Error('تعذر توزيع المبلغ')
  }
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0)
  if (weightTotal === 0) return weights.map(() => 0)

  const allocations = weights.map((weight, index) =>
    index === weights.length - 1
      ? 0
      : Math.floor((total * weight) / weightTotal),
  )
  const allocated = allocations.reduce((sum, amount) => sum + amount, 0)
  allocations[allocations.length - 1] = total - allocated
  return allocations
}
