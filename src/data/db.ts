import Dexie, { type EntityTable } from 'dexie'
import { bootWorkspaceDatabaseName } from './workspaceDatabaseScope'
import { dismissDatabaseLifecycleNotice, publishDatabaseLifecycleNotice } from './databaseLifecycle'
import type {
  CashAccount,
  CashMovement,
  Customer,
  Debt,
  Payment,
  PaymentAllocation,
  Expense,
  AuditRecord,
  DamageRecord,
  OperationLog,
  Product,
  ProductVariant,
  Purchase,
  Sale,
  Store,
  Supplier,
  SaleReturn,
  PurchaseReturn,
  SuspendedCart,
  StockCount,
  StockMovement,
  DayClose,
  Employee,
  EmployeePayTerm,
  EmployeeWorkEntry,
  EmployeeLedgerEntry,
} from '../domain/types'


export type SyncEventType =
  | 'cash.opening_created'
  | 'sale.created'
  | 'purchase.created'
  | 'payment.created'
  | 'expense.created'
  | 'cash.withdrawal_created'
  | 'sale_return.created'
  | 'purchase_return.created'
  | 'inventory.damage_created'
  | 'inventory.stock_count_created'
  | 'sale.cancelled'
  | 'purchase.cancelled'
  | 'product.created'
  | 'product.updated'
  | 'product.archived'
  | 'productVariant.created'
  | 'productVariant.updated'
  | 'productVariant.archived'
  | 'customer.created'
  | 'supplier.created'
  | 'debt.opening_created'
  | 'day_close.created'

export type SyncEntityType =
  | 'product'
  | 'productVariant'
  | 'customer'
  | 'supplier'
  | 'sale'
  | 'purchase'
  | 'debt'
  | 'payment'
  | 'paymentAllocation'
  | 'cashAccount'
  | 'cashMovement'
  | 'expense'
  | 'saleReturn'
  | 'purchaseReturn'
  | 'saleLine'
  | 'purchaseLine'
  | 'saleReturnLine'
  | 'purchaseReturnLine'
  | 'damage'
  | 'stockCount'
  | 'stockMovement'
  | 'employee'
  | 'employeePayTerm'
  | 'employeeWorkEntry'
  | 'employeeLedgerEntry'

export interface SyncEntityMapping {
  id: string
  storeId: string
  entityType: SyncEntityType
  localId: string
  remoteId: string
  createdAt: string
  updatedAt: string
}

export interface SyncCursor {
  storeId: string
  revision: number
  updatedAt: string
}

export interface OperationIntentRecord {
  id: string
  storeId: string
  operationType: string
  fingerprint: string
  idempotencyKey: string
  payload: unknown
  executionState?: 'executing' | 'needs_review' | 'completed'
  createdAt: string
  updatedAt: string
}

export interface SyncOutboxRecord {
  failureCategory?: 'business_conflict' | 'permanent'
  /** Local provenance, never a server authorization grant. */
  actorScope?: { userId: string; role: Store['role'] }

  id: string
  storeId: string
  eventType: SyncEventType
  idempotencyKey: string
  payload: Record<string, unknown>
  status: 'pending' | 'processing' | 'conflict'
  attempts: number
  nextAttemptAt: string
  dependencyDeferredAt?: string
  /** Earlier queued operations that must be acknowledged before this lifecycle write. */
  causalPredecessorKeys?: string[]
  leaseExpiresAt?: string
  leaseToken?: string
  lastError?: string
  createdAt: string
  updatedAt: string
}

export class ShopDatabase extends Dexie {
  stores!: EntityTable<Store, 'id'>
  products!: EntityTable<Product, 'id'>
  productVariants!: EntityTable<ProductVariant, 'id'>
  customers!: EntityTable<Customer, 'id'>
  suppliers!: EntityTable<Supplier, 'id'>
  sales!: EntityTable<Sale, 'id'>
  purchases!: EntityTable<Purchase, 'id'>
  debts!: EntityTable<Debt, 'id'>
  payments!: EntityTable<Payment, 'id'>
  paymentAllocations!: EntityTable<PaymentAllocation, 'id'>
  cashAccounts!: EntityTable<CashAccount, 'id'>
  cashMovements!: EntityTable<CashMovement, 'id'>
  expenses!: EntityTable<Expense, 'id'>
  operations!: EntityTable<OperationLog, 'id'>
  saleReturns!: EntityTable<SaleReturn, 'id'>
  purchaseReturns!: EntityTable<PurchaseReturn, 'id'>
  damages!: EntityTable<DamageRecord, 'id'>
  audits!: EntityTable<AuditRecord, 'id'>
  suspendedCarts!: EntityTable<SuspendedCart, 'id'>
  stockMovements!: EntityTable<StockMovement, 'id'>
  stockCounts!: EntityTable<StockCount, 'id'>
  dayCloses!: EntityTable<DayClose, 'id'>
  employees!: EntityTable<Employee, 'id'>
  employeePayTerms!: EntityTable<EmployeePayTerm, 'id'>
  employeeWorkEntries!: EntityTable<EmployeeWorkEntry, 'id'>
  employeeLedgerEntries!: EntityTable<EmployeeLedgerEntry, 'id'>
  syncOutbox!: EntityTable<SyncOutboxRecord, 'id'>
  syncEntityMappings!: EntityTable<SyncEntityMapping, 'id'>
  syncCursors!: EntityTable<SyncCursor, 'storeId'>
  operationIntents!: EntityTable<OperationIntentRecord, 'id'>

