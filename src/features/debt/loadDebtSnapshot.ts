import { db } from '../../data/db'
import type { Customer, Supplier, Debt, Payment, PaymentAllocation, Purchase, PurchaseReturn, CashMovement, StockMovement } from '../../domain/types'

interface DebtSnapshot { customers: Customer[]; suppliers: Supplier[]; debts: Debt[]; payments: Payment[]; paymentAllocations: PaymentAllocation[]; purchases: Purchase[]; purchaseReturns: PurchaseReturn[]; cashMovements: CashMovement[]; stockMovements: StockMovement[] }
export const emptyDebtSnapshot: DebtSnapshot = { customers: [], suppliers: [], debts: [], payments: [], paymentAllocations: [], purchases: [], purchaseReturns: [], cashMovements: [], stockMovements: [] }

/** Preserve the original restricted customer-only transaction and full read transaction. */
export async function loadDebtSnapshot(storeId: string, supplierAccess: boolean): Promise<DebtSnapshot> {
  if (!supplierAccess) {
    const [customerRows,debtRows] = await db.transaction('r',[db.customers,db.debts],async()=>Promise.all([
        db.customers.where('storeId').equals(storeId).toArray(),
        db.debts.where('storeId').equals(storeId).filter(row=>row.partyType==='customer').toArray(),
      ]))
    return { ...emptyDebtSnapshot, customers: customerRows, debts: debtRows }
  }
  const rows = await db.transaction('r', [db.customers, db.suppliers, db.debts, db.payments, db.paymentAllocations, db.purchases, db.purchaseReturns, db.cashMovements, db.stockMovements], async () => Promise.all([
      db.customers.where('storeId').equals(storeId).toArray(),
      db.suppliers.where('storeId').equals(storeId).toArray(),
      db.debts.where('storeId').equals(storeId).toArray(),
      db.payments.where('storeId').equals(storeId).toArray(),
      db.paymentAllocations.where('storeId').equals(storeId).toArray(),
      db.purchases.where('storeId').equals(storeId).toArray(),
      db.purchaseReturns.where('storeId').equals(storeId).toArray(),
      db.cashMovements.where('storeId').equals(storeId).toArray(),
      db.stockMovements.where('storeId').equals(storeId).toArray(),
    ]))
  return { customers: rows[0], suppliers: rows[1], debts: rows[2], payments: rows[3], paymentAllocations: rows[4], purchases: rows[5], purchaseReturns: rows[6], cashMovements: rows[7], stockMovements: rows[8] }
}
