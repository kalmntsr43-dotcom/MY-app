import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSupabaseClient } from '../supabaseClient'
import { WorkspaceAccessChangedError } from './workspaceStores'
import { db } from './db'
import * as syncOutboxModule from './syncOutbox'
import { claimSyncEvents, enqueueSyncEvent, getSyncQueueSummary, releaseSyncEvent } from './syncOutbox'
import { getSyncEntityMapping, saveSyncEntityMapping } from './syncEntityMap'
import { getProductSyncConflict, processStoreSync, processSyncQueue, resolveProductSyncConflict } from './syncWorker'

vi.mock('../supabaseClient', () => ({
  getSupabaseClient: vi.fn(),
}))

const STORE_ID = '10000000-0000-4000-8000-000000000001'

function mockRpc() {
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'apply_product_variant_sync_event') {
      return {
        data: {
          ok: true, entityType: 'productVariant',
          localId: args.p_local_variant_id,
          remoteId: '86990000-0000-4000-8000-000000000001',
        },
        error: null,
      }
    }
    if (name === 'apply_product_variant_maintenance_sync_event') {
      return {
        data: {
          ok: true, entityType: 'productVariant',
          localId: null,
          remoteId: args.p_remote_variant_id,
        },
        error: null,
      }
    }
    if (name === 'apply_inventory_damage_variant_sync_event') {
      return {
        data: {
          ok: true, entityType: 'damage',
          localId: args.p_local_damage_id,
          remoteId: '86980000-0000-4000-8000-000000000001',
          stockMovementRemoteId: '86980000-0000-4000-8000-000000000002',
          cost: 40,
        },
        error: null,
      }
    }
    if (name === 'apply_stock_count_variant_sync_event') {
      return {
        data: {
          ok: true, entityType: 'stockCount',
          localId: args.p_local_count_id,
          remoteId: '86970000-0000-4000-8000-000000000001',
          stockMovementRemoteId: '86970000-0000-4000-8000-000000000002',
          systemQuantity: 4,
          actualQuantity: 6,
          difference: 2,
          costImpact: 80,
        },
        error: null,
      }
    }
    if (name === 'apply_inventory_damage_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'damage',
          localId: args.p_local_damage_id,
          remoteId: '86880000-0000-4000-8000-000000000001',
          stockMovementRemoteId: '86880000-0000-4000-8000-000000000002',
          cost: 50,
        },
        error: null,
      }
    }
    if (name === 'apply_stock_count_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'stockCount',
          localId: args.p_local_count_id,
          remoteId: '86890000-0000-4000-8000-000000000001',
          stockMovementRemoteId: '86890000-0000-4000-8000-000000000002',
          systemQuantity: 10,
          actualQuantity: 8,
          difference: -2,
          costImpact: -100,
        },
        error: null,
      }
    }
    if (name === 'apply_sale_cancel_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'sale',
          localId: args.p_local_sale_id,
          remoteId: '86920000-0000-4000-8000-000000000001',
        },
        error: null,
      }
    }
    if (name === 'apply_purchase_cancel_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'purchase',
          localId: args.p_local_purchase_id,
          remoteId: '86930000-0000-4000-8000-000000000001',
        },
        error: null,
      }
    }
    if (name === 'apply_sale_return_sync_event' || name === 'apply_sale_return_sync_event_with_negative_cash') {
      return {
        data: {
          ok: true,
          entityType: 'saleReturn',
          localId: args.p_local_return_id,
          remoteId: '86600000-0000-4000-8000-000000000001',
          totalAmount: 100,
        },
        error: null,
      }
    }
    if (name === 'apply_purchase_return_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'purchaseReturn',
          localId: args.p_local_return_id,
          remoteId: '86700000-0000-4000-8000-000000000001',
          totalAmount: 100,
        },
        error: null,
      }
    }
    if (name === 'apply_cash_withdrawal_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'cashMovement',
          localId: args.p_local_cash_movement_id,
          remoteId: '86500000-0000-4000-8000-000000000001',
        },
        error: null,
      }
    }
    if (name === 'apply_expense_sync_event' || name === 'apply_expense_sync_event_with_negative_cash') {
      return {
        data: {
          ok: true,
          entityType: 'expense',
          localId: args.p_local_expense_id,
          remoteId: '85000000-0000-4000-8000-000000000001',
          cashMovementRemoteId: '86000000-0000-4000-8000-000000000001',
        },
        error: null,
      }
    }
    if (name === 'apply_payment_sync_event' || name === 'apply_payment_sync_event_with_negative_cash') {
      const allocations = Array.isArray(args.p_allocations) ? args.p_allocations : []
      return {
        data: {
          ok: true,
          entityType: 'payment',
          localId: args.p_local_payment_id,
          remoteId: '84000000-0000-4000-8000-000000000001',
          allocationCount: allocations.length,
        },
        error: null,
      }
    }
    if (name === 'apply_sale_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'sale',
          localId: args.p_local_sale_id,
          remoteId: '80000000-0000-4000-8000-000000000001',
          debtRemoteId: '81000000-0000-4000-8000-000000000001',
          stockMovementReceipts: (args.p_lines as Array<{line_id: string}>).map(l => ({lineId: l.line_id, remoteId: 'stock-' + l.line_id})),
          cashMovementRemoteId: Number(args.p_cash_paid) > 0 ? 'cash-' + args.p_event_key : null,
        },
        error: null,
      }
    }
    if (name === 'apply_purchase_sync_event') {
      return {
        data: {
          ok: true,
          entityType: 'purchase',
          localId: args.p_local_purchase_id,
          remoteId: '82000000-0000-4000-8000-000000000001',
          debtRemoteId: '83000000-0000-4000-8000-000000000001',
          stockMovementReceipts: (args.p_lines as Array<{line_id: string}>).map(l => ({lineId: l.line_id, remoteId: 'stock-' + l.line_id})),
          cashMovementRemoteId: Number(args.p_cash_paid) > 0 ? 'cash-' + args.p_event_key : null,
        },
        error: null,
      }
    }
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
    if (name === 'apply_catalog_sync_event_with_conflict_guard') {
      const entity = args.p_entity as Record<string, unknown>
      return {
        data: {
          ok: true,
          entityType: 'product',
          localId: args.p_local_id,
          remoteId: args.p_local_id,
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
  it('uploads day-close records with the same identity and durable idempotency key', async () => {
    const close = {
      id: 'day-close-local-001',
      storeId: STORE_ID,
      createdAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
      dateKey: '2026-12-10',
      expectedCash: 1200,
      actualCash: 1150,
      difference: -50,
      note: 'مراجعة الصندوق',
      idempotencyKey: 'day-close-stable-key-001',
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'day_close.created',
      idempotencyKey: close.idempotencyKey,
      payload: { schemaVersion: 1, dayClose: close },
    })
    const rpc = vi.fn(async (name: string, _args: Record<string, unknown>) => {
      expect(name).toBe('apply_day_close_sync_event')
      return {
        data: { ok: true, entityType: 'dayClose', remoteId: close.id },
        error: null,
      }
    })
    vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ claimed: 1, synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_day_close_sync_event', {
      p_store_id: STORE_ID,
      p_local_day_close_id: close.id,
      p_date_key: close.dateKey,
      p_expected_cash: close.expectedCash,
      p_actual_cash: close.actualCash,
      p_difference: close.difference,
      p_note: close.note,
      p_event_key: close.idempotencyKey,
    })
    expect(await db.syncEntityMappings.where('localId').equals(close.id).count()).toBe(0)
    expect(await db.syncOutbox.count()).toBe(0)
  })
  it('keeps a locally created store Outbox untouched until cloud linking is approved', async () => {
    const rpc = vi.fn()
    vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)
    const timestamp = '2026-12-09T10:00:00.000Z'
    await db.stores.put({
      id: STORE_ID,
      storeId: STORE_ID,
      name: 'محل محلي',
      activity: 'grocery',
      role: 'owner',
      ownerUserId: 'local-user-id',
      syncStatus: 'pending_link',
      currencyCode: 'YER',
      preventNegativeStock: true,
      onboardingCompleted: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: 'pending-link-customer-001',
      payload: { schemaVersion: 1, customer: { id: 'local-customer-1' } },
    })

    const result = await processStoreSync(STORE_ID)

    expect(result.push).toMatchObject({ claimed: 0, synced: 0, failed: 0, remaining: 1 })
    expect(result.blockedReason).toBe('legacy_relink_required')
    expect(rpc).not.toHaveBeenCalled()
    expect(await db.syncOutbox.where('storeId').equals(STORE_ID).count()).toBe(1)
  })

  it('يبقي pending_link حاجزاً حتى عند وجود مؤشر مزامنة سابق', async () => {
    await db.stores.put({
      id: STORE_ID,
      storeId: STORE_ID,
      name: 'محل محلي لم يربط بعد',
      activity: 'grocery',
      role: 'owner',
      ownerUserId: 'local-user-id',
      syncStatus: 'pending_link',
      preventNegativeStock: true,
      onboardingCompleted: true,
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    })
    await db.syncCursors.put({
      storeId: STORE_ID,
      revision: 12,
      updatedAt: '2026-12-09T10:05:00.000Z',
    })
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: 'pending-link-with-cursor-event',
      payload: { schemaVersion: 1, customer: { id: 'pending-cursor-customer' } },
    })
    const rpc = vi.fn()
    vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)

    const result = await processStoreSync(STORE_ID)

    expect(result).toMatchObject({
      push: { claimed: 0, synced: 0, failed: 0, remaining: 1 },
      pulledTransactions: 0,
      pulledChanges: 0,
      revision: null,
      bootstrapped: false,
    })
    expect(rpc).not.toHaveBeenCalled()
    expect(await db.syncOutbox.toArray()).toMatchObject([{ status: 'pending', attempts: 0 }])
    expect(await db.syncCursors.get(STORE_ID)).toMatchObject({ revision: 12 })
  })

  it('retries first-link bootstrap with the original setup key and snapshot request key', async () => {
    const setupKey = '91000000-0000-4000-8000-000000000001'
    const timestamp = '2026-12-09T10:00:00.000Z'
    await db.stores.put({
      id: STORE_ID, storeId: STORE_ID, name: 'محل محلي', activity: 'grocery',
      role: 'owner', ownerUserId: 'local-user-id', syncStatus: 'pending_link',
      currencyCode: 'YER', preventNegativeStock: true, onboardingCompleted: true,
      createdAt: timestamp, updatedAt: timestamp,
    })
    await db.operations.put({
      id: 'setup-operation-1', storeId: 'setup', dateKey: '2026-12-09',
      operation: 'opening', idempotencyKey: setupKey, referenceId: STORE_ID,
      createdAt: timestamp, updatedAt: timestamp,
    })
    let snapshotAttempts = 0
    let linkAttempts = 0
    const rpc = vi.fn(async (name: string, _args: Record<string, unknown>) => {
      if (name === 'link_pending_store_for_current_user') {
        linkAttempts += 1
        return {
          data: {
            store_id: STORE_ID, owner_user_id: 'local-user-id',
            owner_membership_status: 'active', owner_membership_role: 'owner',
            currency_code: 'YER', protocol_version: 1,
            request_outcome: linkAttempts === 1 ? 'created' : 'replayed',
          },
          error: null,
        }
      }
      if (name === 'begin_store_snapshot') {
        snapshotAttempts += 1
        if (snapshotAttempts === 1) return { data: null, error: new Error('network unavailable') }
        return {
          data: {
            snapshot_id: 'snapshot-link-1', store_id: STORE_ID, total_rows: 1,
            base_revision: 7, created_at: timestamp, expires_at: '2026-12-10T10:00:00.000Z',
          },
          error: null,
        }
      }
      if (name === 'read_store_changes') {
        return {
          data: {
            store_id: STORE_ID, after_revision: 7, next_revision: 7,
            current_revision: 7, has_more: false, transactions: [],
          },
          error: null,
        }
      }
      if (name === 'finish_store_snapshot') {
        return { data: null, error: null }
      }
      throw new Error(`Unexpected RPC: ${name}`)
    })
    const auth = { getUser: vi.fn(async () => ({ data: { user: { id: 'local-user-id' } }, error: null })) }
    vi.mocked(getSupabaseClient).mockReturnValue({ auth, rpc } as never)

    await expect(processStoreSync(STORE_ID)).rejects.toThrow('network unavailable')
    expect(await db.stores.get(STORE_ID)).toMatchObject({ syncStatus: 'pending_link' })
    expect(await db.syncCursors.get(STORE_ID)).toBeUndefined()

    const result = await processStoreSync(STORE_ID)

    expect(result).toMatchObject({ bootstrapped: true, revision: 7, push: { remaining: 0 } })
    expect(await db.stores.get(STORE_ID)).toMatchObject({
      syncStatus: 'linked',
      syncBootstrap: {
        setupIdempotencyKey: setupKey,
        snapshotId: 'snapshot-link-1',
        snapshotRequestKey: `link-bootstrap:${setupKey}`,
        baseRevision: 7,
      },
    })
    expect(await db.syncCursors.get(STORE_ID)).toMatchObject({ revision: 7 })
    const linkCalls = rpc.mock.calls.filter(([name]) => name === 'link_pending_store_for_current_user')
    const snapshotCalls = rpc.mock.calls.filter(([name]) => name === 'begin_store_snapshot')
    expect(linkCalls).toHaveLength(2)
    expect(linkCalls[0][1]).toEqual(linkCalls[1][1])
    expect(linkCalls[0][1]).toMatchObject({ p_idempotency_key: setupKey, p_store_id: STORE_ID })
    expect(snapshotCalls).toHaveLength(2)
    expect(snapshotCalls[0][1]).toEqual(snapshotCalls[1][1])
    expect(snapshotCalls[0][1]).toMatchObject({ p_request_key: `link-bootstrap:${setupKey}` })
    expect(rpc).toHaveBeenCalledWith('finish_store_snapshot', {
      p_snapshot_id: 'snapshot-link-1',
    })
  })

  it('fails closed rather than recreating an expired snapshot request', async () => {
    const setupKey = '91000000-0000-4000-8000-000000000002'
    const timestamp = '2026-12-09T10:00:00.000Z'
    await db.stores.put({
      id: STORE_ID, storeId: STORE_ID, name: 'محل محلي', activity: 'grocery',
      role: 'owner', ownerUserId: 'local-user-id', syncStatus: 'pending_link',
      preventNegativeStock: true, createdAt: timestamp, updatedAt: timestamp,
      syncBootstrap: {
        setupIdempotencyKey: setupKey,
        snapshotRequestKey: `link-bootstrap:${setupKey}`,
        requestStartedAt: new Date(Date.now() - 21 * 60 * 60 * 1000).toISOString(),
      },
    })
    await db.operations.put({
      id: 'setup-operation-expired', storeId: 'setup', dateKey: '2026-12-09',
      operation: 'opening', idempotencyKey: setupKey, referenceId: STORE_ID,
      createdAt: timestamp, updatedAt: timestamp,
    })
    const rpc = vi.fn()
    const auth = { getUser: vi.fn(async () => ({ data: { user: { id: 'local-user-id' } }, error: null })) }
    vi.mocked(getSupabaseClient).mockReturnValue({ auth, rpc } as never)

    await expect(processStoreSync(STORE_ID)).rejects.toThrow('انتهت نافذة استعادة طلب اللقطة بأمان')
    expect(rpc).not.toHaveBeenCalled()
    expect(await db.syncOutbox.where('storeId').equals(STORE_ID).count()).toBe(0)
    expect(await db.stores.get(STORE_ID)).toMatchObject({ syncStatus: 'pending_link' })
  })

  it('blocks Outbox processing when the local store record is missing', async () => {
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: 'missing-local-store-event-001',
      payload: { schemaVersion: 1, customer: { id: 'missing-store-customer' } },
    })

    await expect(processStoreSync(STORE_ID))
      .rejects.toThrow('سجل المحل غير موجود على هذا الجهاز')

    expect(getSupabaseClient).not.toHaveBeenCalled()
    expect(await db.syncOutbox.toArray()).toMatchObject([{ status: 'pending', attempts: 0 }])
  })

  it('blocks an unlinked local store when no prior cloud cursor proves its binding', async () => {
    await db.stores.put({
      id: STORE_ID,
      storeId: STORE_ID,
      name: 'محل غير مربوط',
      activity: 'grocery',
      role: 'owner',
      ownerUserId: 'local-user-id',
      preventNegativeStock: true,
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    })

    await expect(processStoreSync(STORE_ID))
      .rejects.toThrow('لا يوجد ارتباط سحابي مؤكد')

    expect(getSupabaseClient).not.toHaveBeenCalled()
  })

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
    expect(await getSyncQueueSummary(STORE_ID)).toEqual({ pending: 0, processing: 0, conflict: 0, total: 0 })
  })

  it('syncs product variant creation, update and archive in dependency order', async () => {
    const rpc = mockRpc()
    const productId = '51100000-0000-4000-8000-000000000001'
    const variantId = '51100000-0000-4000-8000-000000000002'
    const product = { id: productId, storeId: STORE_ID, name: 'حذاء', archived: false }
    const created = {
      id: variantId, storeId: STORE_ID, productId, sku: 'SHOE-40',
      barcode: '6280000000400', size: '40', color: 'أسود', model: 'M1',
      attributes: { material: 'جلد' }, quantity: 0, stockValue: 0, unitCost: 0,
      retailPrice: 5000, wholesalePrice: 4500, reorderLevel: 2, archived: false,
    }
    const updated = { ...created, sku: 'SHOE-40-B', retailPrice: 5200 }
    const archived = { ...updated, archived: true }

    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: '51110000-0000-4000-8000-000000000001' })
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'productVariant.created',
      idempotencyKey: 'variant-create-phase12-001',
      payload: { schemaVersion: 1, variant: created, product },
      now: new Date('2026-12-10T10:00:00.000Z'),
    })
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'productVariant.updated',
      idempotencyKey: 'variant-update-phase12-001',
      payload: { schemaVersion: 1, variant: updated, baseVariant: created },
      now: new Date('2026-12-10T10:00:01.000Z'),
    })
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'productVariant.archived',
      idempotencyKey: 'variant-archive-phase12-001',
      payload: { schemaVersion: 1, variant: archived, baseVariant: updated },
      now: new Date('2026-12-10T10:00:02.000Z'),
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ claimed: 3, synced: 3, failed: 0, remaining: 0 })
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'apply_product_variant_sync_event',
      'apply_product_variant_maintenance_sync_event',
      'apply_product_variant_maintenance_sync_event',
    ])
    expect(rpc).toHaveBeenNthCalledWith(1, 'apply_product_variant_sync_event', expect.objectContaining({
      p_local_variant_id: variantId,
      p_remote_product_id: '51110000-0000-4000-8000-000000000001',
      p_event_key: 'variant-create-phase12-001',
      p_retail_price: 5000,
    }))
    expect(rpc).toHaveBeenNthCalledWith(2, 'apply_product_variant_maintenance_sync_event', expect.objectContaining({
      p_remote_variant_id: '86990000-0000-4000-8000-000000000001',
      p_remote_product_id: '51110000-0000-4000-8000-000000000001',
      p_local_variant_id: variantId,
      p_event_type: 'productVariant.updated',
      p_event_key: 'variant-update-phase12-001',
      p_expected_base: created,
      p_variant: updated,
    }))
    expect(rpc).toHaveBeenNthCalledWith(3, 'apply_product_variant_maintenance_sync_event', expect.objectContaining({
      p_remote_variant_id: '86990000-0000-4000-8000-000000000001',
      p_local_variant_id: variantId,
      p_event_type: 'productVariant.archived',
      p_event_key: 'variant-archive-phase12-001',
      p_expected_base: updated,
      p_variant: archived,
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'productVariant', variantId)).toMatchObject({
      remoteId: '86990000-0000-4000-8000-000000000001',
    })
  })

  it('keeps variant creation pending when its parent product has no remote mapping', async () => {
    const rpc = mockRpc()
    const variant = {
      id: '51200000-0000-4000-8000-000000000002',
      storeId: STORE_ID, productId: '51200000-0000-4000-8000-000000000001',
      size: '42', quantity: 0, stockValue: 0, retailPrice: 100, wholesalePrice: 90,
      reorderLevel: 0, archived: false,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'productVariant.created',
      idempotencyKey: 'variant-missing-parent-phase12-001',
      payload: { schemaVersion: 1, variant, product: { id: variant.productId, storeId: STORE_ID } },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 0, failed: 0, blockedByDependencies: 1, remaining: 1 })
    expect(rpc).not.toHaveBeenCalled()
    expect(await getSyncQueueSummary(STORE_ID)).toMatchObject({ pending: 1, total: 1 })
  })

  it('syncs variant damage and maps its stock movement separately', async () => {
    const rpc = mockRpc()
    const productId = '51300000-0000-4000-8000-000000000001'
    const variantId = '51300000-0000-4000-8000-000000000002'
    const damageId = '51300000-0000-4000-8000-000000000003'
    const movementId = '51300000-0000-4000-8000-000000000004'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: '51310000-0000-4000-8000-000000000001' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'productVariant', localId: variantId, remoteId: '51310000-0000-4000-8000-000000000002' })
    const product = { id: productId, storeId: STORE_ID, unit: 'piece' }
    const variant = { id: variantId, storeId: STORE_ID, productId, quantity: 4, stockValue: 160, unitCost: 40, archived: false }
    const damage = {
      id: damageId, storeId: STORE_ID, productId, variantId,
      dateKey: '2026-12-10', quantity: 1, cost: 40, note: 'تالف',
      idempotencyKey: 'variant-damage-phase12-001',
    }
    const movement = {
      id: movementId, storeId: STORE_ID, productId, variantId,
      referenceId: damageId, type: 'damage', quantityChange: -1, costImpact: -40,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'inventory.damage_created',
      idempotencyKey: damage.idempotencyKey,
      payload: { schemaVersion: 1, damage, product, variant, stockMovements: [movement] },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_inventory_damage_variant_sync_event', expect.objectContaining({
      p_local_damage_id: damageId,
      p_local_product_id: productId,
      p_local_variant_id: variantId,
      p_local_stock_movement_id: movementId,
      p_event_key: damage.idempotencyKey,
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'damage', damageId)).toMatchObject({ remoteId: '86980000-0000-4000-8000-000000000001' })
    expect(await getSyncEntityMapping(STORE_ID, 'stockMovement', movementId)).toMatchObject({ remoteId: '86980000-0000-4000-8000-000000000002' })
  })

  it('syncs a variant stock count and maps its generated stock movement', async () => {
    const rpc = mockRpc()
    const productId = '51400000-0000-4000-8000-000000000001'
    const variantId = '51400000-0000-4000-8000-000000000002'
    const countId = '51400000-0000-4000-8000-000000000003'
    const movementId = '51400000-0000-4000-8000-000000000004'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: '51410000-0000-4000-8000-000000000001' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'productVariant', localId: variantId, remoteId: '51410000-0000-4000-8000-000000000002' })
    const product = { id: productId, storeId: STORE_ID, unit: 'piece' }
    const variant = { id: variantId, storeId: STORE_ID, productId, quantity: 4, stockValue: 160, unitCost: 40, archived: false }
    const count = {
      id: countId, storeId: STORE_ID, productId, variantId,
      dateKey: '2026-12-10', systemQuantity: 4, actualQuantity: 6,
      difference: 2, costImpact: 80, note: 'زيادة جرد',
      idempotencyKey: 'variant-count-phase12-001',
    }
    const movement = {
      id: movementId, storeId: STORE_ID, productId, variantId,
      referenceId: countId, type: 'count', quantityChange: 2, costImpact: 80,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'inventory.stock_count_created',
      idempotencyKey: count.idempotencyKey,
      payload: { schemaVersion: 1, count, product, variant, stockMovements: [movement] },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_stock_count_variant_sync_event', expect.objectContaining({
      p_local_count_id: countId,
      p_local_product_id: productId,
      p_local_variant_id: variantId,
      p_local_stock_movement_id: movementId,
      p_expected_system_quantity: 4,
      p_expected_difference: 2,
      p_expected_cost_impact: 80,
      p_event_key: count.idempotencyKey,
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'stockCount', countId)).toMatchObject({ remoteId: '86970000-0000-4000-8000-000000000001' })
    expect(await getSyncEntityMapping(STORE_ID, 'stockMovement', movementId)).toMatchObject({ remoteId: '86970000-0000-4000-8000-000000000002' })
  })

  it('maps the remote product variant into a sale line without changing its unit snapshots', async () => {
    const rpc = mockRpc()
    const productId = '51500000-0000-4000-8000-000000000001'
    const variantId = '51500000-0000-4000-8000-000000000002'
    const saleId = '51500000-0000-4000-8000-000000000003'
    const lineId = '51500000-0000-4000-8000-000000000004'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'cashAccount', localId: 'variant-cash-account', remoteId: 'variant-cash-account' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: '51510000-0000-4000-8000-000000000001' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'productVariant', localId: variantId, remoteId: '51510000-0000-4000-8000-000000000002' })
    const sale = {
      id: saleId, storeId: STORE_ID, dateKey: '2026-12-10',
      customerId: null, subtotal: 5000, discount: 0, total: 5000,
      cashPaid: 5000, creditPaid: 0, status: 'confirmed',
      idempotencyKey: 'variant-sale-line-phase12-001',
      lines: [{
        lineId, productId, variantId, variantLabelSnapshot: '40 / أسود',
        categorySnapshot: 'أحذية', quantity: 1, enteredQuantity: 1,
        enteredUnit: 'piece', conversionFactorSnapshot: 1,
        unitPrice: 5000, lineTotal: 5000, cost: 1000,
      }],
    }
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'sale.created',
      idempotencyKey: sale.idempotencyKey,
      payload: { schemaVersion: 1, sale, debts: [], cashAccount: { id: 'variant-cash-account' }, stockMovements: [{ id: 'variant-stock', storeId: STORE_ID, referenceId: saleId, sourceLineId: lineId, productId, variantId, type: 'sale', quantityChange: -1, costImpact: -1000 }], cashMovements: [{ id: 'variant-cash', storeId: STORE_ID, referenceId: saleId, type: 'sale', amount: 5000, direction: 'in' }] },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_sale_sync_event', expect.objectContaining({
      p_lines: [{
        line_id: lineId,
        product_id: '51510000-0000-4000-8000-000000000001',
        variant_id: '51510000-0000-4000-8000-000000000002',
        variant_label_snapshot: '40 / أسود',
        category_snapshot: 'أحذية',
        quantity: 1,
        entered_quantity: 1,
        entered_unit: 'piece',
        conversion_factor_snapshot: 1,
        unit_price: 5000,
        line_total: 5000,
      }],
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'saleLine', lineId)).toMatchObject({ remoteId: lineId })
  })

  it('syncs a product archive through the optimistic catalog guard', async () => {
    const rpc = mockRpc()
    const productId = '50900000-0000-4000-8000-000000000001'
    const baseProduct = {
      id: productId, storeId: STORE_ID, name: 'صنف قبل الأرشفة',
      quantity: 0, stockValue: 0, archived: false,
    }
    const product = { ...baseProduct, archived: true }
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'product.archived',
      idempotencyKey: 'product-archive-phase12-001',
      payload: { schemaVersion: 1, product, baseProduct },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_catalog_sync_event_with_conflict_guard', expect.objectContaining({
      p_event_type: 'product.archived',
      p_local_id: productId,
      p_event_key: 'product-archive-phase12-001',
      p_entity: product,
      p_base_entity: baseProduct,
    }))
  })

  it('syncs the opening cash account and records its remote identity', async () => {
    const rpc = mockRpc()
    const accountId = '50800000-0000-4000-8000-000000000001'
    const account = {
      id: accountId, storeId: STORE_ID,
      openingBalance: 2500, balance: 2500,
      openedDateKey: '2026-12-10',
    }
    await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'cash.opening_created',
      idempotencyKey: 'cash-opening-phase12-001',
      payload: { schemaVersion: 1, account },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_cash_opening_sync_event', expect.objectContaining({
      p_local_cash_account_id: accountId,
      p_opening_balance: 2500,
      p_date_key: '2026-12-10',
      p_event_key: 'cash-opening-phase12-001',
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'cashAccount', accountId)).toMatchObject({
      remoteId: '20000000-0000-4000-8000-000000000001',
    })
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

  it('uses the optimistic conflict RPC for product edits and sends the prior catalog state', async () => {
    const rpc = mockRpc()
    const productId = '51000000-0000-4000-8000-000000000001'
    const baseProduct = {
      id: productId, storeId: STORE_ID, name: 'اسم سابق',
      barcode: 'BASE', unitBarcode: 'UNIT', cartonBarcode: 'CARTON',
      category: 'عام', quantity: 5, unit: 'piece', unitsPerCarton: 12,
      stockValue: 500, lastKnownCost: 100, retailPrice: 150,
      wholesalePrice: 130, reorderLevel: 1, archived: false,
      createdAt: '2026-12-08T10:00:00.000Z',
      updatedAt: '2026-12-08T10:00:00.000Z',
    }
    const product = { ...baseProduct, name: 'اسم جديد', retailPrice: 175, updatedAt: '2026-12-08T10:01:00.000Z' }
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'product.updated',
      idempotencyKey: 'product-updated-conflict-worker-001',
      payload: { schemaVersion: 1, product, baseProduct },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith(
      'apply_catalog_sync_event_with_conflict_guard',
      expect.objectContaining({
        p_event_type: 'product.updated',
        p_local_id: productId,
        p_entity: product,
        p_base_entity: baseProduct,
      }),
    )
    expect(await getSyncEntityMapping(STORE_ID, 'product', productId)).toMatchObject({ remoteId: productId })
  })

  it('lets the owner accept the server version of a conflicted product', async () => {
    const productId = '52000000-0000-4000-8000-000000000001'
    const remoteProductId = '52000000-0000-4000-8000-000000000099'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: remoteProductId })
    await db.products.add({
      id: productId, storeId: STORE_ID, name: 'تعديل محلي', quantity: 5,
      unit: 'piece', unitsPerCarton: 1, stockValue: 500, lastKnownCost: 100,
      retailPrice: 175, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: '2026-12-08T10:00:00.000Z', updatedAt: '2026-12-08T10:01:00.000Z',
    })
    const rpc = vi.fn().mockResolvedValue({
        data: {
          id: remoteProductId, store_id: STORE_ID, name: 'نسخة الجهاز الآخر',
          quantity: 7, unit: 'piece', units_per_carton: 1, stock_value: 700,
          last_known_cost: 100, retail_price: 160, wholesale_price: 130,
          reorder_level: 0, archived: false,
          created_at: '2026-12-08T10:00:00.000Z', updated_at: '2026-12-08T10:02:00.000Z',
        },
        error: null,
      })
    vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)
    const event = await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'product.updated',
      idempotencyKey: 'product-conflict-keep-remote-001',
      payload: {
        schemaVersion: 1,
        product: { id: productId, storeId: STORE_ID, name: 'تعديل محلي' },
        baseProduct: { id: productId, storeId: STORE_ID, name: 'نسخة قديمة' },
      },
    })
    const [claimed] = await claimSyncEvents(STORE_ID, 1)
    await releaseSyncEvent(event.id, claimed.leaseToken!, {
      message: 'catalog_conflict_product_changed_on_another_device',
    })

    expect(await getProductSyncConflict(STORE_ID)).toMatchObject({ id: event.id, status: 'conflict' })
    await resolveProductSyncConflict(STORE_ID, event.id, 'keep_remote')
    expect(rpc).toHaveBeenCalledWith('read_product_sync_base', { p_store_id: STORE_ID, p_product_id: remoteProductId })
    expect(await getProductSyncConflict(STORE_ID)).toBeUndefined()
    expect(await db.syncOutbox.get(event.id)).toBeUndefined()
    expect(await db.products.get(productId)).toMatchObject({
      name: 'نسخة الجهاز الآخر', quantity: 7, retailPrice: 160,
    })
  })

  it('does not offer a destructive catalog resolution for a permanent validation failure', async () => {
    const event = await enqueueSyncEvent({ storeId: STORE_ID, eventType: 'product.updated',
      idempotencyKey: 'permanent-product-event', payload: { schemaVersion: 1, product: { id: 'p1', storeId: STORE_ID } } })
    await db.syncOutbox.update(event.id, { status: 'conflict', failureCategory: 'permanent', lastError: 'invalid_product_name' })
    expect(await getProductSyncConflict(STORE_ID)).toBeUndefined()
    await expect(resolveProductSyncConflict(STORE_ID, event.id, 'keep_remote')).rejects.toThrow('لم يعد تعارض')
    expect(getSupabaseClient).not.toHaveBeenCalled()
    expect(await db.syncOutbox.get(event.id)).toMatchObject({ status: 'conflict', failureCategory: 'permanent' })
  })

  it('does not replace local product inventory while a related sale remains queued', async () => {
    const productId = '52000000-0000-4000-8000-000000000002'
    const at = '2026-12-08T10:00:00.000Z'
    const product = { id: productId, storeId: STORE_ID, name: 'local', quantity: 2,
      unit: 'piece' as const, unitsPerCarton: 1, stockValue: 200, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false, createdAt: at, updatedAt: at }
    await db.products.add(product)
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    const event = await enqueueSyncEvent({ storeId: STORE_ID, eventType: 'product.updated',
      idempotencyKey: 'catalog-conflict-dependent-sale', payload: { schemaVersion: 1, product } })
    await db.syncOutbox.update(event.id, { status: 'conflict', failureCategory: 'business_conflict',
      lastError: 'catalog_conflict_product_changed_on_another_device' })
    const sale = await enqueueSyncEvent({ storeId: STORE_ID, eventType: 'sale.created',
      idempotencyKey: 'dependent-sale-event', payload: { schemaVersion: 1, sale: { lines: [{ productId }] } } })
    const rpc = vi.fn().mockResolvedValue({
      data: { id: productId, store_id: STORE_ID, name: 'remote', quantity: 5, stock_value: 500 }, error: null,
    })
    vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)
    await expect(resolveProductSyncConflict(STORE_ID, event.id, 'keep_remote')).rejects.toThrow('عمليات محلية مرتبطة')
    expect(await db.products.get(productId)).toEqual(product)
    expect(await db.syncOutbox.get(event.id)).toMatchObject({ status: 'conflict' })
    expect(await db.syncOutbox.get(sale.id)).toEqual(sale)
  })

  it('refreshes the server base before retrying a product edit the owner chooses to keep', async () => {
    const productId = '53000000-0000-4000-8000-000000000001'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    const event = await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'product.updated',
      idempotencyKey: 'product-conflict-keep-local-001',
      payload: {
        schemaVersion: 1,
        product: { id: productId, storeId: STORE_ID, name: 'تعديل محلي' },
        baseProduct: { id: productId, storeId: STORE_ID, name: 'نسخة قديمة' },
      },
    })
    const [claimed] = await claimSyncEvents(STORE_ID, 1)
    await releaseSyncEvent(event.id, claimed.leaseToken!, {
      message: 'catalog_conflict_product_changed_on_another_device',
    })

    const rpc = vi.fn().mockResolvedValue({
        data: {
          id: productId, store_id: STORE_ID, name: 'نسخة الخادم',
          unit: 'piece', units_per_carton: 1, quantity: 8, stock_value: 800,
          last_known_cost: 100, retail_price: 160, wholesale_price: 140,
          reorder_level: 1, archived: false,
        },
        error: null,
      })
    vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)

    await resolveProductSyncConflict(STORE_ID, event.id, 'keep_local')

    const retried = await db.syncOutbox.get(event.id)
    expect(retried).toMatchObject({
      status: 'pending',
      attempts: 0,
      payload: {
        product: { name: 'تعديل محلي' },
        baseProduct: {
          id: productId, storeId: STORE_ID, name: 'نسخة الخادم',
          quantity: 8, retailPrice: 160, wholesalePrice: 140,
        },
      },
    })
    expect(await getProductSyncConflict(STORE_ID)).toBeUndefined()
  })

  it('syncs inventory damage and its stock movement', async () => {
    const rpc = mockRpc()
    const productId = '86870000-0000-4000-8000-000000000001'
    const damageId = '86870000-0000-4000-8000-000000000002'
    const movementId = '86870000-0000-4000-8000-000000000003'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    const product = { id: productId, storeId: STORE_ID, name: 'منتج اختبار' }
    const damage = {
      id: damageId, storeId: STORE_ID, dateKey: '2026-12-08',
      productId, quantity: 2, cost: 50, note: 'تالف',
      idempotencyKey: 'damage-worker-event-001',
    }
    const movement = {
      id: movementId, storeId: STORE_ID, dateKey: '2026-12-08',
      productId, type: 'damage', quantityChange: -2,
      costImpact: -50, referenceId: damageId,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'inventory.damage_created',
      idempotencyKey: damage.idempotencyKey,
      payload: { schemaVersion: 1, damage, product, stockMovements: [movement] },
    })
    const result = await processSyncQueue(STORE_ID)
    expect(await db.syncOutbox.toArray()).toHaveLength(0)
    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_inventory_damage_sync_event', expect.objectContaining({
      p_local_damage_id: damageId,
      p_local_stock_movement_id: movementId,
      p_local_product_id: productId,
      p_quantity: 2,
      p_expected_cost: 50,
      p_event_key: damage.idempotencyKey,
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'damage', damageId)).toMatchObject({
      remoteId: '86880000-0000-4000-8000-000000000001',
    })
    expect(await getSyncEntityMapping(STORE_ID, 'stockMovement', movementId)).toMatchObject({
      remoteId: '86880000-0000-4000-8000-000000000002',
    })
  })

  it('syncs a stock count with a negative stock adjustment', async () => {
    const rpc = mockRpc()
    const productId = '86871000-0000-4000-8000-000000000001'
    const countId = '86871000-0000-4000-8000-000000000002'
    const movementId = '86871000-0000-4000-8000-000000000003'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    const product = { id: productId, storeId: STORE_ID, name: 'منتج جرد' }
    const count = {
      id: countId, storeId: STORE_ID, dateKey: '2026-12-08',
      productId, systemQuantity: 10, actualQuantity: 8,
      difference: -2, costImpact: -100, note: 'جرد فعلي',
      idempotencyKey: 'count-worker-event-001',
    }
    const movement = {
      id: movementId, storeId: STORE_ID, dateKey: '2026-12-08',
      productId, type: 'count', quantityChange: -2,
      costImpact: -100, referenceId: countId,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'inventory.stock_count_created',
      idempotencyKey: count.idempotencyKey,
      payload: { schemaVersion: 1, count, product, stockMovements: [movement] },
    })
    const result = await processSyncQueue(STORE_ID)
    expect(await db.syncOutbox.toArray()).toHaveLength(0)
    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_stock_count_sync_event', expect.objectContaining({
      p_local_count_id: countId,
      p_local_stock_movement_id: movementId,
      p_local_product_id: productId,
      p_actual_quantity: 8,
      p_expected_system_quantity: 10,
      p_expected_difference: -2,
      p_expected_cost_impact: -100,
      p_event_key: count.idempotencyKey,
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'stockCount', countId)).toMatchObject({
      remoteId: '86890000-0000-4000-8000-000000000001',
    })
    expect(await getSyncEntityMapping(STORE_ID, 'stockMovement', movementId)).toMatchObject({
      remoteId: '86890000-0000-4000-8000-000000000002',
    })
  })

  it('syncs a cancelled sale using the existing server invoice mapping', async () => {
    const rpc = mockRpc()
    const saleId = '86920000-0000-4000-8000-000000000002'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'sale', localId: saleId, remoteId: '86920000-0000-4000-8000-000000000001' })
    const sale = { id: saleId, storeId: STORE_ID, status: 'cancelled' }
    const audit = {
      id: '86920000-0000-4000-8000-000000000003',
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      action: 'sale_cancel',
      referenceId: saleId,
      reason: 'إدخال خاطئ',
      idempotencyKey: 'sale-cancel-worker-event-001',
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'sale.cancelled',
      idempotencyKey: audit.idempotencyKey,
      payload: { schemaVersion: 1, sale, audit, cashMovements: [] },
    })
    const result = await processSyncQueue(STORE_ID)
    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_sale_cancel_sync_event', expect.objectContaining({
      p_local_sale_id: saleId,
      p_reason: 'إدخال خاطئ',
    }))
  })

  it('syncs a cancelled purchase using the existing server invoice mapping', async () => {
    const rpc = mockRpc()
    const purchaseId = '86930000-0000-4000-8000-000000000002'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'purchase', localId: purchaseId, remoteId: '86930000-0000-4000-8000-000000000001' })
    const purchase = { id: purchaseId, storeId: STORE_ID, status: 'cancelled' }
    const audit = {
      id: '86930000-0000-4000-8000-000000000003',
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      action: 'purchase_cancel',
      referenceId: purchaseId,
      reason: 'شراء مكرر',
      idempotencyKey: 'purchase-cancel-worker-event-001',
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'purchase.cancelled',
      idempotencyKey: audit.idempotencyKey,
      payload: { schemaVersion: 1, purchase, audit, cashMovements: [] },
    })
    const result = await processSyncQueue(STORE_ID)
    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_purchase_cancel_sync_event', expect.objectContaining({
      p_local_purchase_id: purchaseId,
      p_reason: 'شراء مكرر',
    }))
  })

  it('syncs a credit sale return against its exact source invoice line and debt', async () => {
    const rpc = mockRpc()
    const saleId = '86800000-0000-4000-8000-000000000001'
    const saleReturnId = '86800000-0000-4000-8000-000000000002'
    const saleLineId = '86800000-0000-4000-8000-000000000003'
    const productId = '86800000-0000-4000-8000-000000000004'
    const customerId = '86800000-0000-4000-8000-000000000005'
    const debtId = '86800000-0000-4000-8000-000000000006'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'sale', localId: saleId, remoteId: '86900000-0000-4000-8000-000000000001' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'debt', localId: debtId, remoteId: '86900000-0000-4000-8000-000000000002' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'saleLine', localId: saleLineId, remoteId: '86900000-0000-4000-8000-000000000003' })

    const sale = { id: saleId, storeId: STORE_ID, customerId }
    const saleReturn = {
      id: saleReturnId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      saleId,
      lines: [{ saleLineId, productId, quantity: 1, amount: 100, cost: 40 }],
      totalAmount: 100,
      refundMode: 'credit',
      idempotencyKey: 'sale-return-worker-event-001',
    }
    const debt = {
      id: debtId,
      storeId: STORE_ID,
      partyType: 'customer',
      partyId: customerId,
      referenceId: saleId,
      originalAmount: 500,
      remainingAmount: 400,
      settled: false,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'sale_return.created',
      idempotencyKey: saleReturn.idempotencyKey,
      payload: { schemaVersion: 1, saleReturn, sale, debts: [debt], cashMovements: [] },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_sale_return_sync_event', expect.objectContaining({
      p_local_return_id: saleReturnId,
      p_local_sale_id: saleId,
      p_local_debt_id: debtId,
      p_refund_mode: 'credit',
      p_lines: [{ sale_line_id: '86900000-0000-4000-8000-000000000003', quantity: 1 }],
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'saleReturn', saleReturnId)).toMatchObject({
      remoteId: '86600000-0000-4000-8000-000000000001',
    })
  })

  it('syncs a cash sale return with explicit negative-cash approval using the dedicated RPC', async () => {
    const rpc = mockRpc()
    const saleId = '86820000-0000-4000-8000-000000000001'
    const saleReturnId = '86820000-0000-4000-8000-000000000002'
    const saleLineId = '86820000-0000-4000-8000-000000000003'
    const productId = '86820000-0000-4000-8000-000000000004'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'sale', localId: saleId, remoteId: saleId })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'saleLine', localId: saleLineId, remoteId: saleLineId })
    const sale = { id: saleId, storeId: STORE_ID, customerId: null }
    const saleReturn = {
      id: saleReturnId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      saleId,
      lines: [{ saleLineId, productId, quantity: 1, amount: 100, cost: 40 }],
      totalAmount: 100,
      refundMode: 'cash',
      idempotencyKey: 'sale-return-negative-cash-001',
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'sale_return.created',
      idempotencyKey: saleReturn.idempotencyKey,
      payload: { schemaVersion: 1, saleReturn, sale, allowNegativeCash: true, debts: [], cashMovements: [] },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_sale_return_sync_event_with_negative_cash', expect.objectContaining({
      p_local_return_id: saleReturnId, p_refund_mode: 'cash',
      p_event_key: saleReturn.idempotencyKey,
    }))
  })

  it('syncs a purchase return using mixed debt-first settlement', async () => {
    const rpc = mockRpc()
    const purchaseId = '86810000-0000-4000-8000-000000000001'
    const returnId = '86810000-0000-4000-8000-000000000002'
    const lineId = '86810000-0000-4000-8000-000000000003'
    const productId = '86810000-0000-4000-8000-000000000004'
    const supplierId = '86810000-0000-4000-8000-000000000005'
    const debtId = '86810000-0000-4000-8000-000000000006'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'purchase', localId: purchaseId, remoteId: '86910000-0000-4000-8000-000000000001' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'debt', localId: debtId, remoteId: '86910000-0000-4000-8000-000000000002' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'purchaseLine', localId: lineId, remoteId: '86910000-0000-4000-8000-000000000003' })

    const purchase = { id: purchaseId, storeId: STORE_ID, supplierId }
    const purchaseReturn = {
      id: returnId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      purchaseId,
      lines: [{ purchaseLineId: lineId, productId, quantity: 1, amount: 100 }],
      totalAmount: 100,
      idempotencyKey: 'purchase-return-worker-event-001',
    }
    const debt = {
      id: debtId,
      storeId: STORE_ID,
      partyType: 'supplier',
      partyId: supplierId,
      referenceId: purchaseId,
      originalAmount: 200,
      remainingAmount: 0,
      settled: true,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'purchase_return.created',
      idempotencyKey: purchaseReturn.idempotencyKey,
      payload: { schemaVersion: 1, purchaseReturn, purchase, debts: [debt], cashMovements: [] },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_purchase_return_sync_event', expect.objectContaining({
      p_local_return_id: returnId,
      p_local_purchase_id: purchaseId,
      p_settlement_mode: 'mixed',
      p_lines: [{ purchase_line_id: '86910000-0000-4000-8000-000000000003', quantity: 1 }],
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'purchaseReturn', returnId)).toMatchObject({
      remoteId: '86700000-0000-4000-8000-000000000001',
    })
  })

  it('syncs an explicitly approved negative-cash withdrawal', async () => {
    const rpc = mockRpc()
    const cashId = '87500000-0000-4000-8000-000000000001'
    const movementId = '87500000-0000-4000-8000-000000000002'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'cashAccount', localId: cashId, remoteId: cashId })
    const movement = {
      id: movementId, storeId: STORE_ID, dateKey: '2026-12-08',
      type: 'withdrawal', amount: 50, direction: 'out',
      referenceId: cashId, description: 'سحب معتمد',
    }
    const operation = {
      id: '87500000-0000-4000-8000-000000000003',
      storeId: STORE_ID, operation: 'withdrawal',
      idempotencyKey: 'withdrawal-worker-event-001', referenceId: movementId,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'cash.withdrawal_created',
      idempotencyKey: operation.idempotencyKey,
      payload: {
        schemaVersion: 1, movement,
        cashAccount: { id: cashId, storeId: STORE_ID, balance: -50 },
        allowNegativeCash: true, operation,
      },
    })
    const result = await processSyncQueue(STORE_ID)
    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_cash_withdrawal_sync_event', expect.objectContaining({
      p_local_cash_movement_id: movementId, p_amount: 50, p_allow_negative: true,
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'cashMovement', movementId)).toMatchObject({
      remoteId: '86500000-0000-4000-8000-000000000001',
    })
  })

  it.each([false, true])('syncs an expense with cash policy %s and maps its cash movement', async (allowNegativeCash) => {
    const rpc = mockRpc()
    const cashId = '87000000-0000-4000-8000-000000000001'
    const expenseId = '87000000-0000-4000-8000-000000000002'
    const movementId = '87000000-0000-4000-8000-000000000003'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'cashAccount', localId: cashId, remoteId: cashId })

    const expense = {
      id: expenseId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      amount: 75,
      category: 'نقل',
      note: 'أجرة نقل',
    }
    const movement = {
      id: movementId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      type: 'expense',
      amount: 75,
      direction: 'out',
      referenceId: expenseId,
      description: 'نقل',
    }
    const operation = {
      id: '87000000-0000-4000-8000-000000000004',
      storeId: STORE_ID,
      operation: 'expense',
      idempotencyKey: 'expense-worker-event-001',
      referenceId: expenseId,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'expense.created',
      idempotencyKey: operation.idempotencyKey,
      payload: {
        schemaVersion: 1,
        expense,
        ...(allowNegativeCash ? { allowNegativeCash: true } : {}),
        cashMovements: [movement],
        cashAccount: { id: cashId },
        operation,
      },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith(allowNegativeCash ? 'apply_expense_sync_event_with_negative_cash' : 'apply_expense_sync_event', expect.objectContaining({
      p_local_expense_id: expenseId,
      p_local_cash_movement_id: movementId,
      p_amount: 75,
      p_category: 'نقل',
      p_note: 'أجرة نقل',
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'expense', expenseId)).toMatchObject({
      remoteId: '85000000-0000-4000-8000-000000000001',
    })
    expect(await getSyncEntityMapping(STORE_ID, 'cashMovement', movementId)).toMatchObject({
      remoteId: '86000000-0000-4000-8000-000000000001',
    })
  })

  it.each([false, true])('syncs a payment preserving debt mapping and explicit cash policy %s', async (allowNegativeCash) => {
    const rpc = mockRpc()
    const customerId = '88000000-0000-4000-8000-000000000001'
    const paymentId = '88000000-0000-4000-8000-000000000002'
    const debtOne = '88000000-0000-4000-8000-000000000003'
    const debtTwo = '88000000-0000-4000-8000-000000000004'
    const allocationOne = '88000000-0000-4000-8000-000000000005'
    const allocationTwo = '88000000-0000-4000-8000-000000000006'
    const cashId = '88000000-0000-4000-8000-000000000007'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: allowNegativeCash ? 'supplier' : 'customer', localId: customerId, remoteId: customerId })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'debt', localId: debtOne, remoteId: '89000000-0000-4000-8000-000000000001' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'debt', localId: debtTwo, remoteId: '89000000-0000-4000-8000-000000000002' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'cashAccount', localId: cashId, remoteId: cashId })

    const payment = {
      id: paymentId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      partyType: allowNegativeCash ? 'supplier' : 'customer',
      partyId: customerId,
      amount: 150,
      channel: 'cash',
      note: 'دفعة اختبار',
      idempotencyKey: 'payment-worker-event-001',
    }
    const party = { id: customerId, storeId: STORE_ID, name: 'عميل' }
    const allocations = [
      { id: allocationOne, storeId: STORE_ID, paymentId, debtId: debtOne, allocationOrder: 0, amount: 100 },
      { id: allocationTwo, storeId: STORE_ID, paymentId, debtId: debtTwo, allocationOrder: 1, amount: 50 },
    ]
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'payment.created',
      idempotencyKey: payment.idempotencyKey,
      payload: {
        schemaVersion: 1,
        payment,
        party,
        ...(allowNegativeCash ? { allowNegativeCash: true } : {}),
        allocations,
        debts: [],
        cashMovements: [{ id: 'payment-cash-movement' }],
        cashAccount: { id: cashId },
      },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith(allowNegativeCash ? 'apply_payment_sync_event_with_negative_cash' : 'apply_payment_sync_event', expect.objectContaining({
      p_local_payment_id: paymentId,
      p_party_id: customerId,
      p_amount: 150,
      p_allocations: [
        {
          allocation_id: allocationOne,
          allocation_order: 1,
          debt_id: '89000000-0000-4000-8000-000000000001',
          amount: 100,
        },
        {
          allocation_id: allocationTwo,
          allocation_order: 2,
          debt_id: '89000000-0000-4000-8000-000000000002',
          amount: 50,
        },
      ],
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'payment', paymentId)).toMatchObject({
      remoteId: '84000000-0000-4000-8000-000000000001',
    })
    expect(await getSyncEntityMapping(STORE_ID, 'paymentAllocation', allocationOne)).toMatchObject({ remoteId: allocationOne })
    expect(await getSyncEntityMapping(STORE_ID, 'paymentAllocation', allocationTwo)).toMatchObject({ remoteId: allocationTwo })
  })

  it('syncs a mixed cash and credit sale with source-line and debt mappings', async () => {
    const rpc = mockRpc()
    const productId = '90000000-0000-4000-8000-000000000001'
    const customerId = '90000000-0000-4000-8000-000000000002'
    const saleId = '90000000-0000-4000-8000-000000000003'
    const lineId = '90000000-0000-4000-8000-000000000004'
    const debtId = '90000000-0000-4000-8000-000000000005'
    const cashId = '90000000-0000-4000-8000-000000000006'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: '90010000-0000-4000-8000-000000000001' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'customer', localId: customerId, remoteId: '90010000-0000-4000-8000-000000000002' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'cashAccount', localId: cashId, remoteId: cashId })

    const sale = {
      id: saleId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      customerId,
      subtotal: 100,
      discount: 0,
      total: 100,
      cashPaid: 50,
      creditPaid: 50,
      status: 'confirmed',
      idempotencyKey: 'sale-worker-event-001',
      lines: [{
        lineId,
        productId,
        quantity: 1,
        enteredQuantity: 1,
        enteredUnit: 'piece',
        unitPrice: 100,
        lineTotal: 100,
        cost: 40,
        costKnown: true,
      }],
    }
    const debt = {
      id: debtId,
      storeId: STORE_ID,
      partyType: 'customer',
      partyId: customerId,
      referenceId: saleId,
      originalAmount: 50,
      remainingAmount: 50,
      dateKey: '2026-12-08',
      settled: false,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'sale.created',
      idempotencyKey: sale.idempotencyKey,
      payload: {
        schemaVersion: 1,
        sale,
        debts: [debt],
        stockMovements: [{ id: 'sale-stock-1', storeId: STORE_ID, referenceId: saleId, sourceLineId: lineId, productId, type: 'sale', quantityChange: -1, costImpact: -40 }],
        cashMovements: [{ id: 'cash-movement-1', storeId: STORE_ID, referenceId: saleId, type: 'sale', amount: 50, direction: 'in' }],
        cashAccount: { id: cashId },
      },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_sale_sync_event', expect.objectContaining({
      p_local_sale_id: saleId,
      p_local_debt_id: debtId,
      p_customer_id: '90010000-0000-4000-8000-000000000002',
      p_lines: [{
        line_id: lineId,
        product_id: '90010000-0000-4000-8000-000000000001',
        quantity: 1,
        entered_quantity: 1,
        entered_unit: 'piece',
        conversion_factor_snapshot: null,
        unit_price: 100,
        line_total: 100,
        variant_id: null,
        variant_label_snapshot: null,
        category_snapshot: 'غير مصنف',
      }],
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'sale', saleId)).toMatchObject({
      remoteId: '80000000-0000-4000-8000-000000000001',
    })
    expect(await getSyncEntityMapping(STORE_ID, 'saleLine', lineId)).toMatchObject({ remoteId: lineId })
    expect(await getSyncEntityMapping(STORE_ID, 'stockMovement', 'sale-stock-1')).toMatchObject({ remoteId: 'stock-' + lineId })
    expect(await getSyncEntityMapping(STORE_ID, 'cashMovement', 'cash-movement-1')).toMatchObject({ remoteId: 'cash-' + sale.idempotencyKey })
    expect(await getSyncEntityMapping(STORE_ID, 'debt', debtId)).toMatchObject({
      remoteId: '81000000-0000-4000-8000-000000000001',
    })
  })

  it('rejects a sale debt that references a different customer before RPC', async () => {
    const rpc = mockRpc()
    const productId = '92000000-0000-4000-8000-000000000001'
    const customerId = '92000000-0000-4000-8000-000000000002'
    const wrongCustomerId = '92000000-0000-4000-8000-000000000003'
    const saleId = '92000000-0000-4000-8000-000000000004'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'customer', localId: customerId, remoteId: customerId })

    const sale = {
      id: saleId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      customerId,
      subtotal: 100,
      discount: 0,
      total: 100,
      cashPaid: 0,
      creditPaid: 100,
      status: 'confirmed',
      idempotencyKey: 'sale-worker-invalid-debt-001',
      lines: [{
        lineId: '92000000-0000-4000-8000-000000000005',
        productId,
        quantity: 1,
        enteredQuantity: 1,
        enteredUnit: 'piece',
        unitPrice: 100,
        lineTotal: 100,
        cost: 40,
        costKnown: true,
      }],
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'sale.created',
      idempotencyKey: sale.idempotencyKey,
      payload: {
        schemaVersion: 1,
        sale,
        debts: [{
          id: '92000000-0000-4000-8000-000000000006',
          storeId: STORE_ID,
          partyType: 'customer',
          partyId: wrongCustomerId,
          referenceId: saleId,
          originalAmount: 100,
          remainingAmount: 100,
          settled: false,
        }],
        cashMovements: [],
      },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 0, failed: 1, remaining: 1 })
    expect(rpc).not.toHaveBeenCalled()
    const [queued] = await db.syncOutbox.toArray()
    expect(queued.lastError).toContain('لا يطابق الطرف')
  })

  it('syncs a credit purchase with supplier, invoice-line and debt mappings', async () => {
    const rpc = mockRpc()
    const productId = '91000000-0000-4000-8000-000000000001'
    const variantId = '91000000-0000-4000-8000-000000000006'
    const supplierId = '91000000-0000-4000-8000-000000000002'
    const purchaseId = '91000000-0000-4000-8000-000000000003'
    const lineId = '91000000-0000-4000-8000-000000000004'
    const debtId = '91000000-0000-4000-8000-000000000005'
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: '91010000-0000-4000-8000-000000000001' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'productVariant', localId: variantId, remoteId: '91010000-0000-4000-8000-000000000006' })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'supplier', localId: supplierId, remoteId: '91010000-0000-4000-8000-000000000002' })

    const purchase = {
      id: purchaseId,
      storeId: STORE_ID,
      dateKey: '2026-12-08',
      supplierId,
      total: 200,
      cashPaid: 0,
      creditPaid: 200,
      status: 'confirmed',
      idempotencyKey: 'purchase-worker-event-001',
      lines: [{
        lineId,
        productId,
        variantId,
        variantLabelSnapshot: 'M / أزرق',
        quantity: 2,
        enteredQuantity: 2,
        enteredUnit: 'piece',
        conversionFactorSnapshot: 1,
        unitCost: 100,
        lineTotal: 200,
      }],
    }
    const debt = {
      id: debtId,
      storeId: STORE_ID,
      partyType: 'supplier',
      partyId: supplierId,
      referenceId: purchaseId,
      originalAmount: 200,
      remainingAmount: 200,
      dateKey: '2026-12-08',
      settled: false,
    }
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'purchase.created',
      idempotencyKey: purchase.idempotencyKey,
      payload: { schemaVersion: 1, purchase, debts: [debt], stockMovements: [{ id: 'purchase-stock-1', storeId: STORE_ID, referenceId: purchaseId, sourceLineId: lineId, productId, variantId, type: 'purchase', quantityChange: 2, costImpact: 200 }], cashMovements: [] },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledWith('apply_purchase_sync_event', expect.objectContaining({
      p_local_purchase_id: purchaseId,
      p_local_debt_id: debtId,
      p_supplier_id: '91010000-0000-4000-8000-000000000002',
      p_lines: [{
        line_id: lineId,
        product_id: '91010000-0000-4000-8000-000000000001',
        quantity: 2,
        entered_quantity: 2,
        entered_unit: 'piece',
        conversion_factor_snapshot: 1,
        unit_cost: 100,
        line_total: 200,
        variant_id: '91010000-0000-4000-8000-000000000006',
        variant_label_snapshot: 'M / أزرق',
      }],
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'purchase', purchaseId)).toMatchObject({
      remoteId: '82000000-0000-4000-8000-000000000001',
    })
    expect(await getSyncEntityMapping(STORE_ID, 'purchaseLine', lineId)).toMatchObject({ remoteId: lineId })
    expect(await getSyncEntityMapping(STORE_ID, 'debt', debtId)).toMatchObject({
      remoteId: '83000000-0000-4000-8000-000000000001',
    })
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


  it('syncs variant updates and archives through the server compare-and-swap RPC', async () => {
    const rpc = mockRpc()
    const productId = '94000000-0000-4000-8000-000000000002'
    const localVariantId = '94000000-0000-4000-8000-000000000001'
    const remoteVariantId = '94010000-0000-4000-8000-000000000001'
    const baseVariant = {
      id: localVariantId, storeId: STORE_ID, productId,
      sku: 'VARIANT-OLD', barcode: null, size: 'M', color: 'أسود', model: null,
      attributes: { size: 'M' }, quantity: 0, stockValue: 0, unitCost: 0,
      retailPrice: 100, wholesalePrice: 80, reorderLevel: 0, archived: false,
    }
    const updated = { ...baseVariant, sku: 'VARIANT-NEW', retailPrice: 150 }
    const archived = { ...updated, archived: true }
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'product', localId: productId, remoteId: productId })
    await saveSyncEntityMapping({ storeId: STORE_ID, entityType: 'productVariant', localId: localVariantId, remoteId: remoteVariantId })
    await enqueueSyncEvent({
      id: 'z-update-same-millisecond', now: new Date('2026-01-01T00:00:00Z'),
      storeId: STORE_ID, eventType: 'productVariant.updated',
      idempotencyKey: 'variant-update-cas-guarded-001',
      payload: { schemaVersion: 1, variant: updated, baseVariant },
    })
    await enqueueSyncEvent({
      id: 'a-archive-same-millisecond', now: new Date('2026-01-01T00:00:00Z'),
      storeId: STORE_ID, eventType: 'productVariant.archived',
      idempotencyKey: 'variant-archive-cas-guarded-001',
      payload: { schemaVersion: 1, variant: archived, baseVariant: updated },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ claimed: 2, synced: 2, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc).toHaveBeenCalledWith('apply_product_variant_maintenance_sync_event', expect.objectContaining({
      p_local_variant_id: localVariantId,
      p_remote_variant_id: remoteVariantId,
      p_remote_product_id: productId,
      p_event_type: 'productVariant.updated',
      p_expected_base: baseVariant,
      p_variant: updated,
    }))
    expect(rpc).toHaveBeenCalledWith('apply_product_variant_maintenance_sync_event', expect.objectContaining({
      p_local_variant_id: localVariantId,
      p_remote_variant_id: remoteVariantId,
      p_remote_product_id: productId,
      p_event_type: 'productVariant.archived',
      p_expected_base: updated,
      p_variant: archived,
    }))
    expect(await getSyncEntityMapping(STORE_ID, 'productVariant', localVariantId)).toMatchObject({ remoteId: remoteVariantId })
  })

  it('replays a failed Outbox request with the exact original event key', async () => {
    const rpc = mockRpc()
    const customerId = '92000000-0000-4000-8000-000000000001'
    const eventKey = 'customer-opening-replay-001'
    const event = await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: eventKey,
      payload: {
        schemaVersion: 1,
        customer: {
          id: customerId, storeId: STORE_ID, name: 'عميل إعادة المحاولة',
          creditLimit: 0, balance: 0,
          createdAt: '2026-12-09T10:00:00.000Z',
          updatedAt: '2026-12-09T10:00:00.000Z',
        },
      },
    })
    // Simulate a committed server request whose response was lost in transit.
    rpc.mockImplementationOnce(async () => ({ data: null, error: new Error('network response lost') } as never))

    const first = await processSyncQueue(STORE_ID)
    expect(first).toMatchObject({ synced: 0, failed: 1, remaining: 1 })
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      idempotencyKey: eventKey,
      status: 'pending',
      attempts: 1,
    })

    await db.syncOutbox.update(event.id, { nextAttemptAt: new Date(Date.now() - 1_000).toISOString() })
    const second = await processSyncQueue(STORE_ID)

    expect(second).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    const eventCalls = rpc.mock.calls.filter(([name]) => name === 'apply_catalog_sync_event')
    expect(eventCalls).toHaveLength(2)
    expect(eventCalls[0][1]).toMatchObject({ p_event_key: eventKey, p_local_id: customerId })
    expect(eventCalls[1][1]).toMatchObject({ p_event_key: eventKey, p_local_id: customerId })
    expect(await db.syncOutbox.get(event.id)).toBeUndefined()
  })

  it('replays the same idempotent command when the server succeeds but local acknowledgement loses its lease', async () => {
    const rpc = mockRpc()
    const customerId = '92000000-0000-4000-8000-000000000019'
    const eventKey = 'customer-commit-before-ack-019'
    const event = await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: eventKey,
      payload: {
        schemaVersion: 1,
        customer: {
          id: customerId, storeId: STORE_ID, name: 'عميل تأكيد متأخر',
          creditLimit: 0, balance: 0,
          createdAt: '2026-12-09T10:00:00.000Z',
          updatedAt: '2026-12-09T10:00:00.000Z',
        },
      },
    })
    const acknowledge = vi.spyOn(syncOutboxModule, 'acknowledgeSyncEvent').mockResolvedValueOnce(false)

    const first = await processSyncQueue(STORE_ID)
    expect(first).toMatchObject({ synced: 0, failed: 1, remaining: 1 })
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      idempotencyKey: eventKey,
      status: 'pending',
      attempts: 1,
    })

    await db.syncOutbox.update(event.id, { nextAttemptAt: new Date(Date.now() - 1_000).toISOString() })
    const second = await processSyncQueue(STORE_ID)

    expect(second).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    const calls = rpc.mock.calls.filter(([name]) => name === 'apply_catalog_sync_event')
    expect(calls).toHaveLength(2)
    expect(calls[0][1]).toMatchObject({ p_event_key: eventKey, p_local_id: customerId })
    expect(calls[1][1]).toMatchObject({ p_event_key: eventKey, p_local_id: customerId })
    expect(await db.syncOutbox.get(event.id)).toBeUndefined()
    expect(acknowledge).toHaveBeenCalledTimes(2)
    acknowledge.mockRestore()
  })

  it('does not send a later batch event whose lease expired during an earlier RPC', async () => {
    const first = await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'customer.created', idempotencyKey: 'batch-first',
      now: new Date('2026-12-09T10:00:00.000Z'),
      payload: { schemaVersion: 1, customer: {
        id: '92000000-0000-4000-8000-000000000021', storeId: STORE_ID, name: 'الأول',
      } },
    })
    const second = await enqueueSyncEvent({
      storeId: STORE_ID, eventType: 'customer.created', idempotencyKey: 'batch-second',
      now: new Date('2026-12-09T10:00:01.000Z'),
      payload: { schemaVersion: 1, customer: {
        id: '92000000-0000-4000-8000-000000000022', storeId: STORE_ID, name: 'الثاني',
      } },
    })
    const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => {
      await db.syncOutbox.update(second.id, { leaseExpiresAt: new Date(Date.now() - 1000).toISOString() })
      return { data: { ok: true, entityType: 'customer', localId: args.p_local_id,
        remoteId: args.p_local_id, openingMovementId: null }, error: null }
    })
    vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)
    const result = await processSyncQueue(STORE_ID)
    expect(result).toMatchObject({ claimed: 2, synced: 1, failed: 1, remaining: 1 })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(await db.syncOutbox.get(first.id)).toBeUndefined()
    expect(await db.syncOutbox.get(second.id)).toMatchObject({ idempotencyKey: 'batch-second', status: 'processing' })
  })

  it('keeps a slow worker fenced after a second worker reclaims the expired lease', async () => {
    const customerId = '92100000-0000-4000-8000-000000000019'
    const eventKey = 'customer-slow-worker-lease-race-019'
    const event = await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: eventKey,
      payload: {
        schemaVersion: 1,
        customer: {
          id: customerId, storeId: STORE_ID, name: 'عميل عاملين',
          creditLimit: 0, balance: 0,
          createdAt: '2026-12-09T10:00:00.000Z',
          updatedAt: '2026-12-09T10:00:00.000Z',
        },
      },
    })

    let resolveFirst!: (value: { data: unknown; error: null }) => void
    let resolveSecond!: (value: { data: unknown; error: null }) => void
    let signalFirstCall!: () => void
    let signalSecondCall!: () => void
    const firstResponse = new Promise<{ data: unknown; error: null }>((resolve) => { resolveFirst = resolve })
    const secondResponse = new Promise<{ data: unknown; error: null }>((resolve) => { resolveSecond = resolve })
    const firstCallStarted = new Promise<void>((resolve) => { signalFirstCall = resolve })
    const secondCallStarted = new Promise<void>((resolve) => { signalSecondCall = resolve })
    let callCount = 0
    const rpc = vi.fn((_name: string, _args: Record<string, unknown>) => {
      callCount += 1
      if (callCount === 1) {
        signalFirstCall()
        return firstResponse
      }
      signalSecondCall()
      return secondResponse
    })
    vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)

    const firstWorker = processSyncQueue(STORE_ID)
    await firstCallStarted
    const firstLease = await db.syncOutbox.get(event.id)
    expect(firstLease?.status).toBe('processing')

    await db.syncOutbox.update(event.id, {
      leaseExpiresAt: new Date(Date.now() - 1_000).toISOString(),
    })
    const secondWorker = processSyncQueue(STORE_ID)
    await secondCallStarted
    const secondLease = await db.syncOutbox.get(event.id)
    expect(secondLease?.status).toBe('processing')
    expect(secondLease?.leaseToken).not.toBe(firstLease?.leaseToken)

    const committedResponse = {
      data: {
        ok: true, entityType: 'customer', localId: customerId, remoteId: customerId,
        openingMovementId: null, name: 'عميل عاملين',
      },
      error: null as null,
    }
    resolveFirst(committedResponse)
    const firstResult = await firstWorker

    expect(firstResult).toMatchObject({ synced: 0, failed: 1, remaining: 1 })
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      status: 'processing',
      leaseToken: secondLease?.leaseToken,
      idempotencyKey: eventKey,
    })

    resolveSecond(committedResponse)
    const secondResult = await secondWorker
    expect(secondResult).toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_event_key: eventKey, p_local_id: customerId })
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_event_key: eventKey, p_local_id: customerId })
    expect(await db.syncOutbox.get(event.id)).toBeUndefined()
  })

  it('keeps customer and supplier update events pending because no outbound update adapters exist', async () => {
    mockRpc()
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.updated' as never,
      idempotencyKey: 'customer-update-not-supported-phase12-001',
      payload: { schemaVersion: 1, customer: { id: 'customer-update-1', storeId: STORE_ID } },
    })
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'supplier.updated' as never,
      idempotencyKey: 'supplier-update-not-supported-phase12-001',
      payload: { schemaVersion: 1, supplier: { id: 'supplier-update-1', storeId: STORE_ID } },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({ synced: 0, remaining: 2 })
    expect(await getSyncQueueSummary(STORE_ID)).toMatchObject({
      total: 2, pending: 2, processing: 0,
    })
    expect(getSupabaseClient).not.toHaveBeenCalled()
  })

  it('leaves event types without a completed adapter untouched', async () => {
    mockRpc()
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'future.unknown' as never,
      idempotencyKey: 'future-unknown-worker-001',
      payload: { schemaVersion: 1, future: { id: 'future-1' } },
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

  it('blocks a legacy device with local business data before any remote sync call', async () => {
    const productId = '99000000-0000-4000-8000-000000000001'
    await db.stores.add({
      id: STORE_ID, storeId: STORE_ID, name: 'محل قديم', activity: 'mixed',
      role: 'owner', preventNegativeStock: true,
      createdAt: '2026-12-08T08:00:00.000Z', updatedAt: '2026-12-08T08:00:00.000Z',
    })
    await db.products.add({
      id: productId, storeId: STORE_ID, name: 'بيانات محلية قديمة', quantity: 4,
      unit: 'piece', unitsPerCarton: 1, stockValue: 400, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: '2026-12-08T08:01:00.000Z', updatedAt: '2026-12-08T08:01:00.000Z',
    })

    await expect(processStoreSync(STORE_ID))
      .rejects.toThrow('بلا مؤشر مزامنة')

    expect(getSupabaseClient).not.toHaveBeenCalled()
    expect(await db.products.get(productId)).toMatchObject({ name: 'بيانات محلية قديمة', quantity: 4 })
    expect(await db.syncCursors.get(STORE_ID)).toBeUndefined()
  })

  it.each([
    'productVariants', 'employees', 'employeePayTerms', 'employeeWorkEntries',
    'employeeLedgerEntries', 'operationIntents',
  ])('blocks legacy bootstrap before any RPC when only %s contains local data', async (tableName) => {
    const at = '2026-12-08T08:00:00.000Z'
    await db.stores.add({
      id: STORE_ID, storeId: STORE_ID, name: 'محل قديم', activity: 'mixed',
      role: 'owner', preventNegativeStock: true, syncStatus: 'linked',
      createdAt: at, updatedAt: at,
    })
    // An incomplete legacy record is intentionally sufficient to block bootstrap.
    const row = { id: crypto.randomUUID(), storeId: STORE_ID, createdAt: at, updatedAt: at }
    await db.table(tableName).add(row)
    await expect(processStoreSync(STORE_ID)).rejects.toThrow('بلا مؤشر مزامنة')
    expect(getSupabaseClient).not.toHaveBeenCalled()
    expect(await db.table(tableName).get(row.id)).toEqual(row)
    expect(await db.syncCursors.get(STORE_ID)).toBeUndefined()
  })

  it('persists each downloaded page before requesting the next and resumes from durable cursor', async () => {
    const rpc = mockRpc()
    const at = '2026-12-08T12:00:00.000Z'
    const firstId = '99000000-0000-4000-8000-000000000281'
    const secondId = '99000000-0000-4000-8000-000000000282'
    await db.stores.add({ id: STORE_ID, storeId: STORE_ID, name: 'محل قائم', activity: 'mixed',
      role: 'owner', syncStatus: 'linked', preventNegativeStock: true, createdAt: at, updatedAt: at })
    await db.syncCursors.add({ storeId: STORE_ID, revision: 0, updatedAt: at })
    const page = (revision: number, id: string) => ({
      data: { store_id: STORE_ID, after_revision: revision - 1, next_revision: revision, current_revision: 2,
        has_more: revision === 1, transactions: [{ revision, transaction_id: revision + 280, committed_at: at,
          changes: [{ sequence_no: 1, entity_type: 'product', entity_id: id, operation: 'upsert',
            row_data: { id, store_id: STORE_ID, name: 'منتج ' + revision, quantity: 0, stock_value: 0,
              last_known_cost: 100, unit: 'piece', units_per_carton: 1, retail_price: 150,
              wholesale_price: 130, reorder_level: 0, archived: false, created_at: at, updated_at: at } }] }] },
      error: null,
    })
    rpc.mockImplementationOnce(async () => page(1, firstId) as never)
    rpc.mockImplementationOnce(async () => {
      expect(await db.syncCursors.get(STORE_ID)).toMatchObject({ revision: 1 })
      return { data: null, error: new Error('network interrupted') } as never
    })
    await expect(processStoreSync(STORE_ID)).rejects.toThrow('network interrupted')
    expect(await db.products.get(firstId)).toBeDefined()
    expect(await db.products.get(secondId)).toBeUndefined()
    expect(await db.syncCursors.get(STORE_ID)).toMatchObject({ revision: 1 })
    rpc.mockImplementationOnce(async () => page(2, secondId) as never)
    await expect(processStoreSync(STORE_ID)).resolves.toMatchObject({ pulledTransactions: 1, revision: 2 })
    expect(await db.products.where('storeId').equals(STORE_ID).count()).toBe(2)
    expect(rpc).toHaveBeenLastCalledWith('read_store_changes', expect.objectContaining({ p_after_revision: 1 }))
  })

  it('pulls committed server changes onto an already bootstrapped device', async () => {
    const rpc = mockRpc()
    const remoteProductId = '99000000-0000-4000-8000-000000000181'
    const at = '2026-12-08T12:00:00.000Z'
    await db.stores.add({
      id: STORE_ID, storeId: STORE_ID, name: 'محل قائم', activity: 'mixed',
      role: 'owner', preventNegativeStock: true,
      createdAt: at, updatedAt: at,
    })
    await db.syncCursors.add({ storeId: STORE_ID, revision: 0, updatedAt: at })
    rpc.mockImplementationOnce(async () => ({
      data: {
        store_id: STORE_ID,
        after_revision: 0,
        next_revision: 1,
        current_revision: 1,
        has_more: false,
        transactions: [{
          revision: 1,
          transaction_id: 181,
          committed_at: at,
          changes: [{
            sequence_no: 1,
            entity_type: 'product',
            entity_id: remoteProductId,
            operation: 'upsert',
            row_data: {
              id: remoteProductId,
              store_id: STORE_ID,
              name: 'منتج من جهاز آخر',
              quantity: 3,
              stock_value: 300,
              last_known_cost: 100,
              unit: 'piece',
              units_per_carton: 1,
              retail_price: 150,
              wholesale_price: 130,
              reorder_level: 0,
              archived: false,
              created_at: at,
              updated_at: at,
            },
          }],
        }],
      },
      error: null,
    } as never))

    const result = await processStoreSync(STORE_ID)

    expect(result).toMatchObject({
      pulledTransactions: 1,
      pulledChanges: 1,
      revision: 1,
      bootstrapped: false,
      push: { claimed: 0, synced: 0, failed: 0, blockedByDependencies: 0, remaining: 0 },
    })
    expect(await db.products.get(remoteProductId)).toMatchObject({
      name: 'منتج من جهاز آخر',
      quantity: 3,
      stockValue: 300,
    })
    expect(await db.syncCursors.get(STORE_ID)).toMatchObject({ revision: 1 })
    expect(await getSyncEntityMapping(STORE_ID, 'product', remoteProductId))
      .toMatchObject({ localId: remoteProductId, remoteId: remoteProductId })
    expect(rpc).toHaveBeenCalledWith('read_store_changes', expect.objectContaining({
      p_store_id: STORE_ID,
      p_after_revision: 0,
    }))
  })

  it('continues pulling unrelated changes while preserving rows referenced by a business conflict', async () => {
    const rpc = mockRpc()
    const at = '2026-12-08T12:00:00.000Z'
    const localProductId = '99000000-0000-4000-8000-000000000191'
    const remoteProductId = '99000000-0000-4000-8000-000000000192'
    const unrelatedProductId = '99000000-0000-4000-8000-000000000193'

    await db.stores.add({
      id: STORE_ID, storeId: STORE_ID, name: 'محل قائم', activity: 'mixed',
      role: 'owner', syncStatus: 'linked', preventNegativeStock: true,
      createdAt: at, updatedAt: at,
    })
    await db.syncCursors.add({ storeId: STORE_ID, revision: 0, updatedAt: at })
    await db.products.add({
      id: localProductId, storeId: STORE_ID, name: 'المنتج المحلي المتعارض',
      quantity: 2, unit: 'piece', unitsPerCarton: 1, stockValue: 200,
      lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130,
      reorderLevel: 0, archived: false, createdAt: at, updatedAt: at,
    })
    await db.syncEntityMappings.add({
      id: 'conflict-product-mapping', storeId: STORE_ID, entityType: 'product',
      localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
    })
    const conflict = await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'sale.created',
      idempotencyKey: 'sale-conflict-pull-001',
      payload: { sale: { id: 'local-sale-conflict' }, lines: [{ productId: localProductId }] },
    })
    await db.syncOutbox.update(conflict.id, {
      status: 'conflict',
      failureCategory: 'business_conflict',
      lastError: 'insufficient_stock',
    })

    rpc.mockImplementationOnce(async () => ({
      data: {
        store_id: STORE_ID,
        after_revision: 0,
        next_revision: 1,
        current_revision: 1,
        has_more: false,
        transactions: [{
          revision: 1,
          transaction_id: 191,
          committed_at: at,
          changes: [
            {
              sequence_no: 1,
              entity_type: 'product',
              entity_id: remoteProductId,
              operation: 'upsert',
              row_data: {
                id: remoteProductId, store_id: STORE_ID, name: 'نسخة الخادم المتعارضة',
                quantity: 0, stock_value: 0, last_known_cost: 100,
                unit: 'piece', units_per_carton: 1, retail_price: 150,
                wholesale_price: 130, reorder_level: 0, archived: false,
                created_at: at, updated_at: at,
              },
            },
            {
              sequence_no: 2,
              entity_type: 'product',
              entity_id: unrelatedProductId,
              operation: 'upsert',
              row_data: {
                id: unrelatedProductId, store_id: STORE_ID, name: 'منتج مستقل من الخادم',
                quantity: 5, stock_value: 500, last_known_cost: 100,
                unit: 'piece', units_per_carton: 1, retail_price: 150,
                wholesale_price: 130, reorder_level: 0, archived: false,
                created_at: at, updated_at: at,
              },
            },
          ],
        }],
      },
      error: null,
    } as never))

    const result = await processStoreSync(STORE_ID)

    expect(result).toMatchObject({
      pulledTransactions: 1,
      pulledChanges: 2,
      revision: 1,
      push: { remaining: 1 },
    })
    expect(await db.products.get(localProductId)).toMatchObject({
      name: 'المنتج المحلي المتعارض',
      quantity: 2,
      stockValue: 200,
    })
    expect(await db.products.get(unrelatedProductId)).toMatchObject({
      name: 'منتج مستقل من الخادم',
      quantity: 5,
    })
    expect(await db.syncCursors.get(STORE_ID)).toMatchObject({ revision: 1 })
    expect(await db.syncOutbox.get(conflict.id)).toMatchObject({
      status: 'conflict',
      failureCategory: 'business_conflict',
      idempotencyKey: 'sale-conflict-pull-001',
    })
  })

  it('blocks a legacy device with pending outbox events before uploading them', async () => {
    await db.stores.put({
      id: STORE_ID, storeId: STORE_ID, name: 'محل قديم', activity: 'mixed',
      role: 'owner', preventNegativeStock: true,
      createdAt: '2026-12-08T08:00:00.000Z', updatedAt: '2026-12-08T08:00:00.000Z',
    })
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'product.created',
      idempotencyKey: 'legacy-device-pending-event-001',
      payload: { schemaVersion: 1, product: { id: '99000000-0000-4000-8000-000000000002' } },
    })

    await expect(processStoreSync(STORE_ID))
      .rejects.toThrow('بلا مؤشر مزامنة')

    expect(getSupabaseClient).not.toHaveBeenCalled()
    expect(await db.syncOutbox.count()).toBe(1)
    expect(await db.syncOutbox.toArray()).toMatchObject([{ status: 'pending', attempts: 0 }])
  })

})

