import type { CashMovement, Customer, Debt, Payment, PaymentAllocation, Purchase, PurchaseReturn, Sale, SaleReturn, Supplier } from './types'
import { sumSafeIntegers } from './money'

type Side = 'customer' | 'supplier'
type Invoice = {id:string; partyId?:string; dateKey:string; creditPaid:number; status:string; sourceType?: Sale['sourceType']; restaurantOrderId?:string}
type Refund = {id:string; invoiceId:string; dateKey:string; totalAmount:number}
const validMoney = (n:number) => Number.isSafeInteger(n) && n>=0
const validDate = (d:string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d+'T00:00:00Z')) && new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d
// Preserve all rows in input order. Duplicate and orphan checks below still
// operate on the original scoped records, including partial payments.
function groupRows<T>(rows: readonly T[], key: (item: T) => string) {
  const groups = new Map<string,T[]>()
  for (const row of rows) {
    const id = key(row)
    const bucket = groups.get(id)
    if (bucket) bucket.push(row)
    else groups.set(id,[row])
  }
  return groups
}

export function historicalDebtBalances(input:{
  storeId:string; end:string; debts:Debt[]; payments:Payment[]; allocations:PaymentAllocation[];
  sales:Sale[]; purchases:Purchase[]; saleReturns:SaleReturn[]; purchaseReturns:PurchaseReturn[];
  customers:Customer[]; suppliers:Supplier[]; cashMovements:CashMovement[];
  cancelDate:(kind:'sale'|'purchase',invoice:Invoice)=>string|undefined
}) {
  const scope=<T extends {storeId:string}>(rows:T[])=>rows.filter(r=>r.storeId===input.storeId)
  const payments=scope(input.payments), allocations=scope(input.allocations), movements=scope(input.cashMovements)
  const allDebts=scope(input.debts)
  const allocationsByPayment = groupRows(allocations, row => row.paymentId)
  const allocationsByDebt = groupRows(allocations, row => row.debtId)
  const paymentsById = groupRows(payments, row => row.id)
  const movementsByRefund = groupRows(movements.filter(row => row.type==='sale_return'||row.type==='purchase_return'), row => row.referenceId ?? '')
  const calculate=(side:Side):number|null=>{
    try {
      const debts=allDebts.filter(d=>d.partyType===side)
      const invoices:Invoice[]=side==='customer'?scope(input.sales).map(s=>({...s,partyId:s.customerId})):scope(input.purchases).map(p=>({...p,partyId:p.supplierId}))
      const refunds:Refund[]=side==='customer'?scope(input.saleReturns).map(r=>({...r,invoiceId:r.saleId})):scope(input.purchaseReturns).map(r=>({...r,invoiceId:r.purchaseId}))
      const parties=side==='customer'?scope(input.customers):scope(input.suppliers)
      const partyIds = new Set(parties.map(p=>p.id))
      const debtsByParty = groupRows(debts, row=>row.partyId)
      const debtById=new Map(debts.map(d=>[d.id,d])), invoiceById=new Map(invoices.map(i=>[i.id,i]))
      if(debtById.size!==debts.length || invoiceById.size!==invoices.length || new Set(refunds.map(r=>r.id)).size!==refunds.length) return null
      const deltas=new Map<string,Map<string,number>>()
      const add=(d:Debt,date:string,amount:number)=>{
        if(!validDate(date)||date<d.dateKey||!validMoney(amount)) throw new Error('invalid debt reduction')
        const events=deltas.get(d.id)??new Map<string,number>()
        events.set(date,sumSafeIntegers([events.get(date)??0,amount]))
        deltas.set(d.id,events)
      }
      const byInvoice=new Map<string,Debt[]>()
      for(const d of debts){
        if(!validDate(d.dateKey)||!validMoney(d.originalAmount)||!validMoney(d.remainingAmount)||d.remainingAmount>d.originalAmount||d.settled!==(d.remainingAmount===0)||!partyIds.has(d.partyId)) return null
        if(d.isOpeningDebt===true)continue
        const invoice=invoiceById.get(d.referenceId)
        if(!invoice){if(d.referenceId!==input.storeId)return null;continue}
        if(invoice.partyId!==d.partyId||invoice.dateKey!==d.dateKey)return null
        const linked=byInvoice.get(invoice.id)??[];linked.push(d);byInvoice.set(invoice.id,linked)
      }
      for(const i of invoices){
        const linked=byInvoice.get(i.id)??[]
        if(!validMoney(i.creditPaid)||sumSafeIntegers(linked.map(d=>d.originalAmount))!==i.creditPaid)return null
        if(i.status==='cancelled'&&linked.length){
          const day=input.cancelDate(side==='customer'?'sale':'purchase',i)
          if(!day)return null
          for(const d of linked){
            let reduction=d.originalAmount
            if(i.sourceType==='restaurant'||i.restaurantOrderId){
              const paid=allocationsByDebt.get(d.id)??[]
              if(paid.some(a=>!paymentsById.get(a.paymentId)?.some(p=>p.dateKey<=day)))return null
              reduction=sumSafeIntegers([reduction,-sumSafeIntegers(paid.map(a=>a.amount))])
            }
            add(d,day,reduction)
          }
        }else if(i.status!=='confirmed'&&i.status!=='cancelled')return null
      }
      const sidePayments=payments.filter(p=>p.partyType===side)
      const paymentIds=new Set(sidePayments.map(p=>p.id))
      if(paymentIds.size!==sidePayments.length||allocations.some(a=>debtById.has(a.debtId)&&!paymentIds.has(a.paymentId)))return null
      for(const p of sidePayments){
        const rows=allocationsByPayment.get(p.id)??[]
        if(!validMoney(p.amount)||p.amount===0||!rows.length||new Set(rows.map(a=>a.debtId)).size!==rows.length||sumSafeIntegers(rows.map(a=>a.amount))!==p.amount)return null
        for(const a of rows){const d=debtById.get(a.debtId);if(!d||d.partyId!==p.partyId||a.amount<=0)return null;add(d,p.dateKey,a.amount)}
      }
      for(const refund of refunds){
        const invoice=invoiceById.get(refund.invoiceId)
        if(!invoice||invoice.status==='cancelled'||!validMoney(refund.totalAmount)||!validDate(refund.dateKey)||refund.dateKey<invoice.dateKey)return null
        const cash=(movementsByRefund.get(refund.id)??[]).filter(m=>m.referenceId===refund.id&&m.type===(side==='customer'?'sale_return':'purchase_return'))
        if(cash.some(m=>m.direction!==(side==='customer'?'out':'in')||m.dateKey!==refund.dateKey||!validMoney(m.amount)))return null
        const credit=sumSafeIntegers([refund.totalAmount,-sumSafeIntegers(cash.map(m=>m.amount))])
        if(credit<0)return null
        if(credit){const linked=byInvoice.get(invoice.id)??[];if(linked.length!==1)return null;add(linked[0],refund.dateKey,credit)}
      }
      const closing:number[]=[]
      for(const d of debts){
        let running=d.originalAmount, atEnd=d.dateKey<=input.end?running:0
        for(const [date,amount] of [...(deltas.get(d.id)??new Map<string,number>())].sort(([a],[b])=>a.localeCompare(b))){
          running=sumSafeIntegers([running,-amount]);if(running<0)return null
          if(date<=input.end)atEnd=running
        }
        if(running!==d.remainingAmount)return null
        closing.push(atEnd)
      }
      for(const p of parties){if(!validMoney(p.balance)||sumSafeIntegers((debtsByParty.get(p.id)??[]).map(d=>d.remainingAmount))!==p.balance)return null}
      return sumSafeIntegers(closing)
    }catch{return null}
  }
  return {periodClosingCustomerDebt:calculate('customer'),periodClosingSupplierDebt:calculate('supplier')}
}
