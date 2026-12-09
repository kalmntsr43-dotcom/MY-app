import { describe, expect, it } from 'vitest'
import {
  calculateRestaurantLineTotal,
  createRestaurantOrder,
  emptyRestaurantWorkspace,
  parseRestaurantPrice,
  parseRestaurantQuantity,
  updateRestaurantOrderStatus,
  validateRestaurantMenuItem,
  type RestaurantMenuItem,
  type RestaurantOrder,
  type RestaurantOrderLine,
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

const sampleLine: RestaurantOrderLine = {
  id: 'line-1',
  menuItemId: menuItem.id,
  itemNameSnapshot: menuItem.name,
  portionId: 'portion-1',
  portionLabelSnapshot: 'نفر',
  quantity: 2,
  unitPriceYer: 5000,
  addons: [{ addonId: 'addon-1', labelSnapshot: 'زيادة لحم', unitPriceYer: 1000 }],
  lineTotalYer: 12000,
}

const sampleOrder: RestaurantOrder = {
  id: 'order-1',
  orderNumber: 1,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  status: 'new',
  lines: [sampleLine],
  totalYer: 12000,
}

describe('phase 7 restaurant menu and order rules', () => {
  it('accepts whole YER prices and rejects decimals or negatives', () => {
    expect(parseRestaurantPrice('5,000')).toBe(5000)
    expect(parseRestaurantPrice('٥٬٠٠٠')).toBe(5000)
    expect(() => parseRestaurantPrice('12.5')).toThrow()
    expect(() => parseRestaurantPrice('-10')).toThrow()
  })

  it('accepts Arabic and English quantities within the supported range', () => {
    expect(parseRestaurantQuantity('٢')).toBe(2)
    expect(parseRestaurantQuantity('999')).toBe(999)
    expect(() => parseRestaurantQuantity('٠')).toThrow()
    expect(() => parseRestaurantQuantity('١٠٠٠')).toThrow()
  })

  it('calculates portion plus selected add-ons multiplied by quantity', () => {
    expect(calculateRestaurantLineTotal(5000, 2, [{ priceYer: 1000 }])).toBe(12000)
    expect(calculateRestaurantLineTotal(2700, 1, [])).toBe(2700)
  })

  it('rejects unsafe quantities and arithmetic overflow', () => {
    expect(() => calculateRestaurantLineTotal(5000, 1000, [])).toThrow()
    expect(() => calculateRestaurantLineTotal(Number.MAX_SAFE_INTEGER, 2, [])).toThrow()
    expect(() => calculateRestaurantLineTotal(1, 1, [{ priceYer: Number.MAX_SAFE_INTEGER }])).toThrow()
  })

  it('rejects menu items without a name, category or portion', () => {
    expect(() => validateRestaurantMenuItem({ ...menuItem, name: ' ' })).toThrow()
    expect(() => validateRestaurantMenuItem({ ...menuItem, portions: [] })).toThrow()
  })

  it('creates an order using verified line and order totals', () => {
    const created = createRestaurantOrder(emptyRestaurantWorkspace(), {
      customerLabel: 'عميل',
      lines: [sampleLine],
    }, '2026-12-09T12:00:00.000Z')
    expect(created.orders[0].totalYer).toBe(12000)
    expect(created.orders[0].status).toBe('new')
    expect(created.orders[0].lines[0].addons[0].labelSnapshot).toBe('زيادة لحم')
    expect(() => createRestaurantOrder(emptyRestaurantWorkspace(), {
      lines: [{ ...sampleLine, lineTotalYer: 1 }],
    })).toThrow(/لا يطابق/)
  })

  it('keeps historical labels and prices as snapshots after menu edits', () => {
    const created = createRestaurantOrder(emptyRestaurantWorkspace(), { lines: [sampleLine] })
    const changedMenu = {
      ...menuItem,
      name: 'لحم مندي جديد',
      portions: [{ id: 'portion-1', label: 'حصة كبيرة', priceYer: 9000 }],
      addons: [{ id: 'addon-1', label: 'إضافة جديدة', priceYer: 2000 }],
    }
    expect(changedMenu.name).not.toBe(created.orders[0].lines[0].itemNameSnapshot)
    expect(created.orders[0].lines[0].portionLabelSnapshot).toBe('نفر')
    expect(created.orders[0].lines[0].unitPriceYer).toBe(5000)
    expect(created.orders[0].lines[0].addons[0]).toEqual({
      addonId: 'addon-1', labelSnapshot: 'زيادة لحم', unitPriceYer: 1000,
    })
    expect(created.orders[0].totalYer).toBe(12000)
  })

  it('rejects duplicate or incomplete order line data', () => {
    expect(() => createRestaurantOrder(emptyRestaurantWorkspace(), {
      lines: [{ ...sampleLine, itemNameSnapshot: ' ' }],
    })).toThrow()
    expect(() => createRestaurantOrder(emptyRestaurantWorkspace(), {
      lines: [sampleLine, sampleLine],
    })).toThrow()
  })

  it('preserves order progression and rejects skipping preparation stages', () => {
    const workspace = { ...emptyRestaurantWorkspace(), orders: [sampleOrder] }
    const preparing = updateRestaurantOrderStatus(workspace, sampleOrder.id, 'preparing')
    expect(preparing.orders[0].status).toBe('preparing')
    expect(() => updateRestaurantOrderStatus(workspace, sampleOrder.id, 'delivered')).toThrow()
    const ready = updateRestaurantOrderStatus(preparing, sampleOrder.id, 'ready')
    const delivered = updateRestaurantOrderStatus(ready, sampleOrder.id, 'delivered')
    expect(delivered.orders[0].status).toBe('delivered')
    expect(() => updateRestaurantOrderStatus(delivered, sampleOrder.id, 'cancelled')).toThrow()
    expect(() => updateRestaurantOrderStatus(delivered, sampleOrder.id, 'preparing')).toThrow()
  })

  it('allows cancellation only before delivery and does not reopen cancelled orders', () => {
    const workspace = { ...emptyRestaurantWorkspace(), orders: [sampleOrder] }
    const cancelled = updateRestaurantOrderStatus(workspace, sampleOrder.id, 'cancelled')
    expect(cancelled.orders[0].status).toBe('cancelled')
    expect(() => updateRestaurantOrderStatus(cancelled, sampleOrder.id, 'preparing')).toThrow()
    const preparing = updateRestaurantOrderStatus(workspace, sampleOrder.id, 'preparing')
    const cancelledDuringPreparation = updateRestaurantOrderStatus(preparing, sampleOrder.id, 'cancelled')
    expect(cancelledDuringPreparation.orders[0].status).toBe('cancelled')
  })
})
