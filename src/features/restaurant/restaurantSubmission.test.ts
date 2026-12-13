import { describe, expect, it, vi } from 'vitest'
import { resolveRestaurantAttempt } from './restaurantSubmission'
describe('restaurant order confirmation boundary', () => {
  it('does not create a new key or accept a pending attempt offline', () => {
    const make=vi.fn(()=> 'new-key')
    const pending={key:'original-key',fingerprint:'original'}
    expect(()=>resolveRestaurantAttempt(false,'original',null,make)).toThrow()
    expect(()=>resolveRestaurantAttempt(false,'original',pending,make)).toThrow()
    expect(make).not.toHaveBeenCalled()
  })
  it('reuses exactly the original key and immutable payload after reconnection', () => {
    const make=vi.fn(()=> 'new-key')
    const pending={key:'original-key',fingerprint:'original'}
    expect(resolveRestaurantAttempt(true,'original',pending,make)).toEqual(pending)
    expect(()=>resolveRestaurantAttempt(true,'changed',pending,make)).toThrow()
    expect(make).not.toHaveBeenCalled()
    expect(resolveRestaurantAttempt(true,'new',null,make)).toEqual({key:'new-key',fingerprint:'new'})
    expect(make).toHaveBeenCalledTimes(1)
  })
})
