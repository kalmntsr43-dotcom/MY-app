import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import {
  discardPendingOperationIntent,
  executeWithOperationIntent,
  listPendingOperationIntents,
} from './operationIntents'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('F14-20/F14-21 — durable operation intent lifecycle and recovery', () => {
  it('persists the same key after a failed attempt and database reopen', async () => {
    const input = {
      storeId: 'intent-store',
      operationType: 'sale',
      payload: { lines: [{ productId: 'p-1', quantity: 2 }], cashPaid: 300 },
    }
    let firstKey = ''
    await expect(executeWithOperationIntent(input, async (key) => {
      firstKey = key
      throw new Error('simulated interrupted attempt')
    })).rejects.toThrow('simulated interrupted attempt')

    const pendingBeforeRestart = await listPendingOperationIntents(input.storeId, 'sale')
    expect(pendingBeforeRestart).toHaveLength(1)
    expect(pendingBeforeRestart[0].idempotencyKey).toBe(firstKey)
    expect(pendingBeforeRestart[0].payload).toEqual(input.payload)

    db.close()
    await db.open()
    let retryKey = ''
    const result = await executeWithOperationIntent(input, async (key) => {
      retryKey = key
      return 'confirmed'
    })

    expect(result).toBe('confirmed')
    expect(retryKey).toBe(firstKey)
    expect(await listPendingOperationIntents(input.storeId, 'sale')).toHaveLength(0)
  })

  it('creates a different intent when the command payload changes', async () => {
    const base = { storeId: 'intent-store', operationType: 'payment', payload: { partyId: 'c-1', amount: 100 } }
    let firstKey = ''
    await expect(executeWithOperationIntent(base, async (key) => {
      firstKey = key
      throw new Error('offline')
    })).rejects.toThrow('offline')

    let changedKey = ''
    await expect(executeWithOperationIntent(
      { ...base, payload: { partyId: 'c-1', amount: 150 } },
      async (key) => {
        changedKey = key
        throw new Error('offline')
      },
    )).rejects.toThrow('offline')

    expect(changedKey).not.toBe(firstKey)
    expect(await listPendingOperationIntents(base.storeId, 'payment')).toHaveLength(2)
  })

  it('retires an intent only after the operation resolves successfully', async () => {
    const input = { storeId: 'intent-store', operationType: 'expense', payload: { amount: 75 } }
    await expect(executeWithOperationIntent(input, async () => {
      throw new Error('validation failed')
    })).rejects.toThrow('validation failed')
    expect(await listPendingOperationIntents(input.storeId, 'expense')).toHaveLength(1)

    await executeWithOperationIntent(input, async () => ({ saved: true }))
    expect(await listPendingOperationIntents(input.storeId, 'expense')).toHaveLength(0)
  })

  it('isolates otherwise identical intents by store', async () => {
    const payload = { amount: 50 }
    let storeAKey = ''
    let storeBKey = ''
    await expect(executeWithOperationIntent(
      { storeId: 'store-a', operationType: 'expense', payload },
      async (key) => { storeAKey = key; throw new Error('retry') },
    )).rejects.toThrow('retry')
    await expect(executeWithOperationIntent(
      { storeId: 'store-b', operationType: 'expense', payload },
      async (key) => { storeBKey = key; throw new Error('retry') },
    )).rejects.toThrow('retry')
    expect(storeAKey).not.toBe(storeBKey)
  })

  it('deletes only the explicitly discarded pending intent', async () => {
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
})
