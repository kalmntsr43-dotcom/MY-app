import { describe, expect, it } from 'vitest'
import type { Product } from '../../domain/types'
import { cartGrossSubtotal, cartSubtotal, unitQuantity, percentageDiscount, estimateCartCost } from './cart'

const product: Product = {
  id: 'p1',
  storeId: 's1',
  createdAt: '',
  updatedAt: '',
  name: 'سكر',
  quantity: 100,
  unit: 'piece',
  unitsPerCarton: 12,
  stockValue: 1000,
  lastKnownCost: 100,
  retailPrice: 150,
  wholesalePrice: 130,
  reorderLevel: 5,
  archived: false,
}

describe('حساب سلة البيع', () => {
  it('يحسب الإجمالي والخصم', () => {
    const lines = [{ product, quantity: 2, unit: 'piece' as const, unitPrice: 150 }]
    expect(cartGrossSubtotal(lines)).toBe(300)
    expect(cartSubtotal(lines, 25)).toBe(275)
  })

  it('يحول الكرتون إلى أصغر وحدة', () => {
    expect(unitQuantity(2, product, 'carton')).toBe(24)
  })
})

describe('invoice discount and cost preview', () => {
  it('converts percentage to integer rials without overflow or silent clamping', () => {
    expect(percentageDiscount(2800,'١٠')).toBe(280)
    expect(percentageDiscount(15,'10')).toBe(2)
    expect(percentageDiscount(Number.MAX_SAFE_INTEGER,'100')).toBe(Number.MAX_SAFE_INTEGER)
    expect(() => percentageDiscount(100,'101')).toThrow()
    expect(() => percentageDiscount(100,'-1')).toThrow()
  })
  it('uses carrying value, groups repeated lines and refuses unknown cost', () => {
    const item = { ...product, quantity: 10, stockValue: 900, lastKnownCost: 90 }
    const lines = [{ product: item, quantity: 2, unit: 'piece' as const, unitPrice: 150 }]
    expect(estimateCartCost(lines,[item],[])).toBe(180)
    expect(estimateCartCost([...lines,...lines],[item],[])).toBe(360)
    expect(estimateCartCost(lines,[{...item,stockValue:0,lastKnownCost:0}],[])).toBeNull()
  })
})
