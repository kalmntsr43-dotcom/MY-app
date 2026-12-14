import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { closeDay, isDayClosed } from './closing'
import { createExpense, createWithdrawal, createPayment, openCash } from './operations'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('الصندوق وإقفال اليوم', () => {
  it('يفرق المصروف عن السحب ولا يحسب السحب مصروفًا', async () => {
    const timestamp = new Date().toISOString()
    await db.cashAccounts.put({
      id: 'cash', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      balance: 1000, openingBalance: 1000, openedDateKey: '2026-12-06',
    })
    await createExpense({ storeId: 's1', amount: 100, category: 'كهرباء', idempotencyKey: '00000000-0000-4000-8000-000000000001', dateKey: '2026-12-06' })
    await createWithdrawal({ storeId: 's1', amount: 200, note: 'سحب شخصي', idempotencyKey: '00000000-0000-4000-8000-000000000002', dateKey: '2026-12-06' })
    expect((await db.cashAccounts.where('storeId').equals('s1').first())?.balance).toBe(700)
    expect(await db.expenses.where('storeId').equals('s1').count()).toBe(1)
  })

  it('يقفل اليوم ويقارن الفعلي بالمتوقع ويمنع الإقفال مرتين', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل اختبار', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await db.cashAccounts.put({
      id: 'cash', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      balance: 1750, openingBalance: 2000, openedDateKey: '2026-12-06',
    })
    await db.cashMovements.bulkPut([
      {
        id: 'opening', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
        dateKey: '2026-12-06', type: 'opening', amount: 2000, direction: 'in',
        referenceId: 'cash', description: 'رصيد افتتاحي',
      },
      {
        id: 'expense', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
        dateKey: '2026-12-06', type: 'expense', amount: 750, direction: 'out',
        referenceId: 'expense-1', description: 'مصروف',
      },
      {
        id: 'future-sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
        dateKey: '2026-12-07', type: 'sale', amount: 500, direction: 'in',
        referenceId: 'sale-1', description: 'بيع اليوم التالي',
      },
    ])
    const key = '00000000-0000-4000-8000-000000000003'
    const close = await closeDay('s1', 1200, 'فرق عيني', '2026-12-06', key)
    expect(close.expectedCash).toBe(1250)
    expect(close.difference).toBe(-50)
    expect(await isDayClosed('s1', '2026-12-06')).toBe(true)
    await expect(closeDay('s1', 1300, undefined, '2026-12-06', '00000000-0000-4000-8000-000000000004'))
      .rejects.toThrow('تم إقفال هذا اليوم بمبلغ فعلي مختلف')
    const closeAgain = await closeDay('s1', 1200, 'فرق عيني', '2026-12-06', '00000000-0000-4000-8000-000000000004')
    expect(closeAgain.id).toBe(close.id)
    const queued = await db.syncOutbox.where('[storeId+idempotencyKey]')
      .equals(['s1', key]).first()
    expect(queued).toMatchObject({
      eventType: 'day_close.created',
      idempotencyKey: key,
      payload: { schemaVersion: 1, dayClose: { id: close.id, storeId: 's1', difference: -50 } },
    })
    expect(await db.syncOutbox.where('storeId').equals('s1').count()).toBe(1)
    await expect(closeDay('s1', 1200, 'ملاحظة مختلفة', '2026-12-06', key))
      .rejects.toThrow('مفتاح إقفال اليوم مستخدم لطلب مختلف')
  })
})

