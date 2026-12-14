import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, ShopDatabase } from './db'
import { getMissingSyncDependencies } from './syncDependencies'
import { saveSyncEntityMapping } from './syncEntityMap'
import {
  acknowledgeSyncEvent,
  claimSyncEvents,
  deferSyncEvent,
  enqueueSyncEvent,
  enqueueSyncEventInTransaction,
  getSyncQueueSummary,
  releaseSyncEvent,
  renewSyncEvent,
} from './syncOutbox'

const NOW = new Date('2026-12-08T12:00:00.000Z')

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('durable sync outbox queue', () => {
  it('keeps successive catalog edits in durable order even when event timestamps tie', async () => {
    const storeId = 'store-a'
    const product = { id: 'p1', storeId }
    await saveSyncEntityMapping({ storeId, entityType: 'product', localId: 'p1', remoteId: 'p1' })
    const first = await enqueueSyncEvent({ storeId, eventType: 'product.updated',
      id: 'z-first', idempotencyKey: 'product-edit-first', payload: { schemaVersion: 1, product }, now: NOW })
    const second = await enqueueSyncEvent({ storeId, eventType: 'product.updated',
      id: 'a-second', idempotencyKey: 'product-edit-second', payload: { schemaVersion: 1, product }, now: NOW })
    const unrelated = await enqueueSyncEvent({ storeId, eventType: 'product.updated',
      id: 'u-third', idempotencyKey: 'other-product-edit',
      payload: { schemaVersion: 1, product: { id: 'p2', storeId } }, now: NOW })
    expect(second.causalPredecessorKeys).toEqual([first.idempotencyKey])
    expect(unrelated.causalPredecessorKeys).toEqual([])
    const batch = await claimSyncEvents(storeId, 10, 30_000, NOW)
    expect(batch.findIndex(row => row.id === first.id)).toBeLessThan(batch.findIndex(row => row.id === second.id))
    expect(await getMissingSyncDependencies(storeId, second)).toContainEqual({
      entityType: 'operation', localId: 'source:' + first.idempotencyKey,
    })
  })

  it('keeps cash postings and day close in insertion order despite tied or reversed timestamps', async () => {
    const storeId = 'store-a'
    await saveSyncEntityMapping({ storeId, entityType: 'cashAccount', localId: 'cash-a', remoteId: 'remote-cash-a' })
    const opening = await enqueueSyncEvent({
      storeId, eventType: 'cash.opening_created', idempotencyKey: 'cash-opening-key',
      payload: { schemaVersion: 1 }, now: NOW,
    })
    const expense = await enqueueSyncEvent({
      storeId, eventType: 'expense.created', idempotencyKey: 'expense-after-opening',
      payload: { schemaVersion: 1, cashAccount: { id: 'cash-a' }, cashMovements: [{ id: 'movement-a' }] },
      now: new Date(NOW.getTime() - 1000),
    })
    const close = await enqueueSyncEvent({
      storeId, eventType: 'day_close.created', idempotencyKey: 'close-after-expense',
      payload: { schemaVersion: 1 }, now: NOW,
    })
    expect(expense.causalPredecessorKeys).toEqual([opening.idempotencyKey])
    expect(close.causalPredecessorKeys).toEqual([expense.idempotencyKey])
    expect((await getMissingSyncDependencies(storeId, expense)).map(d => d.localId))
      .toContain('source:' + opening.idempotencyKey)
    const batch = await claimSyncEvents(storeId, 10, 30_000, NOW)
    expect(batch.map(row => row.id)).toEqual([opening.id, expense.id, close.id])
    await releaseSyncEvent(opening.id, batch[0].leaseToken!, new Error('network failure'), NOW)
    expect((await getMissingSyncDependencies(storeId, expense)).map(d => d.localId))
      .toContain('source:' + opening.idempotencyKey)
    expect((await getMissingSyncDependencies(storeId, close)).map(d => d.localId))
      .toContain('source:' + expense.idempotencyKey)
  })

  it('keeps independent contacts and other stores outside the financial chain', async () => {
    const close = await enqueueSyncEvent({ storeId: 'store-a', eventType: 'day_close.created',
      idempotencyKey: 'close-a', payload: { schemaVersion: 1 }, now: NOW })
    const contact = await enqueueSyncEvent({ storeId: 'store-a', eventType: 'customer.created',
      idempotencyKey: 'contact-a', payload: { schemaVersion: 1 }, now: NOW })
    const other = await enqueueSyncEvent({ storeId: 'store-b', eventType: 'expense.created',
      idempotencyKey: 'expense-b', payload: { schemaVersion: 1, cashMovements: [{}] }, now: NOW })
    const next = await enqueueSyncEvent({ storeId: 'store-a', eventType: 'expense.created',
      idempotencyKey: 'expense-after-close', payload: { schemaVersion: 1, cashMovements: [{}] }, now: NOW })
    expect(contact.causalPredecessorKeys).toBeUndefined()
    expect(other.causalPredecessorKeys).toEqual([])
    expect(next.causalPredecessorKeys).toEqual([close.idempotencyKey])
  })

  it('does not reclaim a terminal conflict even if a legacy row carries an expired lease', async () => {
    const event = await enqueueSyncEvent({ storeId: 'store-a', eventType: 'customer.created',
      idempotencyKey: 'legacy-conflict', payload: {}, now: NOW })
    await db.syncOutbox.update(event.id, {
      status: 'conflict', leaseToken: 'legacy-token', leaseExpiresAt: NOW.toISOString(),
    })
    expect(await claimSyncEvents('store-a', 10, 30_000, NOW)).toEqual([])
    expect(await db.syncOutbox.get(event.id)).toMatchObject({ status: 'conflict' })
  })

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

  it('writes an Outbox event inside the caller-owned transaction and keeps idempotent replay stable', async () => {
    const input = {
      storeId: 'store-a',
      eventType: 'sale.created' as const,
      idempotencyKey: 'transactional-outbox-key-001',
      payload: { total: 725 },
      now: NOW,
    }

    let firstId = ''
    await db.transaction('rw', db.syncOutbox, async () => {
      const first = await enqueueSyncEventInTransaction(input, db.syncOutbox)
      const replay = await enqueueSyncEventInTransaction(input, db.syncOutbox)
      firstId = first.id
      expect(replay.id).toBe(first.id)
    })

    expect(await db.syncOutbox.count()).toBe(1)
    expect(await db.syncOutbox.get(firstId)).toMatchObject({
      storeId: 'store-a',
      eventType: 'sale.created',
      idempotencyKey: 'transactional-outbox-key-001',
      payload: { total: 725 },
      status: 'pending',
    })
  })

  it('rolls back the Outbox event when the caller-owned business transaction aborts', async () => {
    await expect(db.transaction('rw', db.syncOutbox, async () => {
      await enqueueSyncEventInTransaction({
        storeId: 'store-a',
        eventType: 'sale.created' as const,
        idempotencyKey: 'transactional-outbox-rollback-001',
        payload: { employeeId: 'employee-local-1' },
        now: NOW,
      }, db.syncOutbox)
      throw new Error('abort business transaction')
    })).rejects.toThrow('abort business transaction')

    expect(await db.syncOutbox.count()).toBe(0)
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
      id: event.id,
      eventType: event.eventType,
      storeId: event.storeId,
      idempotencyKey: event.idempotencyKey,
      payload: event.payload,
      status: 'pending',
      attempts: 1,
      lastError: 'network unavailable',
      nextAttemptAt: '2026-12-08T12:00:02.000Z',
      leaseToken: undefined,
      leaseExpiresAt: undefined,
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

  it('moves recognized business conflicts to a durable review state without changing the event identity', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'sale.created',
      idempotencyKey: 'sale-business-conflict-001',
      payload: { sale: { id: 'sale-local-1' }, lines: [{ productId: 'product-local-1' }] },
      now: NOW,
    })
    const [claimed] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    const released = await releaseSyncEvent(event.id, claimed.leaseToken!, {
      message: 'insufficient_stock: available quantity changed on another device',
      code: 'P0001',
    }, NOW)

    expect(released).toMatchObject({
      id: event.id,
      eventType: 'sale.created',
      idempotencyKey: 'sale-business-conflict-001',
      payload: event.payload,
      status: 'conflict',
      failureCategory: 'business_conflict',
      attempts: 1,
    })
    expect(await claimSyncEvents('store-a', 1, 30_000, new Date(NOW.getTime() + 60_000))).toHaveLength(0)
  })

  it('stores permanent validation failures for review instead of retrying forever', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'payment.created',
      idempotencyKey: 'payment-permanent-001', payload: { amount: 20 }, now: NOW,
    })
    const [claimed] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    const released = await releaseSyncEvent(event.id, claimed.leaseToken!, {
      message: 'invalid input syntax for integer',
      code: '22P02',
    }, NOW)

    expect(released).toMatchObject({
      status: 'conflict',
      failureCategory: 'permanent',
      attempts: 1,
      idempotencyKey: 'payment-permanent-001',
      payload: { amount: 20 },
    })
    expect(await claimSyncEvents('store-a', 1, 30_000, new Date(NOW.getTime() + 60_000))).toHaveLength(0)
  })

  it('acknowledges only claimed events after successful remote confirmation', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'purchase.created',
      idempotencyKey: 'purchase-outbox-key-007', payload: { total: 300 }, now: NOW,
    })
    expect(await acknowledgeSyncEvent(event.id, 'not-a-lease')).toBe(false)
    const [claimed] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    expect(await acknowledgeSyncEvent(event.id, claimed.leaseToken!, NOW)).toBe(true)
    expect(await acknowledgeSyncEvent(event.id, claimed.leaseToken!, NOW)).toBe(false)
    expect(await getSyncQueueSummary('store-a')).toEqual({ pending: 0, processing: 0, conflict: 0, total: 0 })
  })


  it('renews only a live lease held by the matching token', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'sale.created',
      idempotencyKey: 'sale-lease-renew-001', payload: { total: 125 }, now: NOW,
    })
    const [claimed] = await claimSyncEvents('store-a', 1, 5_000, NOW)
    expect(await renewSyncEvent(event.id, claimed.leaseToken!, 5_000, new Date(NOW.getTime() + 4_000))).toBe(true)
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      status: 'processing',
      idempotencyKey: 'sale-lease-renew-001',
      payload: { total: 125 },
      leaseExpiresAt: new Date(NOW.getTime() + 9_000).toISOString(),
    })
    expect(await renewSyncEvent(event.id, 'stale-token', 5_000, new Date(NOW.getTime() + 4_500))).toBe(false)
  })

  it('rejects expired and reclaimed lease tokens for renewal, acknowledgement, and release', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a', eventType: 'expense.created',
      idempotencyKey: 'expense-stale-lease-001', payload: { amount: 40 }, now: NOW,
    })
    const [oldClaim] = await claimSyncEvents('store-a', 1, 5_000, NOW)
    const expiredAt = new Date(NOW.getTime() + 5_000)
    expect(await acknowledgeSyncEvent(event.id, oldClaim.leaseToken!, expiredAt)).toBe(false)
    expect(await releaseSyncEvent(event.id, oldClaim.leaseToken!, new Error('late response'), expiredAt)).toBeUndefined()

    const [newClaim] = await claimSyncEvents('store-a', 1, 5_000, expiredAt)
    expect(newClaim.leaseToken).not.toBe(oldClaim.leaseToken)
    expect(await renewSyncEvent(event.id, oldClaim.leaseToken!, 5_000, new Date(expiredAt.getTime() + 1))).toBe(false)
    expect(await acknowledgeSyncEvent(event.id, oldClaim.leaseToken!, new Date(expiredAt.getTime() + 1))).toBe(false)
    expect(await releaseSyncEvent(event.id, oldClaim.leaseToken!, new Error('stale worker'), new Date(expiredAt.getTime() + 1))).toBeUndefined()
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      status: 'processing',
      leaseToken: newClaim.leaseToken,
      idempotencyKey: 'expense-stale-lease-001',
      payload: { amount: 40 },
    })
    expect(await acknowledgeSyncEvent(event.id, newClaim.leaseToken!, expiredAt)).toBe(true)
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
    expect(await acknowledgeSyncEvent(event.id, firstClaim.leaseToken!, new Date(NOW.getTime() + 30_000))).toBe(false)
    expect(await releaseSyncEvent(event.id, firstClaim.leaseToken!, new Error('late worker'), new Date(NOW.getTime() + 30_001))).toBeUndefined()
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      status: 'processing',
      leaseToken: secondClaim.leaseToken,
      attempts: 0,
    })
    expect(await acknowledgeSyncEvent(event.id, secondClaim.leaseToken!, new Date(NOW.getTime() + 30_000))).toBe(true)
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
    expect(winners[0][0]).toMatchObject({ id: event.id, status: 'processing' })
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

  it('defers a dependency-blocked event without consuming retry attempts or changing its identity', async () => {
    const event = await enqueueSyncEvent({
      storeId: 'store-a',
      eventType: 'sale.created',
      idempotencyKey: 'sale-waiting-variant-001',
      payload: { schemaVersion: 1, sale: { lines: [{ productId: 'p-1', variantId: 'v-1' }] } },
      now: NOW,
    })
    const [claimed] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    const deferred = await deferSyncEvent(
      event.id,
      claimed.leaseToken!,
      'waiting for productVariant:v-1',
      30_000,
      NOW,
    )

    expect(deferred).toBe(true)
    expect(await db.syncOutbox.get(event.id)).toMatchObject({
      id: event.id,
      status: 'pending',
      attempts: 0,
      idempotencyKey: 'sale-waiting-variant-001',
      payload: event.payload,
      lastError: 'waiting for productVariant:v-1',
      nextAttemptAt: '2026-12-08T12:00:30.000Z',
    })
    expect(await claimSyncEvents('store-a', 1, 30_000, new Date(NOW.getTime() + 29_999))).toHaveLength(0)
    const [retry] = await claimSyncEvents('store-a', 1, 30_000, new Date(NOW.getTime() + 30_000))
    expect(retry).toMatchObject({
      id: event.id,
      eventType: event.eventType,
      storeId: event.storeId,
      idempotencyKey: event.idempotencyKey,
      payload: event.payload,
      attempts: 0,
      status: 'processing',
      dependencyDeferredAt: undefined,
    })
  })

  it('rotates dependency-deferred rows behind independent due events', async () => {
    const first = await enqueueSyncEvent({
      id: 'deferred-event-1', storeId: 'store-a', eventType: 'sale.created',
      idempotencyKey: 'deferred-rotation-first', payload: { schemaVersion: 1 }, now: NOW,
    })
    const second = await enqueueSyncEvent({
      id: 'deferred-event-2', storeId: 'store-a', eventType: 'purchase.created',
      idempotencyKey: 'deferred-rotation-second', payload: { schemaVersion: 1 }, now: NOW,
    })
    const independent = await enqueueSyncEvent({
      id: 'independent-event-3', storeId: 'store-a', eventType: 'customer.created',
      idempotencyKey: 'deferred-rotation-independent', payload: { schemaVersion: 1 }, now: NOW,
    })

    const [firstClaim] = await claimSyncEvents('store-a', 1, 30_000, NOW)
    expect(firstClaim.id).toBe(first.id)
    await deferSyncEvent(first.id, firstClaim.leaseToken!, 'waiting for parent mapping', 1_000, NOW)

    const afterFirstDeferral = new Date(NOW.getTime() + 1_000)
    const [secondClaim] = await claimSyncEvents('store-a', 1, 30_000, afterFirstDeferral)
    expect(secondClaim.id).toBe(second.id)
    await deferSyncEvent(second.id, secondClaim.leaseToken!, 'waiting for variant mapping', 1_000, afterFirstDeferral)

    const [independentClaim] = await claimSyncEvents('store-a', 1, 30_000, afterFirstDeferral)
    expect(independentClaim.id).toBe(independent.id)
  })


  it('serializes simultaneous local worker claims so one Outbox event has only one active owner', async () => {
    const first = await enqueueSyncEvent({
      id: 'parallel-claim-event-a', storeId: 'store-parallel',
      eventType: 'sale.created', idempotencyKey: 'parallel-claim-key-a',
      payload: { total: 120 }, now: NOW,
    })
    const second = await enqueueSyncEvent({
      id: 'parallel-claim-event-b', storeId: 'store-parallel',
      eventType: 'purchase.created', idempotencyKey: 'parallel-claim-key-b',
      payload: { total: 240 }, now: NOW,
    })

    const [workerA, workerB] = await Promise.all([
      claimSyncEvents('store-parallel', 1, 30_000, NOW),
      claimSyncEvents('store-parallel', 1, 30_000, NOW),
    ])
    const claims = [...workerA, ...workerB]

    expect(claims).toHaveLength(2)
    expect(new Set(claims.map((claim) => claim.id))).toEqual(new Set([first.id, second.id]))
    expect(new Set(claims.map((claim) => claim.leaseToken)).size).toBe(2)
    expect(await db.syncOutbox.where('storeId').equals('store-parallel').toArray()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: first.id, status: 'processing' }),
        expect.objectContaining({ id: second.id, status: 'processing' }),
      ]),
    )
  })

  it('SYNC07 retains pending intents, cursor and outbox identity across a database restart', async () => {
    const storeId = 'restart-store'
    const at = NOW.toISOString()
    const event = await enqueueSyncEvent({
      storeId, eventType: 'sale.created', idempotencyKey: 'restart-sale-key',
      payload: { total: 725, lines: [{ productId: 'p-1', quantity: 2 }] }, now: NOW,
    })
    const [claimed] = await claimSyncEvents(storeId, 1, 30_000, NOW)
    expect(claimed.id).toBe(event.id)
    const intent = {
      id: 'restart-intent', storeId, operationType: 'sale',
      fingerprint: 'restart-fingerprint', idempotencyKey: event.idempotencyKey,
      payload: event.payload, executionState: 'executing' as const,
      createdAt: at, updatedAt: at,
    }
    const cursor = { storeId, revision: 17, updatedAt: at }
    await db.operationIntents.add(intent)
    await db.syncCursors.add(cursor)

    db.close()
    await db.open()
    expect(await db.syncOutbox.get(event.id)).toEqual(claimed)
    expect(await db.operationIntents.get(intent.id)).toEqual(intent)
    expect(await db.syncCursors.get(storeId)).toEqual(cursor)
    expect(await claimSyncEvents(storeId, 1, 30_000, new Date(NOW.getTime() + 29_999))).toEqual([])

    const retryAt = new Date(NOW.getTime() + 30_000)
    const [retried] = await claimSyncEvents(storeId, 1, 30_000, retryAt)
    expect(retried).toMatchObject({ id: event.id, idempotencyKey: event.idempotencyKey, payload: event.payload })
    expect(retried.leaseToken).not.toBe(claimed.leaseToken)
    expect(await acknowledgeSyncEvent(event.id, claimed.leaseToken!, retryAt)).toBe(false)
    expect(await db.syncOutbox.get(event.id)).toEqual(retried)
    expect(await db.operationIntents.get(intent.id)).toEqual(intent)
    expect(await db.syncCursors.get(storeId)).toEqual(cursor)
  })

  it('repairs only processing rows with missing or invalid lease expiry during Dexie v10 upgrade', async () => {
    const name = `f14-37-legacy-${crypto.randomUUID()}`
    const legacy = new Dexie(name)
    legacy.version(9).stores({
      syncOutbox: 'id, storeId, idempotencyKey, status, nextAttemptAt, createdAt, [storeId+status+nextAttemptAt], [storeId+createdAt], [storeId+idempotencyKey]',
    })

    const base = {
      storeId: 'store-a',
      eventType: 'sale.created' as const,
      idempotencyKey: 'stable-operation-key',
      payload: { total: 725, lines: [{ productId: 'p-1', quantity: 2 }] },
      attempts: 3,
      nextAttemptAt: '2026-12-08T11:00:00.000Z',
      createdAt: '2026-12-08T10:00:00.000Z',
      updatedAt: '2026-12-08T11:00:00.000Z',
      lastError: 'previous network interruption',
      dependencyDeferredAt: '2026-12-08T10:30:00.000Z',
    }
    await legacy.open()
    await legacy.table('syncOutbox').bulkAdd([
      { ...base, id: 'missing-expiry', status: 'processing', leaseToken: 'orphan-token' },
      { ...base, id: 'invalid-expiry', status: 'processing', leaseExpiresAt: 'not-a-date', leaseToken: 'orphan-token' },
      { ...base, id: 'live-lease', status: 'processing', leaseExpiresAt: '2026-12-08T12:00:30.000Z', leaseToken: 'live-token' },
      { ...base, id: 'expired-lease', status: 'processing', leaseExpiresAt: '2026-12-08T11:59:59.000Z', leaseToken: 'expired-token' },
      { ...base, id: 'pending-row', status: 'pending', leaseToken: undefined, leaseExpiresAt: undefined },
    ])
    legacy.close()

    const upgraded = new ShopDatabase(name)
    try {
      await upgraded.open()
      const missing = await upgraded.syncOutbox.get('missing-expiry')
      const invalid = await upgraded.syncOutbox.get('invalid-expiry')
      expect(missing).toMatchObject({
        id: 'missing-expiry', storeId: 'store-a', eventType: 'sale.created',
        idempotencyKey: 'stable-operation-key', payload: base.payload,
        attempts: 3, status: 'pending', nextAttemptAt: base.nextAttemptAt,
        createdAt: base.createdAt, updatedAt: base.updatedAt,
        lastError: base.lastError, dependencyDeferredAt: base.dependencyDeferredAt,
      })
      expect(missing?.leaseExpiresAt).toBeUndefined()
      expect(missing?.leaseToken).toBeUndefined()
      expect(invalid).toMatchObject({
        id: 'invalid-expiry', idempotencyKey: 'stable-operation-key',
        payload: base.payload, attempts: 3, status: 'pending',
      })
      expect(invalid?.leaseExpiresAt).toBeUndefined()
      expect(invalid?.leaseToken).toBeUndefined()

      await expect(upgraded.syncOutbox.get('live-lease')).resolves.toMatchObject({
        status: 'processing', leaseExpiresAt: '2026-12-08T12:00:30.000Z', leaseToken: 'live-token',
      })
      await expect(upgraded.syncOutbox.get('expired-lease')).resolves.toMatchObject({
        status: 'processing', leaseExpiresAt: '2026-12-08T11:59:59.000Z', leaseToken: 'expired-token',
      })
      await expect(upgraded.syncOutbox.get('pending-row')).resolves.toMatchObject({
        status: 'pending', idempotencyKey: 'stable-operation-key', payload: base.payload,
      })
    } finally {
      upgraded.close()
      await upgraded.delete()
    }
  })

})


