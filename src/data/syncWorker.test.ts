import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSupabaseClient } from '../supabaseClient'
import { db } from './db'
import { enqueueSyncEvent, getSyncQueueSummary } from './syncOutbox'
import { getSyncEntityMapping } from './syncEntityMap'
import { processSyncQueue } from './syncWorker'

vi.mock('../supabaseClient', () => ({
  getSupabaseClient: vi.fn(),
}))

const STORE_ID = '10000000-0000-4000-8000-000000000001'

function mockRpc() {
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'apply_catalog_sync_event') {
      const entity = args.p_entity as Record<string, unknown>
      const eventType = String(args.p_event_type)
      const entityType = eventType.startsWith('product.')
        ? 'product'
        : eventType === 'customer.created' ? 'customer' : 'supplier'
      const opening = args.p_opening_movement as Record<string, unknown> | null
      return {
        data: {
          ok: true,
          entityType,
          localId: args.p_local_id,
          remoteId: args.p_local_id,
          openingMovementId: opening?.id ?? null,
          name: entity.name,
        },
        error: null,
      }
    }
    if (name === 'apply_opening_debt_sync_event') {
      const debt = args.p_debt as Record<string, unknown>
      return {
        data: { ok: true, entityType: 'debt', localId: debt.id, remoteId: debt.id },
        error: null,
      }
    }
    if (name === 'apply_cash_opening_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'cashAccount',
          localId: args.p_local_cash_account_id,
          remoteId: '20000000-0000-4000-8000-000000000001',
        },
        error: null,
      }
    }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)
  return rpc
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  vi.clearAllMocks()
})

describe('ordered sync worker', () => {
  it('syncs a party before its opening debt and records both mappings', async () => {
    const rpc = mockRpc()
    const customerId = '30000000-0000-4000-8000-000000000001'
    const debtId = '40000000-0000-4000-8000-000000000001'
    const customer = {
      id: customerId,
      storeId: STORE_ID,
      name: 'عميل اختبار',
      phone: undefined,
      creditLimit: 0,
      balance: 250,
      createdAt: '2026-12-08T10:00:00.000Z',
      updatedAt: '2026-12-08T10:00:00.000Z',
    }
    const debt = {
      id: debtId,
      storeId: STORE_ID,
      partyType: 'customer',
      partyId: customerId,
      referenceId: STORE_ID,
      originalAmount: 250,
      remainingAmount: 250,
      dateKey: '2026-12-08',
      settled: false,
      createdAt: '2026-12-08T10:00:00.000Z',
      updatedAt: '2026-12-08T10:00:00.000Z',
    }

    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: 'customer-created-worker-001',
      payload: { schemaVersion: 1, customer },
      now: new Date('2026-12-08T10:00:00.000Z'),
    })
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'debt.opening_created',
      idempotencyKey: 'opening-debt-worker-001',
      payload: { schemaVersion: 1, party: customer, debt },
      now: new Date('2026-12-08T10:00:01.000Z'),
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ claimed: 2, synced: 2, failed: 0, blockedByDependencies: 0, remaining: 0 })
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'apply_catalog_sync_event',
      'apply_opening_debt_sync_event',
    ])
    expect(await getSyncEntityMapping(STORE_ID, 'customer', customerId)).toMatchObject({ remoteId: customerId })
    expect(await getSyncEntityMapping(STORE_ID, 'debt', debtId)).toMatchObject({ remoteId: debtId })
    expect(await getSyncQueueSummary(STORE_ID)).toEqual({ pending: 0, processing: 0, total: 0 })
  })

  it('stores the product and its opening stock movement mapping together after server confirmation', async () => {
    const rpc = mockRpc()
    const productId = '50000000-0000-4000-8000-000000000001'
    const movementId = '60000000-0000-4000-8000-000000000001'
    const product = {
      id: productId,
      storeId: STORE_ID,
      name: 'منتج افتتاحي',
      quantity: 3,
      stockValue: 300,
      lastKnownCost: 100,
      retailPrice: 150,
      wholesalePrice: 130,
      unit: 'piece',
      unitsPerCarton: 1,
      reorderLevel: 0,
      archived: false,
    }
    const openingMovement = {
      id: movementId,
      storeId: STORE_ID,
      productId,
      dateKey: '2026-12-08',
      type: 'opening',
      quantityChange: 3,
      costImpact: 300,
      referenceId: productId,
      note: 'رصيد افتتاحي',
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'product.created',
      idempotencyKey: 'product-created-worker-001',
      payload: { schemaVersion: 1, product, openingMovement },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result.synced).toBe(1)
    expect(rpc).toHaveBeenCalledWith('apply_catalog_sync_event', expect.objectContaining({
      p_local_id: productId,
      p_opening_movement: openingMovement,
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'product', productId)).toMatchObject({ remoteId: productId })
    expect(await getSyncEntityMapping(STORE_ID, 'stockMovement', movementId)).toMatchObject({ remoteId: movementId })
  })

  it('rejects an opening stock movement that belongs to another product before RPC', async () => {
    const rpc = mockRpc()
    const productId = '51000000-0000-4000-8000-000000000001'
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'product.created',
      idempotencyKey: 'product-opening-mismatch-001',
      payload: {
        schemaVersion: 1,
        product: {
          id: productId,
          storeId: STORE_ID,
          name: 'منتج',
          quantity: 2,
          stockValue: 200,
          unit: 'piece',
        },
        openingMovement: {
          id: '61000000-0000-4000-8000-000000000001',
          storeId: STORE_ID,
          productId: 'another-product-id',
          type: 'opening',
          quantityChange: 2,
          costImpact: 200,
        },
      },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 0, failed: 1, remaining: 1 })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('leaves event types without a completed adapter untouched', async () => {
    mockRpc()
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'sale.created',
      idempotencyKey: 'sale-not-yet-supported-001',
      payload: { schemaVersion: 1, sale: { id: 'sale-1' } },
    })
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'supplier.created',
      idempotencyKey: 'supplier-supported-001',
      payload: {
        schemaVersion: 1,
        supplier: {
          id: '70000000-0000-4000-8000-000000000001',
          storeId: STORE_ID,
          name: 'مورد',
        },
      },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ claimed: 1, synced: 1, failed: 0, remaining: 1 })
    expect(await getSyncQueueSummary(STORE_ID)).toMatchObject({ total: 1, pending: 1, processing: 0 })
  })
})
