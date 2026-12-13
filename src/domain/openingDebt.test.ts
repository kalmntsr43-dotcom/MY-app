import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { completeFirstRun } from './setup'
import { createOpeningDebt } from './openingDebt'
import { createPayment } from './operations'
import { adenDateKey } from './ledger'
import { executeWithOperationIntent, acknowledgeCompletedOperationIntent, listPendingOperationIntents } from '../data/operationIntents'

beforeEach(async () => { await db.delete(); await db.open() })

async function fixture() {
  const store = await completeFirstRun({storeName:'محل الاختبار', activity:'grocery', openingCash:0, inventory:[], customerDebts:[{name:'جنديلي',amount:1000}], supplierDebts:[{name:'مورد',amount:2000}], storeId:'s1',ownerUserId:'u1',idempotencyKey:'setup-opening-test'})
  const customer = (await db.customers.where('storeId').equals(store.id).first())!
  const supplier = (await db.suppliers.where('storeId').equals(store.id).first())!
  return {store,customer,supplier}
}
describe('direct opening debts', () => {
  it('adds a previous debt once, without sales, cash or stock, and permits collection', async () => {
    const {store,customer} = await fixture()
    const cmd = {storeId:store.id,partyType:'customer' as const,partyId:customer.id,amount:10000,dateKey:adenDateKey(),idempotencyKey:crypto.randomUUID()}
    const debt = await createOpeningDebt(cmd)
    expect((await createOpeningDebt(cmd)).id).toBe(debt.id)
    expect((await db.customers.get(customer.id))?.balance).toBe(11000)
    expect(await db.sales.count()).toBe(0)
    expect(await db.cashMovements.count()).toBe(0)
    expect(await db.stockMovements.count()).toBe(0)
    expect((await db.syncOutbox.where('[storeId+idempotencyKey]').equals([store.id,cmd.idempotencyKey]).first())?.eventType).toBe('debt.opening_created')
    await createPayment({storeId:store.id,partyType:'customer',partyId:customer.id,amount:3000,idempotencyKey:crypto.randomUUID()})
    expect((await db.customers.get(customer.id))?.balance).toBe(8000)
    expect((await db.cashAccounts.where('storeId').equals(store.id).first())?.balance).toBe(3000)
    expect((await createOpeningDebt(cmd)).id).toBe(debt.id)
    expect((await db.customers.get(customer.id))?.balance).toBe(8000)
  })
  it('supports suppliers and rejects changed retry payloads, invalid values, foreign parties and cashiers', async () => {
    const {store,supplier} = await fixture()
    const cmd = {storeId:store.id,partyType:'supplier' as const,partyId:supplier.id,amount:5000,dateKey:adenDateKey(),idempotencyKey:crypto.randomUUID()}
    await createOpeningDebt(cmd)
    expect((await db.suppliers.get(supplier.id))?.balance).toBe(7000)
    await expect(createOpeningDebt({...cmd,amount:6000})).rejects.toThrow()
    await expect(createOpeningDebt({...cmd,amount:0,idempotencyKey:crypto.randomUUID()})).rejects.toThrow()
    await expect(createOpeningDebt({...cmd,partyId:'foreign',idempotencyKey:crypto.randomUUID()})).rejects.toThrow()
    await db.stores.update(store.id,{role:'cashier'})
    await expect(createOpeningDebt({...cmd,idempotencyKey:crypto.randomUUID()})).rejects.toThrow('إضافة الدين السابق متاحة للمالك والمدير فقط')
    expect((await db.suppliers.get(supplier.id))?.balance).toBe(7000)
  })
})

it('records a recoverable receipt and acknowledges it without changing the debt balance', async () => {
  const {store,customer} = await fixture()
  const command = {storeId:store.id,partyType:'customer' as const,partyId:customer.id,amount:10000,dateKey:adenDateKey()}
  const debt = await executeWithOperationIntent({storeId:store.id,operationType:'opening-debt',payload:command}, key => createOpeningDebt({...command,idempotencyKey:key}))
  const [intent] = await listPendingOperationIntents(store.id,'opening-debt')
  expect(intent.executionState).toBe('completed')
  await acknowledgeCompletedOperationIntent(intent.id)
  expect(await listPendingOperationIntents(store.id,'opening-debt')).toHaveLength(0)
  expect((await db.debts.get(debt.id))?.remainingAmount).toBe(10000)
  expect((await db.customers.get(customer.id))?.balance).toBe(11000)
})

it('preserves optional debt notes in the local record and outbox, and rejects altered retries', async () => {
  const {store,customer} = await fixture()
  const command = {storeId:store.id,partyType:'customer' as const,partyId:customer.id,amount:1000,dateKey:adenDateKey(),idempotencyKey:crypto.randomUUID(),note:'  بضاعة سابقة  '}
  const debt = await createOpeningDebt(command)
  expect(debt.note).toBe('بضاعة سابقة')
  expect((await db.debts.get(debt.id))?.note).toBe(debt.note)
  const event = await db.syncOutbox.where('[storeId+idempotencyKey]').equals([store.id,command.idempotencyKey]).first()
  expect(event?.payload).toMatchObject({ debt: {note:'بضاعة سابقة'} })
  expect((await createOpeningDebt(command)).id).toBe(debt.id)
  await expect(createOpeningDebt({...command,note:'مختلفة'})).rejects.toThrow()
  await expect(createOpeningDebt({...command,idempotencyKey:crypto.randomUUID(),note:'x'.repeat(501)})).rejects.toThrow()
  expect((await db.customers.get(customer.id))?.balance).toBe(2000)
  expect(await db.cashMovements.count()).toBe(0)
  expect(await db.stockMovements.count()).toBe(0)
})
