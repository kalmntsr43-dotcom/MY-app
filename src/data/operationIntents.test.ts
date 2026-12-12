import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { enqueueSyncEvent } from './syncOutbox'
import {
  acknowledgeCompletedOperationIntent,
  discardPendingOperationIntent,
  executeWithOperationIntent,
  listPendingOperationIntents,
} from './operationIntents'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('F14-20/F14-21/F14-22 — durable operation intent lifecycle', () => {
  it('persists and reuses the same key after a failed attempt and database reopen', async () => {
    const input = { storeId: 'intent-store', operationType: 'sale', payload: { lines: [{ productId: 'p-1', quantity: 2 }], cashPaid: 300 } }
    let firstKey = ''
    await expect(executeWithOperationIntent(input, async (key) => { firstKey = key; throw new Error('simulated interrupted attempt') })).rejects.toThrow('simulated interrupted attempt')
    const pendingBeforeRestart = await listPendingOperationIntents(input.storeId, 'sale')
    expect(pendingBeforeRestart).toHaveLength(1)
    expect(pendingBeforeRestart[0].idempotencyKey).toBe(firstKey)
    expect(pendingBeforeRestart[0].executionState).toBe('needs_review')
    expect(pendingBeforeRestart[0].payload).toEqual(input.payload)
    db.close()
    await db.open()
    let retryKey = ''
    const result = await executeWithOperationIntent(input, async (key) => {
      retryKey = key
      await db.operations.add({ id: 'retry-operation-1', storeId: input.storeId, dateKey: '2026-12-10', operation: 'sale', idempotencyKey: key, referenceId: 'sale-retry-1', createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z' })
      return 'confirmed'
    })
    expect(result).toBe('confirmed')
    expect(retryKey).toBe(firstKey)
    const completed = (await listPendingOperationIntents(input.storeId, 'sale'))[0]
    expect(completed.executionState).toBe('completed')
    await acknowledgeCompletedOperationIntent(completed.id)
    expect(await listPendingOperationIntents(input.storeId, 'sale')).toHaveLength(0)
  })

  it('creates a different intent when the command payload changes', async () => {
    const base = { storeId: 'intent-store', operationType: 'payment', payload: { partyId: 'c-1', amount: 100 } }
    let firstKey = ''
    await expect(executeWithOperationIntent(base, async (key) => { firstKey = key; throw new Error('offline') })).rejects.toThrow('offline')
    let changedKey = ''
    await expect(executeWithOperationIntent({ ...base, payload: { partyId: 'c-1', amount: 150 } }, async (key) => { changedKey = key; throw new Error('offline') })).rejects.toThrow('offline')
    expect(changedKey).not.toBe(firstKey)
    expect(await listPendingOperationIntents(base.storeId, 'payment')).toHaveLength(2)
  })

  it('keeps a successful local result until explicit UI acknowledgement', async () => {
    const input = { storeId: 'intent-store', operationType: 'expense', payload: { amount: 75 } }
    await expect(executeWithOperationIntent(input, async () => { throw new Error('validation failed') })).rejects.toThrow('validation failed')
    expect(await listPendingOperationIntents(input.storeId, 'expense')).toHaveLength(1)
    let key = ''
    await executeWithOperationIntent(input, async (idempotencyKey) => {
      key = idempotencyKey
      await db.operations.add({ id: 'expense-operation-1', storeId: input.storeId, dateKey: '2026-12-10', operation: 'expense', idempotencyKey, referenceId: 'expense-1', createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z' })
      return { saved: true }
    })
    const completed = (await listPendingOperationIntents(input.storeId, 'expense'))[0]
    expect(completed.executionState).toBe('completed')
    expect(completed.idempotencyKey).toBe(key)
    expect(await listPendingOperationIntents(input.storeId, 'expense')).toHaveLength(1)
    await expect(executeWithOperationIntent(input, async () => ({ duplicate: true }))).rejects.toThrow('العملية السابقة حُفظت محلياً')
    expect(await listPendingOperationIntents(input.storeId, 'expense')).toHaveLength(1)
    await acknowledgeCompletedOperationIntent(completed.id)
    expect(await listPendingOperationIntents(input.storeId, 'expense')).toHaveLength(0)
  })

  it('does not acknowledge a completed intent without its matching local operation marker', async () => {
    const input = { storeId: 'intent-store', operationType: 'expense', payload: { amount: 95 } }
    await executeWithOperationIntent(input, async () => 'local result')
    const completed = (await listPendingOperationIntents(input.storeId, 'expense'))[0]
    await expect(acknowledgeCompletedOperationIntent(completed.id)).rejects.toThrow('لا يوجد سجل عملية محلي مطابق')
    expect(await db.operationIntents.get(completed.id)).toBeDefined()
  })

  it('isolates otherwise identical intents by store', async () => {
    const payload = { amount: 50 }
    let storeAKey = ''
    let storeBKey = ''
    await expect(executeWithOperationIntent({ storeId: 'store-a', operationType: 'expense', payload }, async (key) => { storeAKey = key; throw new Error('retry') })).rejects.toThrow('retry')
    await expect(executeWithOperationIntent({ storeId: 'store-b', operationType: 'expense', payload }, async (key) => { storeBKey = key; throw new Error('retry') })).rejects.toThrow('retry')
    expect(storeAKey).not.toBe(storeBKey)
  })

  it('deletes only an explicitly discarded intent with no commit evidence', async () => {
    const first = { storeId: 'intent-store', operationType: 'sale', payload: { amount: 100 } }
    const second = { storeId: 'intent-store', operationType: 'sale', payload: { amount: 200 } }
    await expect(executeWithOperationIntent(first, async () => { throw new Error('offline') })).rejects.toThrow('offline')
    await expect(executeWithOperationIntent(second, async () => { throw new Error('offline') })).rejects.toThrow('offline')
    const pending = await listPendingOperationIntents('intent-store', 'sale')
    expect(pending).toHaveLength(2)
    await discardPendingOperationIntent(pending[0].id)
    const remaining = await listPendingOperationIntents('intent-store', 'sale')
    expect(remaining).toHaveLength(1)
    expect(remaining[0].id).toBe(pending[1].id)
    expect(remaining[0].idempotencyKey).toBe(pending[1].idempotencyKey)
  })

  it('blocks discard while an Outbox event exists for the same key', async () => {
    const input = { storeId: 'intent-store', operationType: 'sale', payload: { amount: 125 } }
    await expect(executeWithOperationIntent(input, async () => { throw new Error('offline') })).rejects.toThrow('offline')
    const intent = (await listPendingOperationIntents(input.storeId, 'sale'))[0]
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'sale.created', idempotencyKey: intent.idempotencyKey, payload: { sale: { id: 'sale-local-1' } } })
    await expect(discardPendingOperationIntent(intent.id)).rejects.toThrow('يوجد حدث مزامنة محفوظ')
    expect(await db.operationIntents.get(intent.id)).toBeDefined()
    expect(await db.syncOutbox.count()).toBe(1)
  })

  it('blocks discard when a local operation marker exists after Outbox acknowledgement', async () => {
    const input = { storeId: 'intent-store', operationType: 'sale', payload: { amount: 225 } }
    await expect(executeWithOperationIntent(input, async () => { throw new Error('response lost') })).rejects.toThrow('response lost')
    const intent = (await listPendingOperationIntents(input.storeId, 'sale'))[0]
    await db.operations.add({ id: 'operation-committed-1', storeId: input.storeId, dateKey: '2026-12-10', operation: 'sale', idempotencyKey: intent.idempotencyKey, referenceId: 'sale-local-1', createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z' })
    await expect(discardPendingOperationIntent(intent.id)).rejects.toThrow('يوجد سجل عملية محلي')
    expect(await db.operationIntents.get(intent.id)).toBeDefined()
  })

  it('blocks discard for an intent left executing by an app interruption', async () => {
    const input = { storeId: 'intent-store', operationType: 'payment', payload: { amount: 80 } }
    await expect(executeWithOperationIntent(input, async () => { throw new Error('interrupted') })).rejects.toThrow('interrupted')
    const intent = (await listPendingOperationIntents(input.storeId, 'payment'))[0]
    await db.operationIntents.update(intent.id, { executionState: 'executing' })
    await expect(discardPendingOperationIntent(intent.id)).rejects.toThrow('غير مؤكدة')
    expect(await db.operationIntents.get(intent.id)).toBeDefined()
  })

  it('reuses the original key after local commit and app interruption before intent retirement', async () => {
    const input = { storeId: 'intent-store', operationType: 'sale', payload: { saleId: 'sale-local-commit-1', total: 400 } }
    let originalKey = ''
    await expect(executeWithOperationIntent(input, async (key) => { originalKey = key; throw new Error('simulated interruption before local commit') })).rejects.toThrow('simulated interruption before local commit')
    const intent = (await listPendingOperationIntents(input.storeId, 'sale'))[0]
    await db.operationIntents.update(intent.id, { executionState: 'executing' })
    await db.transaction('rw', db.operations, db.syncOutbox, async () => {
      await db.operations.add({ id: 'operation-local-commit-1', storeId: input.storeId, dateKey: '2026-12-10', operation: 'sale', idempotencyKey: originalKey, referenceId: 'sale-local-commit-1', createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z' })
      await db.syncOutbox.add({ id: 'outbox-local-commit-1', storeId: input.storeId, eventType: 'sale.created', idempotencyKey: originalKey, payload: { saleId: 'sale-local-commit-1', total: 400 }, status: 'pending', attempts: 0, nextAttemptAt: '2026-12-10T10:00:00.000Z', createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z' })
    })
    db.close()
    await db.open()
    let retryKey = ''
    const result = await executeWithOperationIntent(input, async (key) => {
      retryKey = key
      const existing = await db.operations.where('[storeId+idempotencyKey]').equals([input.storeId, key]).first()
      if (existing) return existing.referenceId
      throw new Error('local idempotency marker missing')
    })
    expect(result).toBe('sale-local-commit-1')
    expect(retryKey).toBe(originalKey)
    expect(await db.operations.count()).toBe(1)
    expect(await db.syncOutbox.count()).toBe(1)
    const completed = (await listPendingOperationIntents(input.storeId, 'sale'))[0]
    expect(completed.executionState).toBe('completed')
    await acknowledgeCompletedOperationIntent(completed.id)
    expect(await listPendingOperationIntents(input.storeId, 'sale')).toHaveLength(0)
  })
})

describe('financial draft retry guard', () => {
  it.each(['sale','purchase','payment'])('blocks changed %s commands before execution and reuses the original key', async operationType => {
    const input = {storeId:'guarded-store',operationType,payload:{partyId:'p1',amount:100}}
    const options = {requireOriginalPending:true}
    let originalKey = ''
    await expect(executeWithOperationIntent(input, async key => { originalKey = key; throw new Error('interrupted') }, options)).rejects.toThrow('interrupted')
    let executed = false
    await expect(executeWithOperationIntent({...input,payload:{partyId:'p1',amount:200}}, async () => { executed = true }, options)).rejects.toThrow('توجد مسودة غير مؤكدة')
    expect(executed).toBe(false)
    expect(await listPendingOperationIntents(input.storeId,operationType)).toHaveLength(1)
    expect(await executeWithOperationIntent(input, async key => key, options)).toBe(originalKey)
  })
  it('keeps guarded pending checks scoped to a store and permitted account type', async () => {
    const input = {storeId:'a',operationType:'payment',payload:{partyType:'supplier',amount:100}}
    await expect(executeWithOperationIntent(input, async () => { throw new Error('interrupted') })).rejects.toThrow('interrupted')
    const options = {requireOriginalPending:true,pendingScope:(intent: {payload:unknown}) => (intent.payload as {partyType?:string}).partyType==='customer'}
    expect(await executeWithOperationIntent({...input,payload:{partyType:'customer',amount:100}}, async () => 'customer', options)).toBe('customer')
    expect(await executeWithOperationIntent({...input,storeId:'b'}, async () => 'other store', {requireOriginalPending:true})).toBe('other store')
  })
})
