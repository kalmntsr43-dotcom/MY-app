import { describe, expect, it } from 'vitest'
import { readScopedFlag } from './useScopedFlag'

describe('request scoped flags', () => {
  it('never reuses completed verification for another shop, role or retry', () => {
    const state = { scope: JSON.stringify(['shop-a', 'owner', 1]), value: true }
    expect(readScopedFlag(state, JSON.stringify(['shop-a', 'owner', 1]), false)).toBe(true)
    for (const scope of [['shop-b', 'owner', 1], ['shop-a', 'cashier', 1], ['shop-a', 'owner', 2]]) {
      expect(readScopedFlag(state, JSON.stringify(scope), false)).toBe(false)
    }
  })
  it('defaults to loading until a matching request completes', () => {
    expect(readScopedFlag(null, 'a', true)).toBe(true)
    expect(readScopedFlag({ scope: 'a', value: false }, 'b', true)).toBe(true)
    expect(readScopedFlag({ scope: 'a', value: false }, 'a', true)).toBe(false)
  })
})
