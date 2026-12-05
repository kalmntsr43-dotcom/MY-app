import { describe, expect, it } from 'vitest'
import type { Product } from '../../domain/types'
import { cartGrossSubtotal, cartSubtotal, unitQuantity } from './cart'

const product: Product = {
  id: 'p1',
  storeId: 's1',
  createdAt: '',
  updatedAt: '',
  name: 'سكر',
  quantity: 100,
  unit: 'piece',
  conversionFactor: 12,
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
