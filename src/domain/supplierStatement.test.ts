import { describe, expect, it } from 'vitest'
import { buildSupplierStatement } from './supplierStatement'
import type { Debt, Purchase, PurchaseReturn, CashMovement, Payment, PaymentAllocation, StockMovement } from './types'

describe('supplier statement',()=>{
  it('includes opening debt, exact cash/credit return split, payment and dated cancellation',()=>{
    const b={storeId:'s',createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z'}
    const debts:Debt[]=[
      {...b,id:'opening',referenceId:'s',partyId:'supplier',partyType:'supplier',dateKey:'2026-12-05',originalAmount:30,remainingAmount:30,settled:false},
      {...b,id:'debt',referenceId:'p',partyId:'supplier',partyType:'supplier',dateKey:'2026-12-06',originalAmount:100,remainingAmount:50,settled:false},
      {...b,id:'cancel-debt',referenceId:'cp',partyId:'supplier',partyType:'supplier',dateKey:'2026-12-06',originalAmount:40,remainingAmount:0,settled:true},
    ]
    const purchases:Purchase[]=[
      {...b,id:'p',supplierId:'supplier',dateKey:'2026-12-06',status:'confirmed',idempotencyKey:'p',total:150,cashPaid:50,creditPaid:100,lines:[]},
      {...b,id:'cp',supplierId:'supplier',dateKey:'2026-12-06',status:'cancelled',idempotencyKey:'cp',total:40,cashPaid:0,creditPaid:40,lines:[]},
    ]
    const returns:PurchaseReturn[]=[{...b,id:'ret',purchaseId:'p',dateKey:'2026-12-07',totalAmount:40,idempotencyKey:'ret',lines:[]}]
    const cashMovements:CashMovement[]=[{...b,id:'cash',referenceId:'ret',dateKey:'2026-12-07',type:'purchase_return',direction:'in',amount:10,description:'refund'}]
    const payments:Payment[]=[{...b,id:'pay',partyType:'supplier',partyId:'supplier',dateKey:'2026-12-08',amount:20,idempotencyKey:'pay'}]
    const stockMovements:StockMovement[]=[{...b,id:'cancel',referenceId:'cp',productId:'product',dateKey:'2026-12-09',type:'purchase_cancel',quantityChange:-1,costImpact:-40}]
    const allocations:PaymentAllocation[]=[{...b,id:'allocation',paymentId:'pay',debtId:'debt',allocationOrder:0,amount:20}]
    const input={storeId:'s',supplierId:'supplier',balance:80,debts,purchases,returns,payments,allocations,cashMovements,stockMovements}
    const statement=buildSupplierStatement(input)
    expect(statement.errors).toEqual([])
    expect(statement.rows.find(r=>r.id==='opening:opening')?.increase).toBe(30)
    expect(statement.rows.find(r=>r.id==='return:ret')?.decrease).toBe(30)
    expect(statement.rows.at(-1)).toMatchObject({id:'cancel:cp',balance:80})
    expect(buildSupplierStatement({...input,cashMovements:[]}).errors.length).toBeGreaterThan(0)
    expect(buildSupplierStatement({...input,stockMovements:[]}).errors.length).toBeGreaterThan(0)
    expect(buildSupplierStatement({...input,balance:81}).errors.length).toBeGreaterThan(0)
    expect(buildSupplierStatement({...input,allocations:[]}).errors.length).toBeGreaterThan(0)
  })
})
