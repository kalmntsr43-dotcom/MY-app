import { db, type SyncEntityType } from './db'
import type {
  CashAccount, CashMovement, Customer, DamageRecord, DayClose, Debt, Expense, LotAllocation,
  Payment, PaymentAllocation, Product, ProductVariant, Purchase, PurchaseReturn, Sale, SaleReturn,
  StockCount, StockMovement, Store, Supplier, SuspendedCart,
} from '../domain/types'
import type { SnapshotRow, StoreSnapshot } from './storeSnapshot'

type Row = Record<string, unknown>

export interface HydrationSummary {
  storeId: string
  counts: Record<string, number>
}

function record(value: unknown, label: string): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`بيانات ${label} في النسخة السحابية غير صالحة.`)
  }
  return value as Row
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`بيانات ${label} مفقودة.`)
  return value
}

function number(value: unknown, label: string): number {
  const result = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(result)) throw new Error(`قيمة ${label} غير صالحة.`)
  return result
}

function camelKey(key: string): string {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

function camelize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelize)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [camelKey(key), camelize(item)]))
}

function base(row: Row, storeId: string): Row {
  const createdAt = text(row.createdAt, 'تاريخ إنشاء السجل')
  return {
    ...row,
    id: text(row.id, 'معرّف السجل'),
    storeId,
    createdAt,
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : createdAt,
  }
}

function mapSaleLine(raw: Row): Sale['lines'][number] {
  return {
    lineId: text(raw.id, 'معرّف سطر البيع'),
    productId: text(raw.productId, 'منتج سطر البيع'),
    variantId: typeof raw.variantId === 'string' ? raw.variantId : undefined,
    variantLabelSnapshot: typeof raw.variantLabelSnapshot === 'string' ? raw.variantLabelSnapshot : undefined,
    categorySnapshot: typeof raw.categorySnapshot === 'string' ? raw.categorySnapshot : undefined,
    quantity: number(raw.quantity, 'كمية سطر البيع'),
    enteredQuantity: number(raw.enteredQuantity, 'الكمية المدخلة للبيع'),
    enteredUnit: text(raw.enteredUnit, 'وحدة البيع') as Sale['lines'][number]['enteredUnit'],
    conversionFactorSnapshot: raw.conversionFactorSnapshot == null ? undefined : number(raw.conversionFactorSnapshot, 'معامل التحويل'),
    unitPrice: number(raw.unitPrice, 'سعر البيع'),
    lineTotal: number(raw.lineTotal, 'إجمالي سطر البيع'),
    cost: number(raw.cost, 'تكلفة السطر'),
    costKnown: raw.costKnown === true,
    lotAllocations: Array.isArray(raw.lotAllocations) ? raw.lotAllocations.map((item) => {
      const allocation = record(item, 'توزيع دفعة البيع')
      return {
        purchaseId: text(allocation.purchaseId, 'فاتورة دفعة البيع'),
        purchaseLineId: text(allocation.purchaseLineId, 'سطر دفعة البيع'),
        quantity: number(allocation.quantity, 'كمية دفعة البيع'),
      }
    }) : undefined,
  }
}

function mapAdjustmentLotAllocations(value: unknown, label: string): LotAllocation[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw new Error(`بيانات ${label} في النسخة السحابية غير صالحة.`)
  return value.map((item) => {
    const allocation = record(item, label)
    return {
      purchaseId: text(allocation.purchaseId, 'فاتورة دفعة حركة المخزون'),
      purchaseLineId: text(allocation.purchaseLineId, 'سطر دفعة حركة المخزون'),
      quantity: number(allocation.quantity, 'كمية دفعة حركة المخزون'),
    }
  })
}

