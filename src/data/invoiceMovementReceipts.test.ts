import { describe, expect, it } from 'vitest'
import { planInvoiceMovements, resolveInvoiceMovementReceipts } from './invoiceMovementReceipts'
const doc = { id:'invoice', cashPaid:100, lines:[{lineId:'l1',productId:'p',quantity:1,cost:40},{lineId:'l2',productId:'p',quantity:1,cost:40}] }
const movements = doc.lines.map((l,i)=>({id:'m'+i,storeId:'s',referenceId:'invoice',type:'sale',productId:'p',quantityChange:-1,costImpact:-40,sourceLineId:l.lineId}))
const cashMovements = [{id:'c',storeId:'s',referenceId:'invoice',type:'sale',amount:100,direction:'in'}]
const result = {stockMovementReceipts:[{lineId:'l2',remoteId:'r2'},{lineId:'l1',remoteId:'r1'}],cashMovementRemoteId:'rc'}
describe('invoice movement receipts',()=>{
  it('maps identical product lines by stable line identity regardless of receipt order',()=>{
    const plan=planInvoiceMovements('sale','s',doc,{stockMovements:[...movements].reverse(),cashMovements})
    expect(resolveInvoiceMovementReceipts(plan,result)).toEqual([{entityType:'stockMovement',localId:'m0',remoteId:'r1'},{entityType:'stockMovement',localId:'m1',remoteId:'r2'},{entityType:'cashMovement',localId:'c',remoteId:'rc'}])
  })
  it('rejects ambiguous legacy duplicate lines and mismatched tenants',()=>{
    expect(()=>planInvoiceMovements('sale','s',doc,{stockMovements:movements.map(m=>({...m,sourceLineId:undefined})),cashMovements})).toThrow()
    expect(()=>planInvoiceMovements('sale','other',doc,{stockMovements:movements,cashMovements})).toThrow()
  })
  it('does not acknowledge incomplete or duplicate receipts',()=>{
    const plan=planInvoiceMovements('sale','s',doc,{stockMovements:movements,cashMovements})
    expect(()=>resolveInvoiceMovementReceipts(plan,{...result,stockMovementReceipts:result.stockMovementReceipts.slice(1)})).toThrow()
    expect(()=>resolveInvoiceMovementReceipts(plan,{...result,stockMovementReceipts:result.stockMovementReceipts.map(r=>({...r,remoteId:'same'}))})).toThrow()
    expect(()=>resolveInvoiceMovementReceipts(plan,{...result,cashMovementRemoteId:null})).toThrow()
  })
})
