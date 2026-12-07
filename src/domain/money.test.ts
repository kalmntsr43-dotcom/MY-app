import { describe, expect, it } from 'vitest'
import { formatMoney, parseIntegerAmount, proportionalAllocation } from './money'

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
