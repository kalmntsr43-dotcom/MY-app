import type {
  CashAccount,
  CashMovement,
  Customer,
  Debt,
  Payment,
  PaymentAllocation,
  Expense,
  EntityId,
  OperationLog,
  SaleReturn,
  PurchaseReturn,
  DamageRecord,
  AuditRecord,
  Product,
  Purchase,
  Sale,
  Store,
  Supplier,
} from '../domain/types'

export interface Repository {
  stores: { get: (id: EntityId) => Promise<Store | undefined>; put: (value: Store) => Promise<EntityId> }
  products: { get: (id: EntityId) => Promise<Product | undefined>; put: (value: Product) => Promise<EntityId> }
  customers: { get: (id: EntityId) => Promise<Customer | undefined>; put: (value: Customer) => Promise<EntityId> }
  suppliers: { get: (id: EntityId) => Promise<Supplier | undefined>; put: (value: Supplier) => Promise<EntityId> }
  sales: { get: (id: EntityId) => Promise<Sale | undefined>; put: (value: Sale) => Promise<EntityId> }
  purchases: { get: (id: EntityId) => Promise<Purchase | undefined>; put: (value: Purchase) => Promise<EntityId> }
  debts: { get: (id: EntityId) => Promise<Debt | undefined>; put: (value: Debt) => Promise<EntityId>; whereStore: (storeId: EntityId) => Promise<Debt[]> }
  payments: { get: (id: EntityId) => Promise<Payment | undefined>; put: (value: Payment) => Promise<EntityId>; getByKey: (storeId: EntityId, key: string) => Promise<Payment | undefined> }
  paymentAllocations: { put: (value: PaymentAllocation) => Promise<EntityId>; wherePayment: (paymentId: EntityId) => Promise<PaymentAllocation[]> }
  cashAccounts: { getByStore: (storeId: EntityId) => Promise<CashAccount | undefined>; put: (value: CashAccount) => Promise<EntityId> }
  cashMovements: { put: (value: CashMovement) => Promise<EntityId> }
  expenses: { put: (value: Expense) => Promise<EntityId> }
  operations: { getByKey: (storeId: EntityId, key: string) => Promise<OperationLog | undefined>; put: (value: OperationLog) => Promise<EntityId> }
  saleReturns: { put: (value: SaleReturn) => Promise<EntityId> }
  purchaseReturns: { put: (value: PurchaseReturn) => Promise<EntityId> }
  damages: { put: (value: DamageRecord) => Promise<EntityId> }
  audits: { put: (value: AuditRecord) => Promise<EntityId> }
}
