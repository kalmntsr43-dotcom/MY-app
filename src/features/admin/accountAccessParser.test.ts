import { describe, expect, it } from 'vitest'
import { filterAccountAccessRows, isAccountExpiringSoon, parseAccountAccessRows, type AccountAccessRow } from './accountAccessParser'

const validTrial = {
  user_id: '123e4567-e89b-42d3-a456-426614174000',
  email: 'shop@example.com',
  status: 'active',
  trial_started_at: '2026-12-01T00:00:00.000Z',
  trial_days: 30,
  subscription_until: null,
  remaining_days: 21,
  access_mode: 'trial',
}

describe('parseAccountAccessRows', () => {
  it('parses a valid trial account', () => {
    expect(parseAccountAccessRows([validTrial], Date.parse('2026-12-10T00:00:00.000Z'))).toEqual([validTrial])
  })

  it('accepts a blocked account with blocked access mode', () => {
    expect(parseAccountAccessRows([{
      ...validTrial, status: 'blocked', access_mode: 'blocked',
    }], Date.parse('2026-12-10T00:00:00.000Z'))[0].status).toBe('blocked')
  })

  it('rejects a non-array RPC response', () => {
    expect(() => parseAccountAccessRows({ ...validTrial })).toThrow('صيغة قائمة حسابات المستخدمين غير صالحة.')
  })

  it('rejects malformed identifiers and duplicate accounts', () => {
    expect(() => parseAccountAccessRows([{ ...validTrial, user_id: 'not-a-uuid' }])).toThrow('معرّف الحساب رقم 1 غير صالح أو مكرر.')
    expect(() => parseAccountAccessRows([validTrial, validTrial])).toThrow('معرّف الحساب رقم 2 غير صالح أو مكرر.')
  })

  it('rejects invalid dates and future trial starts', () => {
    expect(() => parseAccountAccessRows([{ ...validTrial, trial_started_at: 'invalid' }])).toThrow('بيانات الحساب رقم 1 غير مكتملة أو غير صالحة.')
    expect(() => parseAccountAccessRows([{ ...validTrial, trial_started_at: '2027-01-01T00:00:00.000Z' }], Date.parse('2026-12-10T00:00:00.000Z'))).toThrow('بيانات الحساب رقم 1 غير مكتملة أو غير صالحة.')
  })

  it('rejects inconsistent subscription and expired states', () => {
    expect(() => parseAccountAccessRows([{
      ...validTrial, access_mode: 'subscription', subscription_until: null,
    }])).toThrow('حالة صلاحية الحساب رقم 1 متعارضة.')
    expect(() => parseAccountAccessRows([{
      ...validTrial, access_mode: 'expired', remaining_days: 2,
    }])).toThrow('حالة صلاحية الحساب رقم 1 متعارضة.')
  })

  it('accepts an active subscription with a future end date', () => {
    const row = {
      ...validTrial, access_mode: 'subscription', subscription_until: '2027-12-01T00:00:00.000Z',
    }
    expect(parseAccountAccessRows([row], Date.parse('2026-12-10T00:00:00.000Z'))[0].access_mode).toBe('subscription')
  })
})

describe('subscription access boundaries', () => {
  const now = Date.parse('2026-12-31T00:00:00.000Z')
  it('accepts an expired trial without treating the account as blocked', () => {
    const row = { ...validTrial, remaining_days: 0, access_mode: 'expired' }
    expect(parseAccountAccessRows([row], now)[0]).toEqual(row)
  })
  it('rejects a blocked account presented as an active trial', () => {
    expect(() => parseAccountAccessRows([{ ...validTrial, status: 'blocked' }], now)).toThrow('متعارضة')
  })
  it('rejects an active subscription at its exact expiry boundary', () => {
    expect(() => parseAccountAccessRows([{
      ...validTrial, access_mode: 'subscription', subscription_until: new Date(now).toISOString(),
    }], now)).toThrow('متعارضة')
  })
})

describe('upcoming expiry reminder', () => {
  it.each([['trial', 1, true], ['trial', 7, true], ['subscription', 7, true], ['subscription', 8, false], ['trial', 0, false], ['expired', 0, false], ['blocked', 3, false]] as const)('handles %s with %i days', (mode, days, expected) => {
    const account: AccountAccessRow = { ...validTrial, status: mode === 'blocked' ? 'blocked' : 'active', access_mode: mode, remaining_days: days }
    expect(isAccountExpiringSoon(account)).toBe(expected)
  })
})

describe('subscriber dashboard filtering', () => {
  const rows: AccountAccessRow[] = [
    { ...validTrial, status: 'active', access_mode: 'trial', remaining_days: 7 },
    { ...validTrial, user_id: '123e4567-e89b-42d3-a456-426614174001', email: 'other@example.com', status: 'blocked', access_mode: 'blocked' },
  ]
  it('normalizes search and combines it with access status', () => {
    expect(filterAccountAccessRows(rows, ' SHOP@EXAMPLE.COM ', 'trial')).toEqual([rows[0]])
    expect(filterAccountAccessRows(rows, 'shop', 'blocked')).toEqual([])
  })
  it('searches identifiers and excludes blocked accounts from expiry reminders', () => {
    expect(filterAccountAccessRows(rows, '174001', 'all')).toEqual([rows[1]])
    expect(filterAccountAccessRows(rows, '', 'expiring')).toEqual([rows[0]])
    expect(filterAccountAccessRows(rows, '', 'all')).toEqual(rows)
  })
})


describe('account classification safety', () => {
  const now = Date.parse('2026-12-10T00:00:00.000Z')
  it.each([true, false])('preserves explicit classification %s', flag => {
    const row = { ...validTrial, is_test_account: flag, is_admin: flag }
    expect(parseAccountAccessRows([row], now)).toEqual([row])
  })
  it.each(['is_test_account', 'is_admin'])('rejects non-boolean %s', field => {
    expect(() => parseAccountAccessRows([{ ...validTrial, [field]: 'false' }], now)).toThrow('تصنيف الحساب غير صالح.')
  })
  it('does not invent classifications for legacy responses', () => {
    expect(parseAccountAccessRows([validTrial], now)[0]).not.toHaveProperty('is_admin')
    expect(parseAccountAccessRows([validTrial], now)[0]).not.toHaveProperty('is_test_account')
  })
})
