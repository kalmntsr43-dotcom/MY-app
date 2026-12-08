import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncEventType } from './db'
import { db } from './db'
import { getSyncEntityMapping } from './syncEntityMap'
import { dispatchCatalogSyncEvent } from './syncRpc'

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../supabaseClient', () => ({
  getSupabaseClient: () => ({ rpc }),
}))

function event(eventType: SyncEventType, payload: Record<string, unknown>) {
  return {
    id: 'outbox-1',
    storeId: 'store-1',
    eventType,
    idempotencyKey: 'sync-event-key-0001',
    payload: { schemaVersion: 1, ...payload },
    status: 'pending' as const,
    attempts: 0,
    nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

beforeEach(async () => {
  rpc.mockReset()
  await db.delete()
  await db.open()
  rpc.mockResolvedValue({ data: 'remote-entity-1', error: null })
})

describe('محول RPC للكتالوج والديون الافتتاحية', () => {
  it('يرسل المنتج وحركة مخزونه الافتتاحية مع مفتاح idempotency ثم يحفظ الربط', async () => {
    const product = { id: 'product-1', storeId: 'store-1', name: 'سكر', quantity: 5 }
    const movement = { id: 'movement-1', storeId: 'store-1', productId: 'product-1', type: 'opening' }
    const result = await dispatchCatalogSyncEvent(event('product.created', {
      product, openingMovement: movement,
    }))
    expect(result).toBe('remote-entity-1')
    expect(rpc).toHaveBeenCalledWith('sync_catalog_entity', expect.objectContaining({
      p_store_id: 'store-1',
      p_event_type: 'product.created',
      p_entity: product,
      p_opening_movement: movement,
      p_idempotency_key: 'sync-event-key-0001',
    }))
    expect(await getSyncEntityMapping('store-1', 'product', 'product-1')).toMatchObject({
      remoteId: 'remote-entity-1',
      entityType: 'product',
    })
  })

  it('يرسل الدين الافتتاحي بعد إنشاء الطرف ويحفظ mapping للدين', async () => {
    await dispatchCatalogSyncEvent(event('debt.opening_created', {
      party: { id: 'customer-1', storeId: 'store-1' },
      debt: {
        id: 'debt-1', storeId: 'store-1', partyType: 'customer',
        originalAmount: 1000, remainingAmount: 1000,
      },
    }))
    expect(rpc).toHaveBeenCalledWith('sync_opening_debt', expect.objectContaining({
      p_store_id: 'store-1',
      p_party_type: 'customer',
      p_party_id: 'customer-1',
      p_idempotency_key: 'sync-event-key-0001',
    }))
    expect(await getSyncEntityMapping('store-1', 'debt', 'debt-1')).toMatchObject({
      entityType: 'debt',
      remoteId: 'remote-entity-1',
    })
  })

  it('يرفض اختلاف storeId قبل الاتصال بالخادم', async () => {
    await expect(dispatchCatalogSyncEvent(event('customer.created', {
      customer: { id: 'customer-1', storeId: 'another-store' },
    }))).rejects.toThrow('لا يطابق المحل')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('لا يعالج أحداث العمليات المالية التي لم تعتمد لها RPC adapter بعد', async () => {
    await expect(dispatchCatalogSyncEvent(event('sale.created', { sale: { id: 'sale-1' } })))
      .rejects.toThrow('لا يوجد محول خادمي معتمد')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('لا يحفظ mapping إذا فشل RPC', async () => {
    rpc.mockResolvedValue({ data: null, error: new Error('rpc failed') })
    await expect(dispatchCatalogSyncEvent(event('supplier.created', {
      supplier: { id: 'supplier-1', storeId: 'store-1' },
    }))).rejects.toThrow('rpc failed')
    expect(await db.syncEntityMappings.count()).toBe(0)
  })
})
