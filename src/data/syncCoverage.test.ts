import { describe, expect, it } from 'vitest'
import { expectedEntityType, SUPPORTED_SYNC_EVENTS } from './syncWorker'
import { SUPPORTED_STORE_CHANGE_ENTITY_TYPES } from './storeChanges'

const expectedPrimaryEntityByEvent = {
  'cash.opening_created': 'cashAccount',
  'product.created': 'product',
  'product.updated': 'product',
  'product.archived': 'product',
  'productVariant.created': 'productVariant',
  'productVariant.updated': 'productVariant',
  'productVariant.archived': 'productVariant',
  'sale.created': 'sale',
  'purchase.created': 'purchase',
  'payment.created': 'payment',
  'expense.created': 'expense',
  'cash.withdrawal_created': 'cashMovement',
  'sale_return.created': 'saleReturn',
  'purchase_return.created': 'purchaseReturn',
  'sale.cancelled': 'sale',
  'purchase.cancelled': 'purchase',
  'inventory.damage_created': 'damage',
  'inventory.stock_count_created': 'stockCount',
  'customer.created': 'customer',
  'supplier.created': 'supplier',
  'debt.opening_created': 'debt',
  'day_close.created': 'dayClose',
} as const

describe('sync contract coverage against the current master schema', () => {
  it('maps every supported upload command to its explicit primary entity', () => {
    expect(SUPPORTED_SYNC_EVENTS).toHaveLength(22)
    expect(new Set(SUPPORTED_SYNC_EVENTS).size).toBe(22)
    expect(SUPPORTED_SYNC_EVENTS).toEqual(expect.arrayContaining(Object.keys(expectedPrimaryEntityByEvent)))

    for (const [eventType, entityType] of Object.entries(expectedPrimaryEntityByEvent)) {
      expect(expectedEntityType(eventType as keyof typeof expectedPrimaryEntityByEvent)).toBe(entityType)
    }
  })

  it('keeps all 28 receive entities unique and distinguishes feed-only records', () => {
    expect(SUPPORTED_STORE_CHANGE_ENTITY_TYPES).toHaveLength(28)
    expect(new Set(SUPPORTED_STORE_CHANGE_ENTITY_TYPES).size).toBe(28)

    const specialFeedOnlyTypes = SUPPORTED_STORE_CHANGE_ENTITY_TYPES.filter((type) =>
      type === 'store' || type === 'dayClose' || type === 'suspendedCart',
    )
    expect(specialFeedOnlyTypes).toEqual(['store', 'dayClose', 'suspendedCart'])

    for (const entityType of Object.values(expectedPrimaryEntityByEvent)) {
      expect(SUPPORTED_STORE_CHANGE_ENTITY_TYPES).toContain(entityType)
    }
  })
})
