import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../data/db'
import { completeFirstRun } from '../../domain/setup'
import { loadDebtSnapshot } from './loadDebtSnapshot'

beforeEach(async () => { await db.delete(); await db.open() })
describe('debt screen read boundary', () => {
  it('returns only customer rows to a restricted viewer and never crosses store boundaries', async () => {
    for (const [storeId,ownerUserId,amount] of [['shop-a','owner-a',1000],['shop-b','owner-b',2000]] as const) {
      await completeFirstRun({storeName:storeId,activity:'grocery',openingCash:0,inventory:[],customerDebts:[{name:'عميل '+storeId,amount}],supplierDebts:[{name:'مورد '+storeId,amount:amount+100}],storeId,ownerUserId,idempotencyKey:'setup-'+storeId})
    }
    const full = await loadDebtSnapshot('shop-a',true)
    const restricted = await loadDebtSnapshot('shop-a',false)
    expect(full.customers).toHaveLength(1)
    expect(full.suppliers).toHaveLength(1)
    expect(full.debts).toHaveLength(2)
    expect(full.customers[0].balance).toBe(1000)
    expect(full.suppliers[0].balance).toBe(1100)
    expect(restricted.customers).toEqual(full.customers)
    expect(restricted.debts).toEqual(full.debts.filter(row=>row.partyType==='customer'))
    for (const field of ['suppliers','payments','paymentAllocations','purchases','purchaseReturns','cashMovements','stockMovements'] as const) expect(restricted[field]).toEqual([])
    const other = await loadDebtSnapshot('shop-b',true)
    expect(other.customers[0].balance).toBe(2000)
    expect(await db.debts.count()).toBe(4)
  })
})
