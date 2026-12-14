import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../data/db'
import { completeFirstRun } from '../../domain/setup'
import { createExpense, createWithdrawal } from '../../domain/operations'
import { closeDay } from '../../domain/closing'
import { loadCashSnapshot } from './loadCashSnapshot'

beforeEach(async () => { await db.delete(); await db.open() })

describe('cash snapshot read boundary', () => {
  it('retains exact cash, distinct expense and withdrawal, day-close and tenant boundaries without writing', async () => {
    for (const [storeId,openingCash] of [['a',5000],['b',9000]] as const) {
      await completeFirstRun({storeName:'shop-'+storeId,activity:'grocery',openingCash,inventory:[],customerDebts:[],supplierDebts:[],storeId,ownerUserId:'owner-'+storeId,idempotencyKey:'setup-'+storeId})
    }
    await createExpense({storeId:'a',amount:300,category:'مصاريف',note:'test',idempotencyKey:'expense'})
    await createWithdrawal({storeId:'a',amount:200,note:'test',idempotencyKey:'withdrawal'})
    const closed=await closeDay('a',4500,'test')
    const before=await Promise.all([db.cashAccounts.toArray(),db.cashMovements.toArray(),db.expenses.toArray(),db.dayCloses.toArray(),db.syncOutbox.toArray()])
    const a=await loadCashSnapshot('a'), b=await loadCashSnapshot('b')
    expect(a.cash?.balance).toBe(4500)
    expect(a.close).toEqual(closed)
    expect(a.close?.difference).toBe(0)
    expect(a.expenses).toHaveLength(1)
    expect(a.expenses[0].amount).toBe(300)
    expect(a.movements.filter(m=>m.type==='withdrawal').map(m=>m.amount)).toEqual([200])
    expect(a.movements.every(m=>m.storeId==='a')).toBe(true)
    expect(b.cash?.balance).toBe(9000)
    expect(b.expenses).toEqual([])
    expect(b.close).toBeNull()
    expect(await Promise.all([db.cashAccounts.toArray(),db.cashMovements.toArray(),db.expenses.toArray(),db.dayCloses.toArray(),db.syncOutbox.toArray()])).toEqual(before)
  })
})

it('starts a fresh daily read without synthesizing a close or resetting running cash', async () => {
  await completeFirstRun({storeName:'midnight',activity:'grocery',openingCash:5000,inventory:[],customerDebts:[],supplierDebts:[],storeId:'midnight',ownerUserId:'owner',idempotencyKey:'setup-midnight'})
  const { adenDateKey } = await import('../../domain/ledger')
  const today = adenDateKey()
  const tomorrow = adenDateKey(new Date(Date.now() + 86_400_000))
  const closed = await closeDay('midnight',4900,'counted',today)
  const before = await Promise.all([db.cashAccounts.toArray(),db.dayCloses.toArray(),db.syncOutbox.toArray()])
  const next = await loadCashSnapshot('midnight',tomorrow)
  expect(next.dateKey).toBe(tomorrow)
  expect(next.close).toBeNull()
  expect(next.cash?.balance).toBe(5000)
  expect(closed.difference).toBe(-100)
  expect(await Promise.all([db.cashAccounts.toArray(),db.dayCloses.toArray(),db.syncOutbox.toArray()])).toEqual(before)
})