describe('Stage 6 durable event actor scope',()=>{
  const ownerScope={userId:'owner-a',role:'owner'} as const
  const staffScope={userId:'staff-a',role:'cashier'} as const
  const localStore={id:'actor-store',storeId:'actor-store',name:'محل',activity:'mixed',role:'owner',ownerUserId:'owner-a',syncStatus:'linked',onboardingCompleted:true,preventNegativeStock:true,createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z'} as const
  it('persists the cache actor atomically and blocks a different actor or role without claiming',async()=>{
    await db.stores.put({...localStore,role:'cashier',cacheAccess:staffScope})
    const event=await enqueueSyncEvent({storeId:localStore.id,eventType:'customer.created',idempotencyKey:'actor-key',payload:{customer:{id:'customer-a'}}})
    expect(event.actorScope).toEqual(staffScope)
    await expect(claimSyncEvents(localStore.id,20,30000,new Date(),undefined,ownerScope)).rejects.toThrow()
    await expect(claimSyncEvents(localStore.id,20,30000,new Date(),undefined,{userId:staffScope.userId,role:'manager'})).rejects.toThrow()
    expect(await db.syncOutbox.get(event.id)).toMatchObject({status:'pending',attempts:0,actorScope:staffScope})
    expect(await claimSyncEvents(localStore.id,20,30000,new Date(),undefined,staffScope)).toHaveLength(1)
  })
  it('preserves legacy unscoped operations but never sends them as staff',async()=>{
    const event=await enqueueSyncEvent({storeId:localStore.id,eventType:'customer.created',idempotencyKey:'legacy-key',payload:{}})
    expect(event.actorScope).toBeUndefined()
    await expect(claimSyncEvents(localStore.id,20,30000,new Date(),undefined,staffScope)).rejects.toThrow()
    expect(await db.syncOutbox.get(event.id)).toMatchObject({status:'pending'})
    expect(await claimSyncEvents(localStore.id,20,30000,new Date(),undefined,ownerScope)).toHaveLength(1)
  })
})