describe('Stage 4 — atomic cash close and replay', () => {
  const dateKey = '2026-12-06'
  async function seedFinance() {
    const timestamp = new Date().toISOString()
    const base = { storeId: 's4', createdAt: timestamp, updatedAt: timestamp }
    await db.stores.put({ ...base, id: 's4', name: 'محل', activity: 'grocery', role: 'owner', preventNegativeStock: true })
    await db.customers.put({ ...base, id: 'c4', name: 'عميل', creditLimit: 500, balance: 100 })
    await db.debts.put({ ...base, id: 'd4', partyType: 'customer', partyId: 'c4', referenceId: 'stage4-opening-debt', originalAmount: 100, remainingAmount: 100, dateKey, settled: false })
    const opening = { storeId: 's4', openingBalance: 100, dateKey, idempotencyKey: 'stage4-opening-cash' }
    await openCash(opening)
    return opening
  }
  it('rejects new financial postings after close and replays completed requests', async () => {
    const opening = await seedFinance()
    const expense = { storeId: 's4', dateKey, amount: 10, category: 'كهرباء', idempotencyKey: 'stage4-expense-first' }
    const withdrawal = { storeId: 's4', dateKey, amount: 20, note: 'سحب شخصي', idempotencyKey: 'stage4-withdraw-first' }
    const payment = { storeId: 's4', dateKey, amount: 30, partyType: 'customer' as const, partyId: 'c4', idempotencyKey: 'stage4-payment-first' }
    const e = await createExpense(expense)
    await createWithdrawal(withdrawal)
    const p = await createPayment(payment)
    const close = await closeDay('s4', 100, undefined, dateKey, '00000000-0000-4000-8000-000000000410')
    expect(close.expectedCash).toBe(100)
    expect((await openCash(opening)).balance).toBe(100)
    expect((await createExpense(expense)).id).toBe(e.id)
    await expect(createWithdrawal(withdrawal)).resolves.toBeUndefined()
    expect((await createPayment(payment)).id).toBe(p.id)
    await expect(createExpense({ ...expense, idempotencyKey: 'stage4-expense-late' })).rejects.toThrow('تم إقفال هذا اليوم')
    await expect(createWithdrawal({ ...withdrawal, idempotencyKey: 'stage4-withdraw-late' })).rejects.toThrow('تم إقفال هذا اليوم')
    await expect(createPayment({ ...payment, idempotencyKey: 'stage4-payment-late' })).rejects.toThrow('تم إقفال هذا اليوم')
    expect(await db.cashMovements.where('storeId').equals('s4').count()).toBe(4)
    expect((await db.customers.get('c4'))?.balance).toBe(70)
    expect((await db.cashAccounts.where('storeId').equals('s4').first())?.balance).toBe(100)
  })
  it('serializes close-first against a concurrent expense', async () => {
    await seedFinance()
    const results = await Promise.allSettled([
      closeDay('s4', 100, undefined, dateKey, '00000000-0000-4000-8000-000000000411'),
      createExpense({ storeId: 's4', dateKey, amount: 20, category: 'تشغيل', idempotencyKey: 'stage4-expense-race' }),
    ])
    expect(results.map(r => r.status)).toEqual(['fulfilled','rejected'])
    expect(await db.expenses.where('storeId').equals('s4').count()).toBe(0)
    expect((await db.cashAccounts.where('storeId').equals('s4').first())?.balance).toBe(100)
  })
  it('serializes expense-first and includes it in the concurrent close', async () => {
    await seedFinance()
    const [, close] = await Promise.all([
      createExpense({ storeId: 's4', dateKey, amount: 20, category: 'تشغيل', idempotencyKey: 'stage4-expense-first-race' }),
      closeDay('s4', 80, undefined, dateKey, '00000000-0000-4000-8000-000000000412'),
    ])
    expect(close.expectedCash).toBe(80)
    expect(close.difference).toBe(0)
  })
  it('cannot create opening cash on a closed empty day', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({ id: 'empty', storeId: 'empty', createdAt: timestamp, updatedAt: timestamp, name: 'محل', activity: 'grocery', role: 'owner', preventNegativeStock: true })
    await closeDay('empty', 0, undefined, dateKey, '00000000-0000-4000-8000-000000000413')
    await expect(openCash({ storeId: 'empty', dateKey, openingBalance: 100, idempotencyKey: 'stage4-open-late' })).rejects.toThrow('تم إقفال هذا اليوم')
    expect(await db.cashAccounts.where('storeId').equals('empty').count()).toBe(0)
  })
})

it('freezes the historical cash prefix, but permits a new later-date transaction', async () => {
  const timestamp=new Date().toISOString()
  await db.stores.put({id:'prefix',storeId:'prefix',createdAt:timestamp,updatedAt:timestamp,name:'محل',activity:'grocery',role:'owner',preventNegativeStock:true})
  await openCash({storeId:'prefix',openingBalance:100,dateKey:'2026-12-05',idempotencyKey:'stage4-prefix-opening'})
  await closeDay('prefix',100,undefined,'2026-12-08','00000000-0000-4000-8000-000000000450')
  await expect(createExpense({storeId:'prefix',amount:10,category:'نقل',dateKey:'2026-12-07',idempotencyKey:'stage4-prefix-blocked'})).rejects.toThrow('تم إقفال هذا اليوم')
  await createExpense({storeId:'prefix',amount:10,category:'نقل',dateKey:'2026-12-09',idempotencyKey:'stage4-prefix-open'})
  expect((await db.cashAccounts.where('storeId').equals('prefix').first())?.balance).toBe(90)
  expect((await db.dayCloses.where('storeId').equals('prefix').first())?.expectedCash).toBe(100)
})

