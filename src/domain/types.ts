export type EntityId = string
export type Role = 'owner' | 'manager' | 'cashier'

export interface BaseRecord {
  id: EntityId
  storeId: EntityId
  createdAt: string
  updatedAt: string
}

export interface Store extends BaseRecord {
  name: string
  activity: 'grocery' | 'electronics' | 'clothing' | 'perfume' | 'household' | 'wholesale' | 'mixed'
  role: Role
  preventNegativeStock: boolean
}

export interface Product extends BaseRecord {
  name: string
  barcode?: string
  category?: string
  quantity: number
  unit: 'piece' | 'gram' | 'kilogram' | 'carton'
  conversionFactor: number
  stockValue: number
  lastKnownCost: number
  retailPrice: number
  wholesalePrice: number
  reorderLevel: number
  archived: boolean
}

export interface Customer extends BaseRecord {
  name: string
  phone?: string
  creditLimit: number
  balance: number
}

export interface Supplier extends BaseRecord {
  name: string
  phone?: string
  balance: number
}

export interface SaleLine {
  productId: EntityId
  quantity: number
  unitPrice: number
  lineTotal: number
  cost: number
  costKnown: boolean
}

export interface Sale extends BaseRecord {
  dateKey: string
  customerId?: EntityId
  lines: SaleLine[]
  subtotal: number
  discount: number
  total: number
  cashPaid: number
  creditPaid: number
  status: 'confirmed' | 'cancelled'
  idempotencyKey: string
}

export interface PurchaseLine {
  productId: EntityId
  quantity: number
  unitCost: number
  lineTotal: number
}

export interface Purchase extends BaseRecord {
  dateKey: string
  supplierId?: EntityId
  lines: PurchaseLine[]
  total: number
  cashPaid: number
  creditPaid: number
  status: 'confirmed' | 'cancelled'
  idempotencyKey: string
}

export interface Debt extends BaseRecord {
  partyType: 'customer' | 'supplier'
  partyId: EntityId
  referenceId: EntityId
  originalAmount: number
  remainingAmount: number
  dateKey: string
  settled: boolean
}

export interface CashAccount extends BaseRecord {
  balance: number
  openingBalance: number
  openedDateKey: string
}

export interface CashMovement extends BaseRecord {
  dateKey: string
  type: 'sale' | 'purchase' | 'customer_payment' | 'supplier_payment' | 'expense' | 'opening'
  amount: number
  direction: 'in' | 'out'
  referenceId: EntityId
  description: string
}

export interface Expense extends BaseRecord {
  dateKey: string
  amount: number
  category: string
  note?: string
}

export interface OperationLog extends BaseRecord {
  dateKey: string
  operation: 'sale' | 'purchase' | 'customer_payment' | 'supplier_payment' | 'expense'
  idempotencyKey: string
  referenceId: EntityId
}