it('renews the active Outbox lease while a remote RPC is still pending', async () => {
  // Keep IndexedDB/Dexie scheduling real; fake only the lease clock and heartbeat interval.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  const startedAt = new Date('2026-12-10T12:00:00.000Z')
  vi.setSystemTime(startedAt)
  try {
    const rpc = mockRpc()
    const customerId = '93000000-0000-4000-8000-000000000001'
    const eventKey = 'customer-long-rpc-lease-001'
    let resolveRpc!: (value: { data: Record<string, unknown>; error: null }) => void
    rpc.mockImplementationOnce(() => new Promise((resolve) => {
      resolveRpc = resolve
    }) as never)

    const event = await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: eventKey,
      payload: {
        schemaVersion: 1,
        customer: { id: customerId, storeId: STORE_ID, name: 'عميل اختبار الحجز الطويل' },
      },
      now: startedAt,
    })
    const processing = processSyncQueue(STORE_ID)
    await vi.waitFor(() => {
      expect(rpc).toHaveBeenCalledWith('apply_catalog_sync_event', expect.objectContaining({
        p_event_key: eventKey,
        p_local_id: customerId,
      }))
    }, { timeout: 1_500, interval: 10 })

    const original = await db.syncOutbox.get(event.id)
    expect(original?.status).toBe('processing')
    await vi.advanceTimersByTimeAsync(10_000)
    const renewed = await db.syncOutbox.get(event.id)
    expect(renewed).toMatchObject({
      status: 'processing',
      idempotencyKey: eventKey,
      payload: event.payload,
    })
    expect(Date.parse(renewed!.leaseExpiresAt!)).toBeGreaterThan(Date.parse(original!.leaseExpiresAt!))

    resolveRpc({
      data: { ok: true, entityType: 'customer', localId: customerId, remoteId: customerId },
      error: null,
    })
    await expect(processing).resolves.toMatchObject({ synced: 1, failed: 0, remaining: 0 })
    expect(await db.syncOutbox.get(event.id)).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})

