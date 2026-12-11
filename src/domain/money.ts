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

/** Sum integer ledger values without allowing JavaScript precision loss. */
export function sumSafeIntegers(values: readonly number[], errorMessage = 'إجمالي المبالغ يتجاوز الحد الحسابي الآمن'): number {
  let total = 0n
  for (const value of values) {
    if (!Number.isSafeInteger(value)) throw new Error('توجد قيمة حسابية غير صحيحة')
    total += BigInt(value)
  }
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error(errorMessage)
  }
  return Number(total)
}

/** Subtract integer ledger values using exact arithmetic. */
export function subtractSafeIntegers(left: number, right: number, errorMessage = 'نتيجة الحساب تتجاوز الحد الحسابي الآمن'): number {
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right)) throw new Error('توجد قيمة حسابية غير صحيحة')
  const result = BigInt(left) - BigInt(right)
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || result < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error(errorMessage)
  return Number(result)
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

  // Allocate cumulative shares so rounding never charges a zero-weight line.
  let cumulativeWeight = 0n
  let allocated = 0n
  return weights.map(weight => {
    cumulativeWeight += BigInt(weight)
    const next = BigInt(total) * cumulativeWeight / weightTotal
    const share = Number(next - allocated)
    allocated = next
    return share
  })
}


/** Format Yemen rial amounts consistently without fractional units. */
export function formatMoney(value: number): string {
  if (!Number.isSafeInteger(value)) return '— ر.ي'
  return `${value.toLocaleString('en-US')} ر.ي`
}