describe('FIN03-006 exact cash reconciliation', () => {
  const timestamp = '2026-12-10T00:00:00.000Z'
  const storeId = 'fin03-cash'
  const dateKey = '2026-12-10'
  const base = {storeId,createdAt:timestamp,updatedAt:timestamp}
  async function seed(balance:number) {
    await db.stores.put({...base,id:storeId,name:'FIN03',activity:'grocery',role:'owner',preventNegativeStock:true})
    await db.cashAccounts.put({...base,id:'fin03-cash-account',balance,openingBalance:0,openedDateKey:dateKey})
  }
  it('matches exact cloud SUM even when primary-key ordering would overflow an intermediate total', async () => {
    const max = Number.MAX_SAFE_INTEGER
    await seed(max)
    // Chronological order: max deposited, two withdrawn, two deposited.
    // IndexedDB primary-key order reads both inflows first.
    await db.cashMovements.bulkPut([
      {...base,id:'a',dateKey,type:'opening',amount:max,direction:'in',referenceId:'fin03-cash-account',description:'opening'},
      {...base,id:'c',dateKey,type:'withdrawal',amount:2,direction:'out',referenceId:'fin03-cash-account',description:'withdrawal'},
      {...base,id:'b',dateKey,type:'sale',amount:2,direction:'in',referenceId:'fin03-sale',description:'sale'},
    ])
    const close = await closeDay(storeId,max,'exact',dateKey,'00000000-0000-4000-8000-000000306001')
    expect(close.expectedCash).toBe(max)
    expect(close.difference).toBe(0)
    expect((await db.cashAccounts.get('fin03-cash-account'))?.balance).toBe(max)
  })
  it('refuses duplicate local cash accounts without creating a close or outbox event',async()=>{
    await seed(0)
    await db.cashAccounts.put({...base,id:'fin03-duplicate',balance:0,openingBalance:0,openedDateKey:dateKey})
    await expect(closeDay(storeId,0,undefined,dateKey,'00000000-0000-4000-8000-000000306002')).rejects.toThrow('حسابات صندوق مكررة')
    expect(await db.dayCloses.count()).toBe(0)
    expect(await db.syncOutbox.count()).toBe(0)
    expect(await db.cashAccounts.count()).toBe(2)
  })
  it('rejects a changed historical note even with a fresh request key',async()=>{
    await seed(0)
    const original=await closeDay(storeId,0,'original',dateKey,'00000000-0000-4000-8000-000000306003')
    await expect(closeDay(storeId,0,'changed',dateKey,'00000000-0000-4000-8000-000000306004')).rejects.toThrow('ملاحظة مختلفة')
    expect((await closeDay(storeId,0,'original',dateKey,'00000000-0000-4000-8000-000000306005')).id).toBe(original.id)
    expect(await db.dayCloses.toArray()).toEqual([original])
    expect(await db.syncOutbox.count()).toBe(1)
  })
  it('refuses a corrupt movement date rather than misclassifying the historical balance',async()=>{
    await seed(1)
    await db.cashMovements.put({...base,id:'invalid-date',dateKey:'2026-02-30',type:'opening',amount:1,direction:'in',referenceId:'fin03-cash-account',description:'invalid date'})
    await expect(closeDay(storeId,1,undefined,dateKey,'00000000-0000-4000-8000-000000306006')).rejects.toThrow('تاريخ الإقفال غير صالح')
    expect(await db.dayCloses.count()).toBe(0)
    expect(await db.syncOutbox.count()).toBe(0)
    expect((await db.cashAccounts.get('fin03-cash-account'))?.balance).toBe(1)
  })
  it('rejects a genuinely unsafe final signed total or zero year',async()=>{
    const max=Number.MAX_SAFE_INTEGER
    await seed(max)
    await db.cashMovements.bulkPut([
      {...base,id:'a',dateKey,type:'opening',amount:max,direction:'in',referenceId:'fin03-cash-account',description:'opening'},
      {...base,id:'b',dateKey,type:'sale',amount:2,direction:'in',referenceId:'fin03-sale',description:'sale'},
    ])
    await expect(closeDay(storeId,max,undefined,dateKey,'00000000-0000-4000-8000-000000306007')).rejects.toThrow('الحد الحسابي الآمن')
    await expect(closeDay(storeId,0,undefined,'0000-01-01','00000000-0000-4000-8000-000000306008')).rejects.toThrow('تاريخ الإقفال غير صالح')
    expect(await db.dayCloses.count()).toBe(0)
    expect(await db.syncOutbox.count()).toBe(0)
  })
})
