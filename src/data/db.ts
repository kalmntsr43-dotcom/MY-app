import Dexie, { type EntityTable } from 'dexie'
import type {
  CashAccount,
  CashMovement,
  Customer,
  Debt,
  Expense,
  OperationLog,
  Product,
  Purchase,
  Sale,
  Store,
  Supplier,
} from '../domain/types'

export class ShopDatabase extends Dexie {
  stores!: EntityTable<Store, 'id'>
  products!: EntityTable<Product, 'id'>
  customers!: EntityTable<Customer, 'id'>
  suppliers!: EntityTable<Supplier, 'id'>
  sales!: EntityTable<Sale, 'id'>
  purchases!: EntityTable<Purchase, 'id'>
  debts!: EntityTable<Debt, 'id'>
  cashAccounts!: EntityTable<CashAccount, 'id'>
  cashMovements!: EntityTable<CashMovement, 'id'>
  expenses!: EntityTable<Expense, 'id'>
  operations!: EntityTable<OperationLog, 'id'>

  constructor(name = 'daftar-al-mahall') {
    super(name)
    this.version(1).stores({
      stores: 'id, createdAt',
      products: 'id, storeId, barcode, category, archived',
      customers: 'id, storeId, name',
      suppliers: 'id, storeId, name',
      sales: 'id, storeId, dateKey, customerId, idempotencyKey',
      purchases: 'id, storeId, dateKey, supplierId, idempotencyKey',
      debts: 'id, storeId, partyType, partyId, settled, dateKey',
      cashAccounts: 'id, storeId, openedDateKey',
      cashMovements: 'id, storeId, dateKey, referenceId',
      expenses: 'id, storeId, dateKey',
      operations: 'id, storeId, idempotencyKey, [storeId+idempotencyKey], referenceId',
    })
  }
}

export const db = new ShopDatabase()
