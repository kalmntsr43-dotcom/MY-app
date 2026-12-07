import { db } from './db'
import type { Repository } from './repositories'
import type { EntityId } from '../domain/types'

export const dexieRepository: Repository = {
  stores: {
    get: (id) => db.stores.get(id),
    put: (value) => db.stores.put(value),
  },
  products: {
    get: (id) => db.products.get(id),
    put: (value) => db.products.put(value),
  },
  customers: {
    get: (id) => db.customers.get(id),
    put: (value) => db.customers.put(value),
  },
  suppliers: {
    get: (id) => db.suppliers.get(id),
    put: (value) => db.suppliers.put(value),
  },
  sales: {
    get: (id) => db.sales.get(id),
    put: (value) => db.sales.put(value),
  },
  purchases: {
    get: (id) => db.purchases.get(id),
    put: (value) => db.purchases.put(value),
  },
  debts: {
    get: (id) => db.debts.get(id),
    put: (value) => db.debts.put(value),
    whereStore: (storeId: EntityId) => db.debts.where('storeId').equals(storeId).toArray(),
  },
  payments: {
    get: (id) => db.payments.get(id),
    put: (value) => db.payments.put(value),
    getByKey: (storeId: EntityId, key: string) =>
      db.payments.where('[storeId+idempotencyKey]').equals([storeId, key]).first(),
  },
  paymentAllocations: {
    put: (value) => db.paymentAllocations.put(value),
    wherePayment: (paymentId: EntityId) => db.paymentAllocations.where('paymentId').equals(paymentId).sortBy('allocationOrder'),
  },
  cashAccounts: {
    getByStore: (storeId) => db.cashAccounts.where('storeId').equals(storeId).first(),
    put: (value) => db.cashAccounts.put(value),
  },
  cashMovements: {
    put: (value) => db.cashMovements.put(value),
  },
  expenses: {
    put: (value) => db.expenses.put(value),
  },
  operations: {
    getByKey: async (storeId, key) =>
      db.operations.where('[storeId+idempotencyKey]').equals([storeId, key]).first(),
    put: (value) => db.operations.put(value),
  },
  saleReturns: {
    put: (value) => db.saleReturns.put(value),
  },
  purchaseReturns: {
    put: (value) => db.purchaseReturns.put(value),
  },
  damages: {
    put: (value) => db.damages.put(value),
  },
  audits: {
    put: (value) => db.audits.put(value),
  },
}
