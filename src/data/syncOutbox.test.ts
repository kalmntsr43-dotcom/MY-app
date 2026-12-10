import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import {
  acknowledgeSyncEvent,
  claimSyncEvents,
  enqueueSyncEvent,
  getSyncQueueSummary,
  releaseSyncEvent,
} from './syncOutbox'

const NOW = new Date('2026-12-08T12:00:00.000Z')

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('durable sync outbox queue', () => {
  it('stores an event and treats an identical idempotency replay as the same event', async () => {
    const input = {
      storeId: 'store-a',
      eventType: 'sale.created' as const,
      idempotencyKey: 'sale-outbox-key-001',
      payload: { total: 450, lines: [{ productId: 'p-1', quantity: 3 }] },
      now: NOW,
    }
    const first = await enqueueSyncEvent(input)
    const replay = await enqueueSyncEvent(input)

    expect(replay.id).toBe(first.id)
    expect(await db.syncOutbox.count()).toBe(1)
    expect(await getSyncQueueSummary('store-a')).toEqual({ pending: 1, processing: 0, conflict: 0, total: 1 })
  })

  it('rejects reusing an event key with a different payload or type', async () => {
    await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'sale.created',
      idempotencyKey: 'sale-outbox-key-002', payload: { total: 450 }, now: NOW,
    })
    await expect(enqueueSyncEvent({
      storeId: 'store-a', eventType: 'sale.created',
      idempotencyKey: 'sale-outbox-key-002', payload: { total: 500 }, now: NOW,
    })).rejects.toThrow('مفتاح المزامنة مستخدم لعملية مختلفة.')
    await expect(enqueueSyncEvent({
      storeId: 'store-a', eventType: 'purchase.created',
      idempotencyKey: 'sale-outbox-key-002', payload: { total: 450 }, now: NOW,
    })).rejects.toThrow('مفتاح المزامنة مستخدم لعملية مختلفة.')
    expect(await db.syncOutbox.count()).toBe(1)
  })

  it('claims due events in creation order and isolates each shop', async () => {
    await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'sale.created',
      idempotencyKey: 'sale-outbox-key-003', payload: { total: 100 }, now: NOW,
    })
    await enqueueSyncEvent({
      storeId: 'store-b', eventType: 'sale.created',
      idempotencyKey: 'sale-outbox-key-004', payload: { total: 200 }, now: NOW,
    })
    const claimed = await claimSyncEvents('store-a', 10, 30_000, NOW)

    expect(claimed).toHaveLength(1)
    expect(claimed[0].storeId).toBe('store-a')
    expect(claimed[0].status).toBe('processing')
    expect(claimed[0].leaseExpiresAt).toBe('2026-12-08T12:00:30.000Z')
    expect(await getSyncQueueSummary('store-b')).toEqual({ pending: 1, processing: 0, conflict: 0, total: 1 })
  })

  it('recovers a processing event after its lease expires', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'expense.created',
      idempotencyKey: 'expense-outbox-key-005', payload: { amount: 50 }, now: NOW,
    })
    await claimSyncEvents('store-a', 1, 5_000, NOW)
    expect(await claimSyncEvents('store-a', 1, 5_000, new Date(NOW.getTime() + 4_999))).toHaveLength(0)

    const recovered = await claimSyncEvents('store-a', 1, 5_000, new Date(NOW.getTime() + 5_000))
    expect(recovered).toHaveLength(1)
    expect(recovered[0].id).toBe(event.id)
  })

  it('releases failed events with bounded exponential retry and preserves the error', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'payment.created',
      idempotencyKey: 'payment-outbox-key-006', payload: { amount: 75 }, now: NOW,
    })
    const [claimed] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    const released = await releaseSyncEvent(event.id, claimed.leaseToken!, new Error('network unavailable'), NOW)

    expect(released).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastError: 'network unavailable',
      nextAttemptAt: '2026-12-08T12:00:02.000Z',
    })
    expect(await claimSyncEvents('store-a', 1, 30_000, new Date(NOW.getTime() + 1_999))).toHaveLength(0)
    expect(await claimSyncEvents('store-a', 1, 30_000, new Date(NOW.getTime() + 2_000))).toHaveLength(1)
  })

  it('preserves structured Supabase conflict messages for owner-facing recovery', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'product.updated',
      idempotencyKey: 'product-conflict-outbox-key-008', payload: { id: 'product-1' }, now: NOW,
    })
    const [claimed] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    const released = await releaseSyncEvent(event.id, claimed.leaseToken!, {
      message: 'catalog_conflict_product_changed_on_another_device',
      code: '40001',
    }, NOW)

    expect(released).toMatchObject({
      status: 'conflict',
      lastError: 'catalog_conflict_product_changed_on_another_device',
    })
    expect(await claimSyncEvents('store-a', 1, 30_000, NOW)).toHaveLength(0)
    expect(await getSyncQueueSummary('store-a')).toEqual({
      pending: 0, processing: 0, conflict: 1, total: 1,
    })
  })

  it('acknowledges only claimed events after successful remote confirmation', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'purchase.created',
      idempotencyKey: 'purchase-outbox-key-007', payload: { total: 300 }, now: NOW,
    })
    expect(await acknowledgeSyncEvent(event.id, 'not-a-lease')).toBe(false)
    const [claimed] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    expect(await acknowledgeSyncEvent(event.id, claimed.leaseToken!)).toBe(true)
    expect(await acknowledgeSyncEvent(event.id, claimed.leaseToken!)).toBe(false)
    expect(await getSyncQueueSummary('store-a')).toEqual({ pending: 0, processing: 0, conflict: 0, total: 0 })
  })

  it('reclaims exactly at the 30-second lease boundary and rejects the stale worker token', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'expense.created',
      idempotencyKey: 'lease-race-30s-001', payload: { amount: 75 }, now: NOW,
    })
    const [firstClaim] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    expect(firstClaim.leaseExpiresAt).toBe('2026-12-08T12:00:30.000Z')

    expect(await claimSyncEvents('store-a', 1, 30_000, new Date(NOW.getTime() + 29_999))).toHaveLength(0)
    const [secondClaim] = await claimSyncEvents('store-a', 1, 30_000, new Date(NOW.getTime() + 30_000))

    expect(secondClaim.id).toBe(event.id)
    expect(secondClaim.leaseToken).not.toBe(firstClaim.leaseToken)
    expect(await acknowledgeSyncEvent(event.id, firstClaim.leaseToken!)).toBe(false)
    expect(await releaseSyncEvent(event.id, firstClaim.leaseToken!, new Error('late worker'), new Date(NOW.getTime() + 30_001))).toBeUndefined()
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      status: 'processing',
      leaseToken: secondClaim.leaseToken,
      attempts: 0,
    })
    expect(await acknowledgeSyncEvent(event.id, secondClaim.leaseToken!)).toBe(true)
  })

  it('drains more than the default 20-event batch in ordered, non-overlapping claims', async () => {
    const created = []
    for (let index = 0; index < 25; index += 1) {
      created.push(await enqueueSyncEvent({
        storeId: 'store-a',
        eventType: 'expense.created',
        idempotencyKey: `batch-over-20-${index.toString().padStart(2, '0')}`,
        payload: { amount: index + 1 },
        now: new Date(NOW.getTime() + index),
      }))
    }

    const firstBatch = await claimSyncEvents('store-a', 20, 30_000, new Date(NOW.getTime() + 25))
    const secondBatch = await claimSyncEvents('store-a', 20, 30_000, new Date(NOW.getTime() + 25))

    expect(firstBatch).toHaveLength(20)
    expect(secondBatch).toHaveLength(5)
    expect(firstBatch.map((item) => item.id)).toEqual(created.slice(0, 20).map((item) => item.id))
    expect(secondBatch.map((item) => item.id)).toEqual(created.slice(20).map((item) => item.id))
    expect(new Set([...firstBatch, ...secondBatch].map((item) => item.id)).size).toBe(25)
    expect(await getSyncQueueSummary('store-a')).toEqual({
      pending: 0, processing: 25, conflict: 0, total: 25,
    })
  })

  it('allows only one winner when two workers claim the same due event concurrently', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a',
      eventType: 'expense.created',
      idempotencyKey: 'concurrent-claim-single-winner-001',
      payload: { amount: 125 },
      now: NOW,
    })

    const [firstWorker, secondWorker] = await Promise.all([
      claimSyncEvents('store-a', 1, 30_000, NOW),
      claimSyncEvents('store-a', 1, 30_000, NOW),
    ])

    const winners = [firstWorker, secondWorker].filter((batch) => batch.length === 1)
    expect(winners).toHaveLength(1)
    expect(winners[0][0]).toMatchObject({
      id: event.id,
      status: 'processing',
    })
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      status: 'processing',
      leaseToken: winners[0][0].leaseToken,
    })
    expect(await getSyncQueueSummary('store-a')).toEqual({
      pending: 0, processing: 1, conflict: 0, total: 1,
    })
  })

  it('rejects malformed and oversized event payloads', async () => {
    await expect(enqueueSyncEvent({
      storeId: 'store-a', eventType: 'sale.created',
      idempotencyKey: 'invalid-payload-key', payload: [] as unknown as Record<string, unknown>, now: NOW,
    })).rejects.toThrow('حمولة المزامنة يجب أن تكون كائناً صالحاً.')
    await expect(enqueueSyncEvent({
      storeId: 'store-a', eventType: 'sale.created',
      idempotencyKey: 'oversized-payload-key', payload: { data: 'x'.repeat(512 * 1024) }, now: NOW,
    })).rejects.toThrow('بيانات العملية أكبر من الحد المسموح للمزامنة.')
  })
})
