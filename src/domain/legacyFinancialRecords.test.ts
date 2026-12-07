import { describe, expect, it } from 'vitest'
import { activeFinancialRecords, isSafeMoneyAmount, voidFinancialRecord } from './legacyFinancialRecords'

describe('legacy financial record voiding', () => {
  it('keeps the original record and marks it voided instead of deleting it', () => {
    const records = [
      { id: 'expense-1', amount: 250 },
      { id: 'expense-2', amount: 500 },
    ]

    const updated = voidFinancialRecord(records, 'expense-1', '2026-12-07')

    expect(updated).toHaveLength(2)
    expect(updated[0]).toMatchObject({
      id: 'expense-1',
      amount: 250,
      isVoided: true,
      voidedAt: '2026-12-07',
    })
    expect(updated[1]).toEqual(records[1])
  })

  it('excludes voided entries from financial totals without losing their history', () => {
    const records = [
      { id: 'expense-1', amount: 250, isVoided: true },
      { id: 'expense-2', amount: 500 },
    ]

    expect(activeFinancialRecords(records).reduce((sum, item) => sum + item.amount, 0)).toBe(500)
    expect(records).toHaveLength(2)
  })

  it('does not re-void a record or alter an unrelated record', () => {
    const records = [
      { id: 'expense-1', amount: 250, isVoided: true, voidedAt: 'first-date' },
      { id: 'expense-2', amount: 500 },
    ]

    const updated = voidFinancialRecord(records, 'expense-1', 'second-date')

    expect(updated[0].voidedAt).toBe('first-date')
    expect(updated[1]).toEqual(records[1])
  })
})

describe('legacy money validation', () => {
  it('accepts only safe integer amounts and optionally allows zero', () => {
    expect(isSafeMoneyAmount(100)).toBe(true)
    expect(isSafeMoneyAmount(0)).toBe(false)
    expect(isSafeMoneyAmount(0, true)).toBe(true)
    expect(isSafeMoneyAmount(-1, true)).toBe(false)
    expect(isSafeMoneyAmount(1.5)).toBe(false)
    expect(isSafeMoneyAmount(Number.MAX_SAFE_INTEGER + 1)).toBe(false)
    expect(isSafeMoneyAmount(Number.POSITIVE_INFINITY)).toBe(false)
  })
})