  constructor(name = 'daftar-al-mahall-v2') {
    super(name)
    this.version(2).stores({
      stores: 'id, createdAt',
      products: 'id, storeId, barcode, category, archived',
      customers: 'id, storeId, name',
      suppliers: 'id, storeId, name',
      sales: 'id, storeId, dateKey, customerId, idempotencyKey',
      purchases: 'id, storeId, dateKey, supplierId, idempotencyKey',
      debts: 'id, storeId, partyType, partyId, settled, dateKey',
      payments: 'id, storeId, dateKey, partyType, partyId, idempotencyKey, [storeId+idempotencyKey]',
      paymentAllocations: 'id, storeId, paymentId, debtId, [paymentId+allocationOrder]',
      cashAccounts: 'id, storeId, openedDateKey',
      cashMovements: 'id, storeId, dateKey, referenceId, type, [storeId+dateKey]',
      expenses: 'id, storeId, dateKey',
      operations: 'id, storeId, idempotencyKey, [storeId+idempotencyKey], referenceId',
      saleReturns: 'id, storeId, saleId, dateKey, idempotencyKey, [storeId+idempotencyKey]',
      purchaseReturns: 'id, storeId, purchaseId, dateKey, idempotencyKey, [storeId+idempotencyKey]',
      damages: 'id, storeId, productId, dateKey, idempotencyKey, [storeId+idempotencyKey]',
      audits: 'id, storeId, referenceId, dateKey, idempotencyKey, [storeId+idempotencyKey]',
      suspendedCarts: 'id, storeId, suspendedAt',
      stockMovements: 'id, storeId, productId, dateKey, type, referenceId',
      stockCounts: 'id, storeId, productId, dateKey, idempotencyKey',
      dayCloses: 'id, storeId, dateKey, idempotencyKey, [storeId+idempotencyKey], [storeId+dateKey]',
    })
    this.version(3).stores({
      syncOutbox: 'id, storeId, idempotencyKey, status, nextAttemptAt, createdAt, [storeId+status+nextAttemptAt], [storeId+createdAt], [storeId+idempotencyKey]',
    })
    this.version(4).stores({
      syncEntityMappings: 'id, storeId, entityType, &[storeId+entityType+localId], &[storeId+entityType+remoteId]',
    })
    this.version(5).stores({
      syncEntityMappings: 'id, storeId, entityType, localId, remoteId, &[storeId+entityType+localId], &[storeId+entityType+remoteId]',
    })
    this.version(6).stores({
      syncCursors: 'storeId, revision, updatedAt',
    })
    this.version(7).stores({
      productVariants: 'id, storeId, productId, sku, barcode, archived, [storeId+productId]',
    })
    this.version(8).stores({
      employees: 'id, storeId, fullName, status, [storeId+status]',
      employeePayTerms: 'id, storeId, employeeId, frequency, effectiveFrom, [storeId+employeeId], [employeeId+effectiveFrom]',
      employeeWorkEntries: 'id, storeId, employeeId, payTermId, workDate, status, idempotencyKey, [storeId+idempotencyKey], [storeId+employeeId+workDate]',
      employeeLedgerEntries: 'id, storeId, employeeId, movementType, dateKey, idempotencyKey, workEntryId, reversalOfId, [storeId+idempotencyKey], [storeId+employeeId+dateKey]',
    })
    this.version(9).stores({
      operationIntents: 'id, storeId, operationType, fingerprint, createdAt, [storeId+operationType+fingerprint]',
    })

    this.version(10).stores({}).upgrade(async (tx) => {
      const outbox = tx.table<SyncOutboxRecord, string>('syncOutbox')
      await outbox.toCollection().modify((record) => {
        if (record.status !== 'processing') return

        const expiresAt = record.leaseExpiresAt
        let hasValidExpiry = false
        if (typeof expiresAt === 'string' && expiresAt.length > 0) {
          try {
            hasValidExpiry = new Date(expiresAt).toISOString() === expiresAt
          } catch {
            hasValidExpiry = false
          }
        }

        if (hasValidExpiry) return

        // Recover only rows that cannot ever satisfy the existing lease-expiry
        // reclaim predicate. Preserve event identity, payload, retry count,
        // scheduling, dependency metadata, and diagnostic timestamps.
        record.status = 'pending'
        delete record.leaseExpiresAt
        delete record.leaseToken
      })
    })
  }
}

export const db = new ShopDatabase(bootWorkspaceDatabaseName)

// Close this tab's connection immediately when another app version requests an
// IndexedDB upgrade. Never delete or recreate the database as a fallback.
db.on('versionchange', (event) => {
  db.close()
  publishDatabaseLifecycleNotice({
    type: 'versionchange',
    oldVersion: event.oldVersion,
    newVersion: event.newVersion,
  })
})

db.on('blocked', (event) => {
  publishDatabaseLifecycleNotice({
    type: 'blocked',
    oldVersion: event.oldVersion,
    newVersion: event.newVersion,
  })
})

db.on('ready', () => {
  dismissDatabaseLifecycleNotice()
})
