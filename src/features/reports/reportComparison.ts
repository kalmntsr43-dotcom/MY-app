// Display-only comparison. Financial postings and stored values remain unchanged.
export function formatReportComparison(current: number, previous: number): string {
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(previous)) return 'المقارنة غير متاحة'
  const difference = BigInt(current) - BigInt(previous)
  const magnitude = difference < 0n ? -difference : difference
  const direction = difference > 0n ? 'زيادة ' : difference < 0n ? 'انخفاض ' : 'دون تغيير '
  const amount = direction + magnitude.toLocaleString('en-US') + ' ر.ي'
  if (previous === 0) return amount + ' · لا توجد نسبة أساس'
  const denominator = BigInt(Math.abs(previous))
  // Exact percentage rounded to one decimal place, including very large changes.
  const tenths = (magnitude * 1000n + denominator / 2n) / denominator
  const sign = tenths === 0n ? '' : difference < 0n ? '-' : '+'
  return amount + ' · ' + sign + (tenths / 10n).toString() + '.' + (tenths % 10n).toString() + '%'
}