function mapPurchaseLine(raw: Row): Purchase['lines'][number] {
  return {
    lineId: text(raw.id, 'معرّف سطر الشراء'),
    productId: text(raw.productId, 'منتج سطر الشراء'),
    variantId: typeof raw.variantId === 'string' ? raw.variantId : undefined,
    variantLabelSnapshot: typeof raw.variantLabelSnapshot === 'string' ? raw.variantLabelSnapshot : undefined,
    quantity: number(raw.quantity, 'كمية سطر الشراء'),
    enteredQuantity: number(raw.enteredQuantity, 'الكمية المدخلة للشراء'),
    enteredUnit: text(raw.enteredUnit, 'وحدة الشراء') as Purchase['lines'][number]['enteredUnit'],
    conversionFactorSnapshot: raw.conversionFactorSnapshot == null ? undefined : number(raw.conversionFactorSnapshot, 'معامل التحويل'),
    unitCost: number(raw.unitCost, 'تكلفة الشراء'),
    lineTotal: number(raw.lineTotal, 'إجمالي سطر الشراء'),
    expiryDate: typeof raw.expiryDate === 'string' ? raw.expiryDate : undefined,
  }
}

function mapReturnLines(rows: Row[], type: 'sale' | 'purchase') {
  return rows.map((row) => type === 'sale'
    ? ({
        saleLineId: text(row.saleLineId, 'سطر فاتورة البيع'),
        productId: text(row.productId, 'منتج المرتجع'),
        variantId: typeof row.variantId === 'string' ? row.variantId : undefined,
        variantLabelSnapshot: typeof row.variantLabelSnapshot === 'string' ? row.variantLabelSnapshot : undefined,
        categorySnapshot: typeof row.categorySnapshot === 'string' ? row.categorySnapshot : undefined,
        quantity: number(row.quantity, 'كمية المرتجع'),
        amount: number(row.amount, 'قيمة المرتجع'),
        cost: number(row.cost, 'تكلفة المرتجع'),
        lotAllocations: Array.isArray(row.lotAllocations) ? row.lotAllocations.map((item) => {
          const allocation = record(item, 'توزيع دفعة المرتجع')
          return {
            purchaseId: text(allocation.purchaseId, 'فاتورة دفعة المرتجع'),
            purchaseLineId: text(allocation.purchaseLineId, 'سطر دفعة المرتجع'),
            quantity: number(allocation.quantity, 'كمية دفعة المرتجع'),
          }
        }) : undefined,
      })
    : ({
        purchaseLineId: text(row.purchaseLineId, 'سطر فاتورة الشراء'),
        productId: text(row.productId, 'منتج المرتجع'),
        variantId: typeof row.variantId === 'string' ? row.variantId : undefined,
        variantLabelSnapshot: typeof row.variantLabelSnapshot === 'string' ? row.variantLabelSnapshot : undefined,
        quantity: number(row.quantity, 'كمية المرتجع'),
        amount: number(row.amount, 'قيمة المرتجع'),
      }))
}

function assertStoreRow(row: SnapshotRow, storeId: string): Row {
  const data = record(camelize(row.row_data), row.entity_type)
  if (row.entity_id !== data.id) throw new Error('معرّف صف النسخة السحابية لا يطابق محتواه.')
  if (row.entity_type === 'store') {
    if (data.id !== storeId) throw new Error('النسخة السحابية تخص محلاً آخر.')
  } else if (data.storeId !== storeId) {
    throw new Error('تحتوي النسخة السحابية على سجل من محل آخر؛ أوقفنا الاستعادة.')
  }
  return data
}

