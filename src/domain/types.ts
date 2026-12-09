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
  ownerUserId?: string
  preventNegativeStock: boolean
  onboardingCompleted?: boolean
  /** Number of days before a batch expires to show an alert; defaults to 30. */
  expiryAlertDays?: number
}

export interface Product extends BaseRecord {
  name: string
  /** Legacy/general barcode retained for imported and older product records. */
  barcode?: string
  /** Barcode for one base sale unit (piece or kilogram). */
  unitBarcode?: string
  /** Optional separate barcode for a full carton/package. */
  cartonBarcode?: string
  category?: string
  quantity: number
  unit: 'piece' | 'gram'
  unitsPerCarton: number
  stockValue: number
  lastKnownCost: number
  /** Price per piece for piece stock, or per kilogram for gram stock. */
  retailPrice: number
  wholesalePrice: number
  retailPriceHalfKg?: number
  retailPriceQuarterKg?: number
  reorderLevel: number
  archived: boolean
  size?: string
  color?: string
  serialNumber?: string
  warranty?: string
  /** Category-specific structured properties, stored without creating per-category tables. */
  attributes?: Record<string, string>
}

/**
 * Optional sellable variant (size, colour, model, capacity, scent, etc.).
 * Existing products remain valid base products when they have no variants.
 * Quantities and monetary values use the same canonical units as the parent product.
 */
export interface ProductVariant extends BaseRecord {
  productId: EntityId
  sku?: string
  barcode?: string
  size?: string
  color?: string
  model?: string
  attributes: Record<string, unknown>
  quantity: number
  stockValue: number
  unitCost: number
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

export type SaleQuantityUnit = 'piece' | 'carton' | 'gram' | 'kilogram' | 'half_kilogram' | 'quarter_kilogram'

export interface SaleLineInput {
  productId: EntityId
  variantId?: EntityId
  quantity: number
  unit?: SaleQuantityUnit
  unitPrice: number
}

export interface SaleLine {
  /** Stable client UUID used to identify this exact invoice line across devices. */
  lineId?: EntityId
  productId: EntityId
  variantId?: EntityId
  variantLabelSnapshot?: string
  categorySnapshot?: string
  /** Canonical stock quantity: pieces for piece products, grams for weight products. */
  quantity: number
  enteredQuantity: number
  enteredUnit: SaleQuantityUnit
  conversionFactorSnapshot?: number
  unitPrice: number
  lineTotal: number
  cost: number
  costKnown: boolean
  /** Quantities taken from dated purchase lots; absent for legacy/untracked stock. */
  lotAllocations?: Array<{ purchaseId: EntityId; purchaseLineId: EntityId; quantity: number }>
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

export interface PurchaseLineInput {
  productId: EntityId
  variantId?: EntityId
  quantity: number
  unit?: SaleQuantityUnit
  unitCost: number
  lineTotal?: number
  /** Expiration date for this specific received purchase lot (YYYY-MM-DD). */
  expiryDate?: string
}

export interface PurchaseLine {
  /** Stable client UUID used to identify this exact invoice line across devices. */
  lineId?: EntityId
  productId: EntityId
  variantId?: EntityId
  variantLabelSnapshot?: string
  /** Canonical stock quantity: pieces for piece products, grams for weight products. */
  quantity: number
  enteredQuantity: number
  enteredUnit: SaleQuantityUnit
  conversionFactorSnapshot?: number
  unitCost: number
  lineTotal: number
  /** Expiration date recorded for this received lot, when applicable. */
  expiryDate?: string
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

export interface Payment extends BaseRecord {
  dateKey: string
  partyType: 'customer' | 'supplier'
  partyId: EntityId
  amount: number
  channel?: string
  note?: string
  idempotencyKey: string
}

export interface PaymentAllocation extends BaseRecord {
  paymentId: EntityId
  debtId: EntityId
  allocationOrder: number
  amount: number
}

export interface CashAccount extends BaseRecord {
  balance: number
  openingBalance: number
  openedDateKey: string
}

export interface CashMovement extends BaseRecord {
  dateKey: string
  type: 'sale' | 'purchase' | 'customer_payment' | 'supplier_payment' | 'expense' | 'withdrawal' | 'opening' | 'sale_return' | 'purchase_return' | 'damage' | 'stock_count' | 'sale_cancel' | 'purchase_cancel'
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
  operation: 'sale' | 'purchase' | 'customer_payment' | 'supplier_payment' | 'expense' | 'withdrawal' | 'opening' | 'sale_return' | 'purchase_return' | 'damage' | 'stock_count' | 'sale_cancel' | 'purchase_cancel'
  idempotencyKey: string
  referenceId: EntityId
}

export interface SaleReturn extends BaseRecord {
  dateKey: string
  saleId: EntityId
  lines: Array<{ saleLineId?: EntityId; productId: EntityId; variantId?: EntityId; variantLabelSnapshot?: string; categorySnapshot?: string; quantity: number; amount: number; cost: number; lotAllocations?: Array<{ purchaseId: EntityId; purchaseLineId: EntityId; quantity: number }> }>
  totalAmount: number
  refundMode: 'cash' | 'credit'
  idempotencyKey: string
}

export interface PurchaseReturn extends BaseRecord {
  dateKey: string
  purchaseId: EntityId
  lines: Array<{ purchaseLineId?: EntityId; productId: EntityId; variantId?: EntityId; variantLabelSnapshot?: string; quantity: number; amount: number }>
  totalAmount: number
  idempotencyKey: string
}

export interface LotAllocation {
  purchaseId: EntityId
  purchaseLineId: EntityId
  quantity: number
}

export interface DamageRecord extends BaseRecord {
  dateKey: string
  productId: EntityId
  variantId?: EntityId
  quantity: number
  cost: number
  /** Exact purchase lots consumed by this damage event; absent on legacy records. */
  lotAllocations?: LotAllocation[]
  note?: string
  idempotencyKey: string
}

export interface AuditRecord extends BaseRecord {
  dateKey: string
  action: 'sale_cancel' | 'purchase_cancel' | 'sale_return' | 'purchase_return' | 'damage' | 'stock_count'
  referenceId: EntityId
  reason?: string
  details: string
  idempotencyKey: string
}

export interface DayClose extends BaseRecord {
  dateKey: string
  expectedCash: number
  actualCash: number
  difference: number
  note?: string
  idempotencyKey: string
}

export interface SuspendedCart extends BaseRecord {
  name: string
  lines: Array<{ productId: EntityId; variantId?: EntityId; quantity: number; unit: SaleQuantityUnit; unitPrice: number }>
  discount: number
  customerId?: EntityId
  suspendedAt: string
}

export interface StockMovement extends BaseRecord {
  dateKey: string
  productId: EntityId
  variantId?: EntityId
  type: 'opening' | 'purchase' | 'sale' | 'sale_return' | 'purchase_return' | 'damage' | 'count' | 'sale_cancel' | 'purchase_cancel'
  quantityChange: number
  /** Signed change in stock value: positive adds value, negative removes it. */
  costImpact: number
  referenceId: EntityId
  note?: string
}

export interface StockCount extends BaseRecord {
  dateKey: string
  productId: EntityId
  variantId?: EntityId
  systemQuantity: number
  actualQuantity: number
  difference: number
  /** Signed stock valuation change caused by this count. */
  costImpact?: number
  /** Purchase lots consumed by a negative count adjustment; positive counts create no purchase lot. */
  lotAllocations?: LotAllocation[]
  note?: string
  idempotencyKey: string
}
