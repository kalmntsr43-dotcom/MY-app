import { describe, expect, it } from 'vitest'
import { adenDateKey, previousAdenDayKey, millisecondsUntilAdenMidnight } from './ledger'

describe('Aden trading period boundary', () => {
  it('changes at midnight in Yemen rather than UTC', () => {
    const before = new Date('2026-12-14T20:59:59.999Z')
    const after = new Date('2026-12-14T21:00:00.000Z')
    expect(adenDateKey(before)).toBe('2026-12-14')
    expect(adenDateKey(after)).toBe('2026-12-15')
    expect(millisecondsUntilAdenMidnight(before)).toBe(1)
    expect(millisecondsUntilAdenMidnight(after)).toBe(86_400_000)
  })
  it('handles month, year and leap-day transitions', () => {
    expect(previousAdenDayKey('2027-01-01')).toBe('2026-12-31')
    expect(previousAdenDayKey('2028-03-01')).toBe('2028-02-29')
    expect(previousAdenDayKey('2027-03-01')).toBe('2027-02-28')
  })
})