export async function hydrateEmptyStoreFromSnapshot(
  snapshot: StoreSnapshot,
  options: { allowExistingEmptyStore?: boolean } = {},
): Promise<HydrationSummary> {
  if (!snapshot.storeId || snapshot.rows.length !== snapshot.totalRows ||
      !Number.isSafeInteger(snapshot.baseRevision) || snapshot.baseRevision < 0) {
    throw new Error('النسخة السحابية غير مكتملة ولا يمكن استعادتها.')
  }

  const supportedEntityTypes = new Set([
    'store','product','productVariant','customer','supplier','cashAccount','cashMovement','expense',
    'sale','saleLine','purchase','purchaseLine','debt','payment','paymentAllocation',
    'stockMovement','stockCount','damage','saleReturn','saleReturnLine',
    'purchaseReturn','purchaseReturnLine','dayClose','suspendedCart','syncEntityMapping',
  ])
  const grouped = new Map<string, Row[]>()
  let storeRow: Row | undefined
  for (const snapshotRow of snapshot.rows) {
    if (!supportedEntityTypes.has(snapshotRow.entity_type)) {
      throw new Error(`نوع سجل غير مدعوم في الاستعادة: ${snapshotRow.entity_type}.`)
    }
    const row = assertStoreRow(snapshotRow, snapshot.storeId)
    if (snapshotRow.entity_type === 'store') {
      if (storeRow) throw new Error('النسخة السحابية تحتوي على تعريف محل مكرر.')
      storeRow = row
      continue
    }
    const group = grouped.get(snapshotRow.entity_type) ?? []
    group.push(row)
    grouped.set(snapshotRow.entity_type, group)
  }
  if (!storeRow) throw new Error('النسخة السحابية لا تحتوي على تعريف المحل.')

  const get = (type: string) => grouped.get(type) ?? []
  const products = get('product').map((row) => base(row, snapshot.storeId) as unknown as Product)
  const productVariants = get('productVariant').map((row) => base(row, snapshot.storeId) as unknown as ProductVariant)
  const customers = get('customer').map((row) => base(row, snapshot.storeId) as unknown as Customer)
  const suppliers = get('supplier').map((row) => base(row, snapshot.storeId) as unknown as Supplier)
  const productIds = new Set(products.map((item) => item.id))
  const customerIds = new Set(customers.map((item) => item.id))
  const supplierIds = new Set(suppliers.map((item) => item.id))

  const saleLineRows = get('saleLine')
  const purchaseLineRows = get('purchaseLine')
  const sales = get('sale').map((row) => ({
    ...base(row, snapshot.storeId),
    lines: saleLineRows.filter((line) => line.saleId === row.id).map(mapSaleLine),
  }) as unknown as Sale)
  const purchases = get('purchase').map((row) => ({
    ...base(row, snapshot.storeId),
    lines: purchaseLineRows.filter((line) => line.purchaseId === row.id).map(mapPurchaseLine),
  }) as unknown as Purchase)

  const debts = get('debt').map((row) => ({
    ...base(row, snapshot.storeId),
    partyId: row.partyType === 'customer' ? row.customerId : row.supplierId,
  }) as unknown as Debt)
  const payments = get('payment').map((row) => ({
    ...base(row, snapshot.storeId),
    partyId: row.partyType === 'customer' ? row.customerId : row.supplierId,
  }) as unknown as Payment)
  const paymentAllocations = get('paymentAllocation').map((row) => base(row, snapshot.storeId) as unknown as PaymentAllocation)
  const cashAccounts = get('cashAccount').map((row) => base(row, snapshot.storeId) as unknown as CashAccount)
  const cashMovements = get('cashMovement').map((row) => ({
    ...base(row, snapshot.storeId), type: row.movementType,
  }) as unknown as CashMovement)
  const expenses = get('expense').map((row) => base(row, snapshot.storeId) as unknown as Expense)
  const stockMovements = get('stockMovement').map((row) => ({
    ...base(row, snapshot.storeId), type: row.movementType,
  }) as unknown as StockMovement)
  const stockCounts = get('stockCount').map((row) => ({ ...base(row, snapshot.storeId), lotAllocations: mapAdjustmentLotAllocations(row.lotAllocations, 'دفعات نقص الجرد') }) as unknown as StockCount)
  const damages = get('damage').map((row) => ({ ...base(row, snapshot.storeId), lotAllocations: mapAdjustmentLotAllocations(row.lotAllocations, 'دفعات التلف') }) as unknown as DamageRecord)
  const saleReturns = get('saleReturn').map((row) => ({
    ...base(row, snapshot.storeId),
    lines: mapReturnLines(get('saleReturnLine').filter((line) => line.saleReturnId === row.id), 'sale'),
  }) as unknown as SaleReturn)
  const purchaseReturns = get('purchaseReturn').map((row) => ({
    ...base(row, snapshot.storeId),
    lines: mapReturnLines(get('purchaseReturnLine').filter((line) => line.purchaseReturnId === row.id), 'purchase'),
  }) as unknown as PurchaseReturn)
  const dayCloses = get('dayClose').map((row) => base(row, snapshot.storeId) as unknown as DayClose)
  const remoteToLocalByType = new Map<string, Map<string, string>>()
  for (const mapping of get('syncEntityMapping')) {
    const type = String(mapping.entityType)
    if (!remoteToLocalByType.has(type)) remoteToLocalByType.set(type, new Map())
    remoteToLocalByType.get(type)!.set(String(mapping.remoteEntityId), String(mapping.localEntityId))
  }
  const localRef = (type: string, remoteId: unknown) =>
    typeof remoteId === 'string' ? remoteToLocalByType.get(type)?.get(remoteId) ?? remoteId : remoteId
  const suspendedCarts = get('suspendedCart').map((row) => {
    const cart = base(row, snapshot.storeId)
    const lines = Array.isArray(cart.lines) ? cart.lines.map((rawLine) => {
      const line = record(rawLine, 'سطر السلة المعلقة')
      return {
        ...line,
        productId: localRef('product', line.productId),
        ...(line.variantId ? { variantId: localRef('productVariant', line.variantId) } : {}),
      }
    }) : []
    return {
      ...cart,
      customerId: localRef('customer', cart.customerId),
      lines,
    } as unknown as SuspendedCart
  })

  const store: Store = {
    id: snapshot.storeId,
    storeId: snapshot.storeId,
    name: text(storeRow.name, 'اسم المحل'),
    activity: text(storeRow.activity, 'نوع النشاط') as Store['activity'],
    role: text(storeRow.role, 'صلاحية العضوية') as Store['role'],
    ownerUserId: typeof storeRow.ownerUserId === 'string' ? storeRow.ownerUserId : undefined,
    preventNegativeStock: storeRow.preventNegativeStock === true,
    onboardingCompleted: storeRow.onboardingCompleted === true,
    createdAt: text(storeRow.createdAt, 'تاريخ إنشاء المحل'),
    updatedAt: text(storeRow.updatedAt, 'تاريخ تحديث المحل'),
  }

  const saleIds = new Set(sales.map((item) => item.id))
  const purchaseIds = new Set(purchases.map((item) => item.id))
  const debtIds = new Set(debts.map((item) => item.id))
  const paymentIds = new Set(payments.map((item) => item.id))
  const saleLineIds = new Set(saleLineRows.map((item) => String(item.id)))
  const purchaseLineIds = new Set(purchaseLineRows.map((item) => String(item.id)))
  const requireReference = (condition: boolean, label: string) => {
    if (!condition) throw new Error(`تحتوي النسخة السحابية على مرجع مفقود: ${label}.`)
  }

  for (const variant of productVariants) {
    variant.productId = text(variant.productId, 'المنتج الأساسي للمتغير')
    requireReference(productIds.has(variant.productId), 'المنتج الأساسي لمتغير المنتج')
    if (!variant.attributes || typeof variant.attributes !== 'object' || Array.isArray(variant.attributes)) {
      throw new Error('خصائص متغير المنتج غير صالحة في النسخة السحابية.')
    }
  }
  for (const item of products) requireReference(item.storeId === snapshot.storeId, 'المحل والمنتج')
  const variantById = new Map(productVariants.map((item) => [item.id, item]))
  const validateVariantReference = (productId: string, variantId?: string) => {
    if (!variantId) return
    const variant = variantById.get(variantId)
    requireReference(Boolean(variant) && variant?.productId === productId, 'متغير المنتج المرتبط بالسجل')
  }
  for (const item of sales) {
    if (item.customerId) requireReference(customerIds.has(item.customerId), 'عميل فاتورة البيع')
    for (const line of item.lines) {
      requireReference(productIds.has(line.productId), 'منتج فاتورة البيع')
      validateVariantReference(line.productId, line.variantId)
      for (const allocation of line.lotAllocations ?? []) {
        requireReference(purchaseIds.has(allocation.purchaseId) && purchaseLineIds.has(allocation.purchaseLineId), 'دفعة شراء سطر البيع')
      }
    }
  }
  for (const item of purchases) {
    if (item.supplierId) requireReference(supplierIds.has(item.supplierId), 'مورد فاتورة الشراء')
    for (const line of item.lines) {
      requireReference(productIds.has(line.productId), 'منتج فاتورة الشراء')
      validateVariantReference(line.productId, line.variantId)
    }
  }
  for (const item of debts) requireReference(
    item.partyType === 'customer' ? customerIds.has(item.partyId) : supplierIds.has(item.partyId),
    'طرف الدين',
  )
  for (const item of payments) requireReference(
    item.partyType === 'customer' ? customerIds.has(item.partyId) : supplierIds.has(item.partyId),
    'طرف الدفعة',
  )
  for (const item of paymentAllocations) requireReference(paymentIds.has(item.paymentId) && debtIds.has(item.debtId), 'توزيع الدفعة')
  for (const item of stockMovements) requireReference(productIds.has(item.productId), 'منتج حركة المخزون')
  for (const item of stockCounts) {
    requireReference(productIds.has(item.productId), 'منتج الجرد')
    validateVariantReference(item.productId, item.variantId)
    let allocated = 0
    for (const allocation of item.lotAllocations ?? []) {
      const purchase = purchases.find((candidate) => candidate.id === allocation.purchaseId)
      const purchaseLine = purchase?.lines.find((line) => line.lineId === allocation.purchaseLineId)
      requireReference(Boolean(purchase && purchaseLine && purchase.storeId === item.storeId &&
        purchaseLine.productId === item.productId && purchaseLine.variantId === item.variantId),
      'دفعة نقص الجرد')
      requireReference(Number.isSafeInteger(allocation.quantity) && allocation.quantity > 0, 'كمية دفعة نقص الجرد')
      allocated += allocation.quantity
    }
    requireReference(Number.isSafeInteger(allocated) && allocated <= Math.max(0, -item.difference), 'إجمالي دفعات نقص الجرد')
    if (item.difference >= 0) requireReference(allocated === 0, 'زيادة الجرد لا تستهلك دفعات شراء')
  }
  for (const item of damages) {
    requireReference(productIds.has(item.productId), 'منتج التلف')
    validateVariantReference(item.productId, item.variantId)
    let allocated = 0
    for (const allocation of item.lotAllocations ?? []) {
      const purchase = purchases.find((candidate) => candidate.id === allocation.purchaseId)
      const purchaseLine = purchase?.lines.find((line) => line.lineId === allocation.purchaseLineId)
      requireReference(Boolean(purchase && purchaseLine && purchase.storeId === item.storeId &&
        purchaseLine.productId === item.productId && purchaseLine.variantId === item.variantId),
      'دفعة التلف')
      requireReference(Number.isSafeInteger(allocation.quantity) && allocation.quantity > 0, 'كمية دفعة التلف')
      allocated += allocation.quantity
    }
    requireReference(Number.isSafeInteger(allocated) && allocated <= item.quantity, 'إجمالي دفعات التلف')
  }
  for (const item of saleReturns) {
    requireReference(saleIds.has(item.saleId), 'فاتورة المرتجع')
    for (const line of item.lines) {
      requireReference(productIds.has(line.productId) && saleLineIds.has(String(line.saleLineId)), 'سطر مرتجع البيع')
      validateVariantReference(line.productId, line.variantId)
      for (const allocation of line.lotAllocations ?? []) {
        requireReference(purchaseIds.has(allocation.purchaseId) && purchaseLineIds.has(allocation.purchaseLineId), 'دفعة شراء مرتجع البيع')
      }
    }
  }
  for (const item of purchaseReturns) {
    requireReference(purchaseIds.has(item.purchaseId), 'فاتورة مرتجع الشراء')
    for (const line of item.lines) {
      requireReference(productIds.has(line.productId) && purchaseLineIds.has(String(line.purchaseLineId)), 'سطر مرتجع الشراء')
      validateVariantReference(line.productId, line.variantId)
    }
  }
  for (const cart of suspendedCarts) {
    if (cart.customerId) requireReference(customerIds.has(cart.customerId), 'عميل السلة المعلقة')
    for (const line of cart.lines) requireReference(productIds.has(line.productId), 'منتج السلة المعلقة')
  }

  const mappingRows: Array<{
    id: string
    storeId: string
    entityType: SyncEntityType
    localId: string
    remoteId: string
    createdAt: string
    updatedAt: string
  }> = []
  const seenMappings = new Set<string>()
  const addIdentityMapping = (entityType: SyncEntityType, row: Row) => {
    const remoteId = text(row.id, 'معرّف السجل المراد ربطه')
    const key = `${entityType}:${remoteId}`
    if (seenMappings.has(key)) return
    const createdAt = typeof row.createdAt === 'string' ? row.createdAt : store.createdAt
    mappingRows.push({
      id: crypto.randomUUID(),
      storeId: snapshot.storeId,
      entityType,
      localId: remoteId,
      remoteId,
      createdAt,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : createdAt,
    })
    seenMappings.add(key)
  }

  // New-device rows use their server UUID as their local UUID. Create identity
  // mappings for every syncable entity, including older server rows that predate
  // the mapping table, so future edits can resolve remote IDs safely.
  products.forEach((row) => addIdentityMapping('product', row as unknown as Row))
  productVariants.forEach((row) => addIdentityMapping('productVariant', row as unknown as Row))
  customers.forEach((row) => addIdentityMapping('customer', row as unknown as Row))
  suppliers.forEach((row) => addIdentityMapping('supplier', row as unknown as Row))
  sales.forEach((row) => addIdentityMapping('sale', row as unknown as Row))
  purchases.forEach((row) => addIdentityMapping('purchase', row as unknown as Row))
  debts.forEach((row) => addIdentityMapping('debt', row as unknown as Row))
  payments.forEach((row) => addIdentityMapping('payment', row as unknown as Row))
  paymentAllocations.forEach((row) => addIdentityMapping('paymentAllocation', row as unknown as Row))
  cashAccounts.forEach((row) => addIdentityMapping('cashAccount', row as unknown as Row))
  cashMovements.forEach((row) => addIdentityMapping('cashMovement', row as unknown as Row))
  expenses.forEach((row) => addIdentityMapping('expense', row as unknown as Row))
  saleReturns.forEach((row) => addIdentityMapping('saleReturn', row as unknown as Row))
  purchaseReturns.forEach((row) => addIdentityMapping('purchaseReturn', row as unknown as Row))
  saleLineRows.forEach((row) => addIdentityMapping('saleLine', row))
  purchaseLineRows.forEach((row) => addIdentityMapping('purchaseLine', row))
  get('saleReturnLine').forEach((row) => addIdentityMapping('saleReturnLine', row))
  get('purchaseReturnLine').forEach((row) => addIdentityMapping('purchaseReturnLine', row))
  damages.forEach((row) => addIdentityMapping('damage', row as unknown as Row))
  stockCounts.forEach((row) => addIdentityMapping('stockCount', row as unknown as Row))
  stockMovements.forEach((row) => addIdentityMapping('stockMovement', row as unknown as Row))

  for (const row of get('syncEntityMapping')) {
    const entityType = text(row.entityType, 'نوع ربط المعرّف') as SyncEntityType
    const remoteId = text(row.remoteEntityId, 'المعرّف السحابي')
    const key = `${entityType}:${remoteId}`
    if (seenMappings.has(key)) continue
    const createdAt = text(row.createdAt, 'تاريخ إنشاء ربط المعرّف')
    mappingRows.push({
      id: crypto.randomUUID(),
      storeId: snapshot.storeId,
      entityType,
      localId: remoteId,
      remoteId,
      createdAt,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : createdAt,
    })
    seenMappings.add(key)
  }

  const tables = [
    db.stores, db.products, db.productVariants, db.customers, db.suppliers, db.sales, db.purchases,
    db.debts, db.payments, db.paymentAllocations, db.cashAccounts, db.cashMovements,
    db.expenses, db.saleReturns, db.purchaseReturns, db.damages, db.stockMovements,
    db.stockCounts, db.dayCloses, db.suspendedCarts, db.syncEntityMappings, db.syncOutbox, db.syncCursors, db.operations, db.audits,
  ]

  await db.transaction('rw', tables, async () => {
    const existingStore = await db.stores.get(snapshot.storeId)
    if (existingStore && !options.allowExistingEmptyStore) {
      throw new Error('هذا المحل موجود على الجهاز؛ لن نستبدل بياناته أثناء الاستعادة.')
    }
    const pending = await db.syncOutbox.where('storeId').equals(snapshot.storeId).count()
    if (pending > 0) throw new Error('توجد عمليات محلية تنتظر المزامنة؛ لن نمسحها أو نستبدلها.')

    const existingRows = await Promise.all([
      db.products.where('storeId').equals(snapshot.storeId).count(),
      db.productVariants.where('storeId').equals(snapshot.storeId).count(),
      db.customers.where('storeId').equals(snapshot.storeId).count(),
      db.suppliers.where('storeId').equals(snapshot.storeId).count(),
      db.sales.where('storeId').equals(snapshot.storeId).count(),
      db.purchases.where('storeId').equals(snapshot.storeId).count(),
      db.debts.where('storeId').equals(snapshot.storeId).count(),
      db.payments.where('storeId').equals(snapshot.storeId).count(),
      db.paymentAllocations.where('storeId').equals(snapshot.storeId).count(),
      db.expenses.where('storeId').equals(snapshot.storeId).count(),
      db.cashAccounts.where('storeId').equals(snapshot.storeId).count(),
      db.cashMovements.where('storeId').equals(snapshot.storeId).count(),
      db.saleReturns.where('storeId').equals(snapshot.storeId).count(),
      db.purchaseReturns.where('storeId').equals(snapshot.storeId).count(),
      db.damages.where('storeId').equals(snapshot.storeId).count(),
      db.stockMovements.where('storeId').equals(snapshot.storeId).count(),
      db.stockCounts.where('storeId').equals(snapshot.storeId).count(),
      db.dayCloses.where('storeId').equals(snapshot.storeId).count(),
      db.suspendedCarts.where('storeId').equals(snapshot.storeId).count(),
      db.syncEntityMappings.where('storeId').equals(snapshot.storeId).count(),
      db.operations.where('storeId').equals(snapshot.storeId).count(),
      db.audits.where('storeId').equals(snapshot.storeId).count(),
    ])
    if (existingRows.some((count) => count > 0)) {
      throw new Error('توجد بيانات محلية لهذا المحل؛ لن نستبدلها بالنسخة السحابية.')
    }

    if (existingStore) await db.stores.put({ ...store, role: existingStore.role })
    else await db.stores.add(store)
    if (products.length) await db.products.bulkAdd(products)
    if (productVariants.length) await db.productVariants.bulkAdd(productVariants)
    if (customers.length) await db.customers.bulkAdd(customers)
    if (suppliers.length) await db.suppliers.bulkAdd(suppliers)
    if (sales.length) await db.sales.bulkAdd(sales)
    if (purchases.length) await db.purchases.bulkAdd(purchases)
    if (debts.length) await db.debts.bulkAdd(debts)
    if (payments.length) await db.payments.bulkAdd(payments)
    if (paymentAllocations.length) await db.paymentAllocations.bulkAdd(paymentAllocations)
    if (cashAccounts.length) await db.cashAccounts.bulkAdd(cashAccounts)
    if (cashMovements.length) await db.cashMovements.bulkAdd(cashMovements)
    if (expenses.length) await db.expenses.bulkAdd(expenses)
    if (saleReturns.length) await db.saleReturns.bulkAdd(saleReturns)
    if (purchaseReturns.length) await db.purchaseReturns.bulkAdd(purchaseReturns)
    if (damages.length) await db.damages.bulkAdd(damages)
    if (stockMovements.length) await db.stockMovements.bulkAdd(stockMovements)
    if (stockCounts.length) await db.stockCounts.bulkAdd(stockCounts)
    if (dayCloses.length) await db.dayCloses.bulkAdd(dayCloses)
    if (suspendedCarts.length) await db.suspendedCarts.bulkAdd(suspendedCarts)
    if (mappingRows.length) await db.syncEntityMappings.bulkAdd(mappingRows)
    await db.syncCursors.put({
      storeId: snapshot.storeId,
      revision: snapshot.baseRevision,
      updatedAt: new Date().toISOString(),
    })
  })

  return {
    storeId: snapshot.storeId,
    counts: {
      products: products.length,
      productVariants: productVariants.length,
      customers: customers.length,
      suppliers: suppliers.length,
      sales: sales.length,
      purchases: purchases.length,
      debts: debts.length,
      payments: payments.length,
      expenses: expenses.length,
      stockMovements: stockMovements.length,
      syncMappings: mappingRows.length,
    },
  }
}
