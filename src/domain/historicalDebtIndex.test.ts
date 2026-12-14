import { it, expect } from 'vitest'
import { historicalDebtBalances } from './historicalDebt'

const cancelDate = () => undefined

function example(): Parameters<typeof historicalDebtBalances>[0] {
  const base = { storeId:'one', createdAt:'2026-01-01', updatedAt:'2026-01-02' }
  const debt = { ...base, partyType:'customer' as const, partyId:'c', referenceId:'one',
    originalAmount:50, remainingAmount:40, settled:false, dateKey:'2026-01-01' }
  const payment = { ...base, id:'p', partyType:'customer' as const, partyId:'c', amount:20,
    dateKey:'2026-01-02', idempotencyKey:'first' }
  const allocation = { ...base, paymentId:'p', amount:10, debtId:'a', id:'x', allocationOrder:0 }
  return {
    storeId:'one', end:'2026-01-01', cancelDate,
    debts:[{...debt,id:'a'}, {...debt,id:'b'}, {...debt,id:'b',storeId:'two'}],
    customers:[{...base,id:'c',name:'C',balance:80,creditLimit:100}],
    payments:[payment,{...payment,storeId:'two'}],
    allocations:[allocation,{...allocation,id:'y',debtId:'b',allocationOrder:1},{...allocation,storeId:'two'}],
    sales:[],purchases:[],suppliers:[],saleReturns:[],purchaseReturns:[],cashMovements:[],
  }
}

it('groups partial payments by date and party without mixing stores or changing the past', () => {
  const data = example()
  expect(historicalDebtBalances(data)).toEqual({periodClosingCustomerDebt:100,periodClosingSupplierDebt:0})
  expect(historicalDebtBalances({...data,end:'2026-01-02'}).periodClosingCustomerDebt).toBe(80)
  expect(data).toEqual(example())
})

it('rejects a duplicate allocation even if the sum still matches the payment', () => {
  const data = example()
  data.allocations[1].debtId = 'a'
  data.debts[0].remainingAmount = 30
  data.debts[1].remainingAmount = 50
  expect(historicalDebtBalances(data).periodClosingCustomerDebt).toBeNull()
})

it('rejects duplicate payments and orphaned debt rows', () => {
  const data = example()
  expect(historicalDebtBalances({...data,payments:[...data.payments,data.payments[0]]}).periodClosingCustomerDebt).toBeNull()
  expect(historicalDebtBalances({...data,customers:[]}).periodClosingCustomerDebt).toBeNull()
})
