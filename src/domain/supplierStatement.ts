import { debtSourceLabel } from './debtPresentation'
import { sumSafeIntegers, subtractSafeIntegers, formatMoney } from './money'
import type { Debt, Payment, PaymentAllocation, Purchase, PurchaseReturn, CashMovement, StockMovement } from './types'

export interface SupplierStatementRow {
  id: string; dateKey: string; title: string; detail: string; increase: number; decrease: number; balance: number
}
export function buildSupplierStatement(input: {
  storeId: string; supplierId: string; balance: number; debts: Debt[]; purchases: Purchase[];
  returns: PurchaseReturn[]; payments: Payment[]; allocations: PaymentAllocation[]; cashMovements: CashMovement[]; stockMovements: StockMovement[]
}) {
  const scoped = <T extends {storeId: string}>(rows: T[]) => rows.filter(row => row.storeId === input.storeId)
  const debts = scoped(input.debts).filter(d => d.partyType === 'supplier' && d.partyId === input.supplierId)
  const purchases = scoped(input.purchases).filter(p => p.supplierId === input.supplierId)
  const ids = new Set(purchases.map(p => p.id))
  const cash = scoped(input.cashMovements)
  const stock = scoped(input.stockMovements)
  const events: Array<Omit<SupplierStatementRow, 'balance'> & {sort: number}> = []
  const errors: string[] = []
  const money = (amount: number) => Number.isSafeInteger(amount) && amount >= 0
  const add = (e: typeof events[number]) => {
    if (!money(e.increase) || !money(e.decrease)) { errors.push('قيمة حركة غير صالحة'); return }
    events.push(e)
  }
  try {
    for (const debt of debts) {
      if (!money(debt.originalAmount) || !money(debt.remainingAmount) || debt.remainingAmount > debt.originalAmount || debt.settled !== (debt.remainingAmount === 0)) errors.push('بيانات دين غير متطابقة')
      if (!ids.has(debt.referenceId)) {
        if (debt.referenceId !== input.storeId) { errors.push('مصدر دين غير متاح'); continue }
        add({id:'opening:'+debt.id,dateKey:debt.dateKey,title:debtSourceLabel(debt,input.storeId),detail:'إثبات رصيد بلا فاتورة، دون حركة نقدية جديدة' + (debt.note ? ' · ' + debt.note : ''),increase:debt.originalAmount,decrease:0,sort:0})
      }
    }
    for (const purchase of purchases) {
      add({id:'purchase:'+purchase.id,dateKey:purchase.dateKey,title:'فاتورة شراء',detail:'فاتورة '+purchase.id.slice(0,8)+' · الإجمالي '+formatMoney(purchase.total)+' · نقداً '+formatMoney(purchase.cashPaid),increase:purchase.creditPaid,decrease:0,sort:0})
      const linked = debts.filter(d => d.referenceId === purchase.id)
      if (sumSafeIntegers(linked.map(d => d.originalAmount)) !== purchase.creditPaid) errors.push('دين فاتورة لا يطابق قيمتها الآجلة')
      if (purchase.status === 'cancelled') {
        const dates = new Set([...cash,...stock].filter(m => m.type === 'purchase_cancel' && m.referenceId === purchase.id).map(m => m.dateKey))
        const date = dates.size === 1 ? [...dates][0] : undefined
        if (!date || date < purchase.dateKey) errors.push('تاريخ إلغاء فاتورة غير متاح')
        else add({id:'cancel:'+purchase.id,dateKey:date,title:'إلغاء شراء',detail:'عكس الفاتورة '+purchase.id.slice(0,8),increase:0,decrease:purchase.creditPaid,sort:1})
      }
    }
    for (const returned of scoped(input.returns).filter(r => ids.has(r.purchaseId))) {
      const related = cash.filter(m => m.referenceId === returned.id && m.type === 'purchase_return')
      if (related.some(m => m.direction !== 'in' || !money(m.amount) || m.dateKey !== returned.dateKey)) { errors.push('حركة نقدية للمرتجع غير صالحة'); continue }
      const credit = subtractSafeIntegers(returned.totalAmount,sumSafeIntegers(related.map(m => m.amount)))
      add({id:'return:'+returned.id,dateKey:returned.dateKey,title:'مرتجع شراء',detail:'مرتجع فاتورة '+returned.purchaseId.slice(0,8)+' · الإجمالي '+formatMoney(returned.totalAmount),increase:0,decrease:credit,sort:1})
    }
    const paymentRows = scoped(input.payments).filter(p => p.partyType === 'supplier' && p.partyId === input.supplierId)
    const debtById = new Map(debts.map(d => [d.id,d]))
    const paymentIds = new Set(paymentRows.map(p=>p.id))
    const allocations = scoped(input.allocations)
    if (allocations.some(a=>debtById.has(a.debtId) && !paymentIds.has(a.paymentId))) errors.push('توزيع مرتبط بتسديد غير متاح')
    for (const payment of paymentRows) {
      const rows=allocations.filter(a=>a.paymentId===payment.id)
      if (rows.length === 0 || rows.some(a=>!debtById.has(a.debtId) || !money(a.amount) || a.amount===0 || debtById.get(a.debtId)!.dateKey>payment.dateKey)
          || new Set(rows.map(a=>a.debtId)).size!==rows.length
          || sumSafeIntegers(rows.map(a=>a.amount))!==payment.amount) errors.push('توزيع التسديد لا يطابق الديون أو تاريخها')
      add({id:'payment:'+payment.id,dateKey:payment.dateKey,title:'تسديد للمورد',detail:(payment.channel || 'دون تحديد طريقة الدفع')+' · '+(payment.note || 'تسديد'),increase:0,decrease:payment.amount,sort:2})
    }
    events.sort((a,b)=>a.dateKey.localeCompare(b.dateKey)||a.sort-b.sort||a.id.localeCompare(b.id))
    let running=0
    const rows=events.map(e=>{running=sumSafeIntegers([running,e.increase,-e.decrease]);return {...e,balance:running}})
    const outstanding=sumSafeIntegers(debts.map(d=>d.remainingAmount))
    if (!money(input.balance) || outstanding !== input.balance || running !== input.balance) errors.push('الرصيد الجاري لا يطابق إجمالي الديون ورصيد المورد')
    return {rows,errors:[...new Set(errors)]}
  } catch {
    return {rows: [] as SupplierStatementRow[],errors:['تعذر مطابقة مبالغ كشف المورد ضمن الحد الحسابي الآمن']}
  }
}
