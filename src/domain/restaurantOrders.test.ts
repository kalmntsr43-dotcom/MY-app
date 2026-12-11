import { describe, expect, it } from 'vitest'
import {
  calculateRestaurantLineTotal,
  createRestaurantOrder,
  emptyRestaurantWorkspace,
  validateRestaurantMenuItem,
  type RestaurantMenuItem,
} from './restaurantOrders'

const menuItem: RestaurantMenuItem = {
  id: 'rice',
  name: 'رز',
  category: 'وجبات رئيسية',
  portions: [
    { id: 'half', label: 'نصف', priceYer: 1500 },
    { id: 'quarter', label: 'ربع', priceYer: 800 },
  ],
  addons: [],
  active: true,
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
}

describe('restaurant portion-first ordering', () => {
  it('supports menu portions with their own prices and no inventory fields', () => {
    expect(() => validateRestaurantMenuItem(menuItem)).not.toThrow()
    expect(menuItem.portions.map((portion) => [portion.label, portion.priceYer])).toEqual([
      ['نصف', 1500],
      ['ربع', 800],
    ])
    expect(menuItem).not.toHaveProperty('quantity')
    expect(menuItem).not.toHaveProperty('stock')
  })

  it('calculates one selected portion without asking for a quantity', () => {
    expect(calculateRestaurantLineTotal(1500, 1, [])).toBe(1500)
    expect(calculateRestaurantLineTotal(800, 1, [])).toBe(800)
  })

  it('creates a ticket from individually selected portions', () => {
    const workspace = emptyRestaurantWorkspace()
    const next = createRestaurantOrder(workspace, {
      lines: [
        {
          id: 'line-half-rice',
          menuItemId: 'rice',
          itemNameSnapshot: 'رز',
          portionId: 'half',
          portionLabelSnapshot: 'نصف',
          quantity: 1,
          unitPriceYer: 1500,
          addons: [],
          lineTotalYer: 1500,
        },
        {
          id: 'line-quarter-rice',
          menuItemId: 'rice',
          itemNameSnapshot: 'رز',
          portionId: 'quarter',
          portionLabelSnapshot: 'ربع',
          quantity: 1,
          unitPriceYer: 800,
          addons: [],
          lineTotalYer: 800,
        },
      ],
    }, '2026-12-11T01:00:00.000Z')

    expect(next.orders[0].lines).toHaveLength(2)
    expect(next.orders[0].totalYer).toBe(2300)
    expect(next.orders[0].lines.every((line) => line.quantity === 1)).toBe(true)
  })
})
