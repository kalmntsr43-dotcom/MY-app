import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../data/db'
import { getEmployeeBalance, createPayTerm, recordWork, postEmployeeMovement } from '../../domain/employeeLedger'
import { loadEmployeeSnapshot } from './loadEmployeeSnapshot'

beforeEach(async () => { await db.delete(); await db.open() })

describe('employee read snapshot', () => {
  it('publishes a single selected employee and preserves existing local ledger balances and store isolation', async () => {
    const stamp='2026-12-10T00:00:00Z'
    await db.cashAccounts.put({id:'cash-a',storeId:'a',balance:5000,openingBalance:5000,openedDateKey:'2026-12-10',createdAt:stamp,updatedAt:stamp})
    await db.employees.bulkPut([
      {id:'one',storeId:'a',fullName:'أحمد',status:'active',createdAt:stamp,updatedAt:stamp},
      {id:'two',storeId:'a',fullName:'علي',status:'active',createdAt:stamp,updatedAt:stamp},
      {id:'foreign',storeId:'b',fullName:'خالد',status:'active',createdAt:stamp,updatedAt:stamp},
    ])
    const term=await createPayTerm({storeId:'a',employeeId:'two',frequency:'daily',amountYer:500,workUnit:'day',standardUnitsPerPeriod:1,effectiveFrom:'2026-12-01'})
    await recordWork({storeId:'a',employeeId:'two',payTermId:term.id,workDate:'2026-12-10',workUnit:'day',quantity:1})
    await postEmployeeMovement({storeId:'a',employeeId:'two',movementType:'bonus_accrual',amountYer:1000,dateKey:'2026-12-10',description:'test',idempotencyKey:'bonus'})
    const before=await Promise.all([db.employees.toArray(),db.employeePayTerms.toArray(),db.employeeWorkEntries.toArray(),db.employeeLedgerEntries.toArray(),db.cashMovements.toArray()])
    const snapshot=await loadEmployeeSnapshot('a',false,'two')
    expect(snapshot.activeId).toBe('two')
    expect(snapshot.employees.map(e=>e.id).sort()).toEqual(['one','two'])
    expect(snapshot.terms).toEqual([term])
    expect(snapshot.work).toHaveLength(1)
    expect(snapshot.ledger).toHaveLength(1)
    expect(snapshot.balance).toEqual(await getEmployeeBalance('a','two'))
    expect(snapshot.balance?.payable).toBe(1000)
    expect((await loadEmployeeSnapshot('a',false,'foreign')).activeId).not.toBe('foreign')
    expect((await loadEmployeeSnapshot('empty',false,'two')).balance).toBeNull()
    expect(await Promise.all([db.employees.toArray(),db.employeePayTerms.toArray(),db.employeeWorkEntries.toArray(),db.employeeLedgerEntries.toArray(),db.cashMovements.toArray()])).toEqual(before)
  })
})
