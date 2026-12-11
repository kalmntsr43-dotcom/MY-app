import { describe, expect, it } from 'vitest'
import { formatMoney, parseIntegerAmount, proportionalAllocation, subtractSafeIntegers, sumSafeIntegers } from './money'

describe('مبالغ الريال اليمني', () => {
  it('يقبل الأعداد الصحيحة الآمنة فقط', () => {
    expect(parseIntegerAmount('١٢٣٤')).toBe(1234)
    expect(parseIntegerAmount('۱۲۳')).toBe(123)
    expect(() => parseIntegerAmount('12.5')).toThrow()
    expect(() => parseIntegerAmount('9007199254740992')).toThrow()
  })

  it('يعرض الريال اليمني بصيغة موحدة دون كسور', () => {
    expect(formatMoney(1234567)).toBe('1,234,567 ر.ي')
    expect(formatMoney(0)).toBe('0 ر.ي')
    expect(formatMoney(1.5)).toBe('— ر.ي')
  })

  it('يجمع ويطرح الأعداد المالية بدقة دون تجاوز حدود الأعداد الآمنة', () => {
    expect(sumSafeIntegers([Number.MAX_SAFE_INTEGER - 1, 1])).toBe(Number.MAX_SAFE_INTEGER)
    expect(subtractSafeIntegers(100, 150)).toBe(-50)
    expect(() => sumSafeIntegers([Number.MAX_SAFE_INTEGER, 1])).toThrow('إجمالي المبالغ يتجاوز الحد الحسابي الآمن')
    expect(() => sumSafeIntegers([Number.NaN])).toThrow('توجد قيمة حسابية غير صحيحة')
    expect(() => subtractSafeIntegers(Number.MAX_SAFE_INTEGER, -1)).toThrow('نتيجة الحساب تتجاوز الحد الحسابي الآمن')
  })

  it('يوزع الخصم دون فقد أو زيادة في المبلغ', () => {
    const allocations = proportionalAllocation(101, [50, 30, 20])
    expect(allocations).toEqual([50, 30, 21])
    expect(allocations.reduce((sum, value) => sum + value, 0)).toBe(101)
  })

  it('يحافظ على الدقة عند توزيع أكبر مبالغ صحيحة آمنة', () => {
    const total = Number.MAX_SAFE_INTEGER
    const allocations = proportionalAllocation(total, [total, total - 1, 1])
    expect(allocations.every(Number.isSafeInteger)).toBe(true)
    expect(allocations.reduce((sum, value) => sum + value, 0)).toBe(total)
    expect(allocations[0]).toBeGreaterThan(0)
    expect(allocations[1]).toBeGreaterThan(0)
  })

  it('يرفض المبالغ والأوزان الكسرية أو السالبة أو خارج النطاق', () => {
    expect(() => proportionalAllocation(-1, [1])).toThrow()
    expect(() => proportionalAllocation(1.5, [1])).toThrow()
    expect(() => proportionalAllocation(1, [1.2])).toThrow()
    expect(() => proportionalAllocation(1, [-1])).toThrow()
    expect(() => proportionalAllocation(1, [Number.MAX_SAFE_INTEGER + 1])).toThrow()
    expect(() => proportionalAllocation(1, [])).toThrow()
  })
})

it('never allocates discount to zero-price lines or beyond line value', () => {
  expect(proportionalAllocation(1, [1, 1, 0])).toEqual([0, 1, 0])
  expect(proportionalAllocation(3, [1, 1, 1, 1])).toEqual([0, 1, 1, 1])
  expect(proportionalAllocation(4, [1, 1, 1, 1, 0])).toEqual([1, 1, 1, 1, 0])
})

it('preserves invoice totals and nonnegative net lines across small discount combinations', () => {
  for (let a = 0; a <= 5; a++) {
    for (let b = 0; b <= 5; b++) {
      for (let c = 0; c <= 5; c++) {
        const weights = [a, b, c]
        for (let discount = 0; discount <= a + b + c; discount++) {
          const shares = proportionalAllocation(discount, weights)
          expect(shares.reduce((sum, share) => sum + share, 0)).toBe(discount)
          expect(shares.every((share, index) => share >= 0 && share <= weights[index])).toBe(true)
        }
      }
    }
  }
})
