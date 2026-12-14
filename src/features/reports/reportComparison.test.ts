import { describe, expect, it } from 'vitest'
import { formatReportComparison } from './reportComparison'

describe('REP08 exact report comparison display', () => {
  it('shows increases, decreases, unchanged amounts and zero-base comparisons', () => {
    expect(formatReportComparison(150,100)).toBe('زيادة 50 ر.ي · +50.0%')
    expect(formatReportComparison(50,100)).toBe('انخفاض 50 ر.ي · -50.0%')
    expect(formatReportComparison(100,100)).toBe('دون تغيير 0 ر.ي · 0.0%')
    expect(formatReportComparison(25,0)).toBe('زيادة 25 ر.ي · لا توجد نسبة أساس')
  })
  it('uses absolute prior value as baseline for losses and negative cash flow', () => {
    expect(formatReportComparison(-50,-100)).toBe('زيادة 50 ر.ي · +50.0%')
    expect(formatReportComparison(-150,-100)).toBe('انخفاض 50 ر.ي · -50.0%')
    expect(formatReportComparison(100,-100)).toBe('زيادة 200 ر.ي · +200.0%')
  })
  it('keeps the exact difference between opposite safe-integer limits', () => {
    expect(formatReportComparison(Number.MAX_SAFE_INTEGER,Number.MIN_SAFE_INTEGER)).toBe('زيادة 18,014,398,509,481,982 ر.ي · +200.0%')
    expect(formatReportComparison(Number.MIN_SAFE_INTEGER,Number.MAX_SAFE_INTEGER)).toBe('انخفاض 18,014,398,509,481,982 ر.ي · -200.0%')
    expect(formatReportComparison(Number.MAX_SAFE_INTEGER,-2)).toContain('زيادة 9,007,199,254,740,993 ر.ي')
  })
  it('rounds percentages exactly and does not invent values for invalid amounts', () => {
    expect(formatReportComparison(101,300)).toBe('انخفاض 199 ر.ي · -66.3%')
    expect(formatReportComparison(1001,1000)).toBe('زيادة 1 ر.ي · +0.1%')
    expect(formatReportComparison(10001,10000)).toBe('زيادة 1 ر.ي · 0.0%')
    expect(formatReportComparison(1.5,1)).toBe('المقارنة غير متاحة')
    expect(formatReportComparison(Infinity,1)).toBe('المقارنة غير متاحة')
  })
})
