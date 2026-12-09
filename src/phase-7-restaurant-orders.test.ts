import { describe, expect, it } from 'vitest'
import {
  calculateRestaurantLineTotal,
  emptyRestaurantWorkspace,
  parseRestaurantPrice,
  updateRestaurantOrderStatus,
  validateRestaurantMenuItem,
  type RestaurantMenuItem,
  type RestaurantOrder,
} from './domain/restaurantOrders'

const menuItem: RestaurantMenuItem = {
  id: 'meal-1',
  name: 'لحم مندي',
  category: 'وجبات رئيسية',
  portions: [
    { id: 'portion-1', label: 'نفر', priceYer: 5000 },
    { id: 'portion-2', label: 'نصف نفر', priceYer: 2700 },
  ],
  addons: [{ id: 'addon-1', label: 'زيادة لحم', priceYer: 1000 }],
  active: true,
  createdAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T00:00:00.000Z',
}

const sampleOrder: RestaurantOrder = {
  id: 'order-1',
  orderNumber: 1,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  status: 'new',
  lines: [{
    id: 'line-1',
    menuItemId: menuItem.id,
    itemNameSnapshot: menuItem.name,
    portionId: 'portion-1',
    portionLabelSnapshot: 'نفر',
    quantity: 2,
    unitPriceYer: 5000,
    addons: [{ addonId: 'addon-1', labelSnapshot: 'زيادة لحم', unitPriceYer: 1000 }],
    lineTotalYer: 12000,
  }],
  totalYer: 12000,
}

describe('phase 7 restaurant menu and order rules', () => {
  it('accepts whole YER prices and rejects decimals or negatives', () => {
    expect(parseRestaurantPrice('5,000')).toBe(5000)
    expect(parseRestaurantPrice('٥٬٠٠٠')).toBe(5000)
    expect(() => parseRestaurantPrice('12.5')).toThrow()
    expect(() => parseRestaurantPrice('-10')).toThrow()
  })

  it('calculates portion plus selected add-ons multiplied by quantity', () => {
    expect(calculateRestaurantLineTotal(5000, 2, [{ priceYer: 1000 }])).toBe(12000)
    expect(calculateRestaurantLineTotal(2700, 1, [])).toBe(2700)
  })

  it('rejects menu items without a name, category or portion', () => {
    expect(() => validateRestaurantMenuItem({ ...menuItem, name: ' ' })).toThrow()
    expect(() => validateRestaurantMenuItem({ ...menuItem, portions: [] })).toThrow()
  })

  it('preserves order progression and rejects skipping preparation stages', () => {
    const workspace = { ...emptyRestaurantWorkspace(), orders: [sampleOrder] }
    const preparing = updateRestaurantOrderStatus(workspace, sampleOrder.id, 'preparing')
    expect(preparing.orders[0].status).toBe('preparing')
    expect(() => updateRestaurantOrderStatus(workspace, sampleOrder.id, 'delivered')).toThrow()
    const ready = updateRestaurantOrderStatus(preparing, sampleOrder.id, 'ready')
    const delivered = updateRestaurantOrderStatus(ready, sampleOrder.id, 'delivered')
    expect(delivered.orders[0].status).toBe('delivered')
  })

  it('rejects reopening a delivered order', () => {
    const deliveredOrder = { ...sampleOrder, status: 'delivered' as const }
    const workspace = { ...emptyRestaurantWorkspace(), orders: [deliveredOrder] }
    expect(() => updateRestaurantOrderStatus(workspace, deliveredOrder.id, 'preparing')).toThrow()
  })
})