it('defers an event waiting for a parent/variant mapping and still syncs independent events', async () => {
    const rpc = mockRpc()
    const variantId = '94000000-0000-4000-8000-000000000001'
    const productId = '95000000-0000-4000-8000-000000000001'
    const customerId = '96000000-0000-4000-8000-000000000001'

    await saveSyncEntityMapping({
      storeId: STORE_ID,
      entityType: 'product',
      localId: productId,
      remoteId: '95000000-0000-4000-8000-000000000099',
    })
    const blocked = await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'sale.created',
      idempotencyKey: 'sale-waiting-variant-001',
      payload: {
        schemaVersion: 1,
        sale: { lines: [{ productId, variantId }] },
      },
    })
    await enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'customer.created',
      idempotencyKey: 'independent-customer-after-wait-001',
      payload: {
        schemaVersion: 1,
        customer: { id: customerId, storeId: STORE_ID, name: 'عميل مستقل' },
      },
    })

    const result = await processSyncQueue(STORE_ID)

    expect(result).toMatchObject({
      claimed: 2,
      synced: 1,
      failed: 0,
      blockedByDependencies: 1,
      remaining: 1,
    })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('apply_catalog_sync_event', expect.objectContaining({
      p_event_type: 'customer.created',
      p_local_id: customerId,
    }))
    expect(await db.syncOutbox.get(blocked.id)).toMatchObject({
      status: 'pending',
      attempts: 0,
      idempotencyKey: 'sale-waiting-variant-001',
      payload: blocked.payload,
    })
  })


  it('replays a committed RPC after its response is lost using the exact same event key and payload', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
    try {
      const customerId = '97100000-0000-4000-8000-000000000001'
      const eventId = '97200000-0000-4000-8000-000000000001'
      const idempotencyKey = 'customer-commit-response-lost-001'
      const payload = {
        schemaVersion: 1,
        customer: { id: customerId, storeId: STORE_ID, name: 'عميل اختبار الاستعادة' },
      }
      await enqueueSyncEvent({
        id: eventId,
        storeId: STORE_ID,
        eventType: 'customer.created',
        idempotencyKey,
        payload,
      })

      // This fake endpoint models a durable server receipt keyed by store + event key.
      // The first call commits the logical effect, then simulates a dropped response.
      const receipts = new Map<string, Record<string, unknown>>()
      let logicalEffects = 0
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
        expect(name).toBe('apply_catalog_sync_event')
        const key = String(args.p_store_id) + ':' + String(args.p_event_key)
        let receipt = receipts.get(key)
        if (!receipt) {
          logicalEffects += 1
          receipt = {
            ok: true,
            entityType: 'customer',
            localId: customerId,
            remoteId: '97300000-0000-4000-8000-000000000001',
          }
          receipts.set(key, receipt)
          return { data: null, error: new Error('network unavailable after server commit') }
        }
        return { data: receipt, error: null }
      })
      vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)

      const first = await processSyncQueue(STORE_ID)
      expect(first).toMatchObject({ claimed: 1, synced: 0, failed: 1, remaining: 1 })
      const waiting = await db.syncOutbox.get(eventId)
      expect(waiting).toMatchObject({
        id: eventId,
        status: 'pending',
        attempts: 1,
        idempotencyKey,
        payload,
      })
      expect(logicalEffects).toBe(1)
      expect(rpc).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(2_000)
      const replay = await processSyncQueue(STORE_ID)
      expect(replay).toMatchObject({ claimed: 1, synced: 1, failed: 0, remaining: 0 })
      expect(rpc).toHaveBeenCalledTimes(2)
      expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1])
      expect(rpc.mock.calls[1][1]).toMatchObject({
        p_store_id: STORE_ID,
        p_local_id: customerId,
        p_event_key: idempotencyKey,
      })
      expect(logicalEffects).toBe(1)
      expect(receipts.size).toBe(1)
      expect(await db.syncOutbox.get(eventId)).toBeUndefined()
      expect(await getSyncEntityMapping(STORE_ID, 'customer', customerId)).toMatchObject({
        remoteId: '97300000-0000-4000-8000-000000000001',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('resumes a deferred variant-create event after its parent mapping arrives with the original identity and key', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const startedAt = new Date('2026-12-10T09:00:00.000Z')
    vi.setSystemTime(startedAt)
    try {
      const variantId = '97000000-0000-4000-8000-000000000001'
      const productId = '98000000-0000-4000-8000-000000000001'
      const eventId = '99000000-0000-4000-8000-000000000001'
      const idempotencyKey = 'variant-parent-resume-original-key'
      const payload = {
        schemaVersion: 1,
        variant: {
          id: variantId, storeId: STORE_ID, productId,
          quantity: 0, stockValue: 0, retailPrice: 150, wholesalePrice: 120, reorderLevel: 0,
        },
        product: { id: productId, storeId: STORE_ID },
      }
      const event = await enqueueSyncEvent({
        id: eventId,
        storeId: STORE_ID,
        eventType: 'productVariant.created',
        idempotencyKey,
        payload,
      })
      const rpc = vi.fn(async (name: string, _args: Record<string, unknown>) => {
        expect(name).toBe('apply_product_variant_sync_event')
        return {
          data: { ok: true, entityType: 'productVariant', localId: variantId, remoteId: '97000000-0000-4000-8000-000000000099' },
          error: null,
        }
      })
      vi.mocked(getSupabaseClient).mockReturnValue({ rpc } as never)

      const firstPass = await processSyncQueue(STORE_ID)
      expect(firstPass).toMatchObject({ claimed: 1, synced: 0, failed: 0, blockedByDependencies: 1, remaining: 1 })
      expect(await db.syncOutbox.get(eventId)).toMatchObject({
        id: eventId,
        status: 'pending',
        attempts: 0,
        idempotencyKey,
        payload,
        dependencyDeferredAt: startedAt.toISOString(),
      })
      expect(rpc).not.toHaveBeenCalled()

      await saveSyncEntityMapping({
        storeId: STORE_ID,
        entityType: 'product',
        localId: productId,
        remoteId: '98000000-0000-4000-8000-000000000099',
      })
      await vi.advanceTimersByTimeAsync(30_000)

      const resumed = await processSyncQueue(STORE_ID)
      expect(resumed).toMatchObject({ claimed: 1, synced: 1, failed: 0, blockedByDependencies: 0, remaining: 0 })
      expect(rpc).toHaveBeenCalledTimes(1)
      expect(rpc).toHaveBeenCalledWith('apply_product_variant_sync_event', expect.objectContaining({
        p_store_id: STORE_ID,
        p_local_variant_id: variantId,
        p_remote_product_id: '98000000-0000-4000-8000-000000000099',
        p_event_key: idempotencyKey,
      }))
      expect(await db.syncOutbox.get(eventId)).toBeUndefined()
      expect(await getSyncEntityMapping(STORE_ID, 'productVariant', variantId)).toMatchObject({
        remoteId: '97000000-0000-4000-8000-000000000099',
      })

      const afterAck = await processSyncQueue(STORE_ID)
      expect(afterAck).toMatchObject({ claimed: 0, synced: 0, failed: 0, remaining: 0 })
      expect(rpc).toHaveBeenCalledTimes(1)
      expect(event).toMatchObject({ id: eventId, idempotencyKey, payload })
    } finally {
      vi.useRealTimers()
    }
  })

describe('guarded outbox actor boundary', () => {
  async function queuedClose() {
    return enqueueSyncEvent({
      storeId: STORE_ID,
      eventType: 'day_close.created',
      idempotencyKey: 'guarded-close-key',
      payload: { schemaVersion: 1, dayClose: {
        id: 'guarded-close', storeId: STORE_ID, dateKey: '2026-12-10',
        idempotencyKey: 'guarded-close-key',
        expectedCash: 1200, actualCash: 1150, difference: -50,
        note: 'مراجعة الصندوق',
      } },
    })
  }
  it('does not claim or send events when the workspace identity has changed', async () => {
    const event = await queuedClose()
    const rpc = vi.fn()
    vi.mocked(getSupabaseClient).mockReturnValue({rpc} as never)
    const verify = vi.fn().mockRejectedValue(new WorkspaceAccessChangedError())
    await expect(processSyncQueue(STORE_ID,20,verify)).rejects.toBeInstanceOf(WorkspaceAccessChangedError)
    expect(rpc).not.toHaveBeenCalled()
    expect(await db.syncOutbox.get(event.id)).toMatchObject({status:'pending',attempts:0})
  })
  it('defers a claimed event without a permanent conflict if access changes before sending', async () => {
    const event = await queuedClose()
    const rpc = vi.fn()
    vi.mocked(getSupabaseClient).mockReturnValue({rpc} as never)
    const verify = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new WorkspaceAccessChangedError())
    await expect(processSyncQueue(STORE_ID,20,verify)).rejects.toBeInstanceOf(WorkspaceAccessChangedError)
    expect(rpc).not.toHaveBeenCalled()
    expect(await db.syncOutbox.get(event.id)).toMatchObject({status:'pending',attempts:0,idempotencyKey:event.idempotencyKey})
  })
  it('retains the original retry key when access changes after a successful response', async () => {
    const event = await queuedClose()
    const rpc = vi.fn().mockResolvedValue({data:{ok:true,entityType:'dayClose',remoteId:'guarded-close'},error:null})
    vi.mocked(getSupabaseClient).mockReturnValue({rpc} as never)
    const verify = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValue(new WorkspaceAccessChangedError())
    await expect(processSyncQueue(STORE_ID,20,verify)).rejects.toBeInstanceOf(WorkspaceAccessChangedError)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(await db.syncOutbox.get(event.id)).toMatchObject({status:'pending',attempts:0,idempotencyKey:event.idempotencyKey})
  })
})
