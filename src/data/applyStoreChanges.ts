import { localLedgerEcho } from './ledgerEcho'
import { normalizeProductOptionals } from '../domain/productOptionals'
import { db, type SyncEntityMapping, type SyncEntityType } from './db'
import type { StoreChange, StoreChangeTransaction, StoreChangeEntityType } from './storeChanges'

type Row = Record<string, unknown>
type TableName =
  | 'stores' | 'products' | 'productVariants' | 'customers' | 'suppliers' | 'sales' | 'purchases'
  | 'debts' | 'payments' | 'paymentAllocations' | 'cashAccounts' | 'cashMovements'
  | 'expenses' | 'saleReturns' | 'purchaseReturns' | 'damages' | 'stockMovements'
  | 'stockCounts' | 'dayCloses' | 'suspendedCarts'
  | 'employees' | 'employeePayTerms' | 'employeeWorkEntries' | 'employeeLedgerEntries'

const TABLES = [
  db.stores, db.products, db.productVariants, db.customers, db.suppliers, db.sales, db.purchases,
  db.debts, db.payments, db.paymentAllocations, db.cashAccounts, db.cashMovements,
  db.expenses, db.saleReturns, db.purchaseReturns, db.damages, db.stockMovements,
  db.stockCounts, db.dayCloses, db.suspendedCarts, db.employees, db.employeePayTerms,
  db.employeeWorkEntries, db.employeeLedgerEntries, db.syncEntityMappings,
  db.syncCursors, db.syncOutbox, db.operations,
]

const ENTITY_TO_TABLE: Partial<Record<StoreChangeEntityType, TableName>> = {
  store: 'stores',
  product: 'products',
  productVariant: 'productVariants',
  customer: 'customers',
  supplier: 'suppliers',
  cashAccount: 'cashAccounts',
  cashMovement: 'cashMovements',
  expense: 'expenses',
  sale: 'sales',
  purchase: 'purchases',
  debt: 'debts',
  payment: 'payments',
  paymentAllocation: 'paymentAllocations',
  stockMovement: 'stockMovements',
  stockCount: 'stockCounts',
  damage: 'damages',
  saleReturn: 'saleReturns',
  purchaseReturn: 'purchaseReturns',
  dayClose: 'dayCloses',
  suspendedCart: 'suspendedCarts',
  employee: 'employees',
  employeePayTerm: 'employeePayTerms',
  employeeWorkEntry: 'employeeWorkEntries',
  employeeLedgerEntry: 'employeeLedgerEntries',
}

const MAPPABLE_TYPES = new Set<StoreChangeEntityType>([
  'product','productVariant','customer','supplier','sale','purchase','debt','payment',
  'paymentAllocation','cashAccount','cashMovement','expense','saleReturn',
  'purchaseReturn','saleLine','purchaseLine','saleReturnLine','purchaseReturnLine',
  'damage','stockCount','stockMovement','employee','employeePayTerm','employeeWorkEntry','employeeLedgerEntry',
])

const TABLE_BY_TYPE: Partial<Record<StoreChangeEntityType, TableName>> = ENTITY_TO_TABLE

function row(value: unknown, label: string): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`بيانات ${label} في التغيير السحابي غير صالحة.`)
  }
  return value as Row
}

function camelKey(key: string): string {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

function camelize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelize)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [camelKey(key), camelize(item)]))
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`التغيير السحابي يفتقد ${label}.`)
  return value
}

function mapKey(type: StoreChangeEntityType, remoteId: string): string {
  return `${type}:${remoteId}`
}

function tableFor(type: StoreChangeEntityType) {
  const name = TABLE_BY_TYPE[type]
  if (!name) throw new Error(`تطبيق نوع التغيير ${type} غير مدعوم بعد؛ لم نحرك مؤشر المزامنة.`)
  return db[name]
}

function localReference(
  mappings: Map<string, string>,
  type: StoreChangeEntityType,
  remoteId: unknown,
): string | undefined {
  if (typeof remoteId !== 'string' || !remoteId) return undefined
  return mappings.get(mapKey(type, remoteId)) ?? remoteId
}

function requiredLocalReference(
  mappings: Map<string, string>,
  type: StoreChangeEntityType,
  remoteId: unknown,
  label: string,
): string {
  const remote = requiredText(remoteId, label)
  const local = mappings.get(mapKey(type, remote))
  if (!local) throw new Error(`تعذر ربط ${label} بمعرّف محلي؛ أوقفنا تطبيق المراجعة.`)
  return local
}

function makeMapping(
  storeId: string,
  type: StoreChangeEntityType,
  remoteId: string,
  localId: string,
  at: string,
): SyncEntityMapping | undefined {
  if (!MAPPABLE_TYPES.has(type)) return undefined
  return {
    id: crypto.randomUUID(),
    storeId,
    entityType: type as SyncEntityType,
    localId,
    remoteId,
    createdAt: at,
    updatedAt: at,
  }
}

function normalizeRecord(
  change: StoreChange,
  storeId: string,
  localId: string,
  mappings: Map<string, string>,
): Row {
  const raw = row(camelize(change.rowData), change.entityType)
  const checkedFields=change.entityType==='customer'||change.entityType==='supplier'||change.entityType==='cashAccount'?['balance']:change.entityType==='debt'?['originalAmount','remainingAmount']:[]
  for(const field of checkedFields)if(raw[field]!=null&&!Number.isSafeInteger(raw[field]))throw new Error('قيمة الرصيد السحابي تتجاوز الدقة الحسابية الآمنة؛ أوقفنا المزامنة')
  const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : change.rowData.created_at as string
  if (typeof createdAt !== 'string' || !createdAt) {
    throw new Error(`السجل ${change.entityType} لا يحتوي تاريخ إنشاء صالحاً.`)
  }
  const result: Row = {
    ...raw,
    id: localId,
    storeId,
    createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : createdAt,
  }

  if (change.entityType === 'product') return normalizeProductOptionals(result)
  if (change.entityType === 'store') {
    result.role = typeof raw.role === 'string' ? raw.role : 'owner'
    result.syncStatus = 'linked'
    return result
  }
  if (change.entityType === 'cashMovement' || change.entityType === 'stockMovement') {
    result.type = raw.movementType ?? raw.type
  }
  if (change.entityType === 'debt' || change.entityType === 'payment') {
    const partyType = raw.partyType
    const remoteParty = partyType === 'customer' ? raw.customerId : raw.supplierId
    const mapped = localReference(mappings, partyType === 'customer' ? 'customer' : 'supplier', remoteParty)
    if (!mapped) throw new Error('تعذر ربط طرف الدين أو الدفعة بالجهاز الحالي.')
    result.partyId = mapped
    if (change.entityType === 'debt') {
      result.referenceId = localReference(
        mappings,
        partyType === 'customer' ? 'sale' : 'purchase',
        raw.referenceId,
      )
    }
  }
  if (change.entityType === 'sale') {
    result.customerId = localReference(mappings, 'customer', raw.customerId)
  }
  if (change.entityType === 'purchase') {
    result.supplierId = localReference(mappings, 'supplier', raw.supplierId)
  }
  if (change.entityType === 'paymentAllocation') {
    result.paymentId = localReference(mappings, 'payment', raw.paymentId)
    result.debtId = localReference(mappings, 'debt', raw.debtId)
  }
  if (change.entityType === 'cashMovement') {
    result.referenceId = mapReferenceForMovement(raw, mappings)
  }
  if (change.entityType === 'stockMovement') {
    result.productId = localReference(mappings, 'product', raw.productId)
    result.variantId = raw.variantId
      ? requiredLocalReference(mappings, 'productVariant', raw.variantId, 'متغير حركة المخزون')
      : undefined
    result.referenceId = mapStockReference(raw, mappings)
  }
  if (change.entityType === 'employeePayTerm') {
    result.employeeId = requiredLocalReference(mappings, 'employee', raw.employeeId, 'موظف اتفاق الأجر')
  }
  if (change.entityType === 'employeeWorkEntry') {
    result.employeeId = requiredLocalReference(mappings, 'employee', raw.employeeId, 'موظف سجل العمل')
    result.payTermId = requiredLocalReference(mappings, 'employeePayTerm', raw.payTermId, 'اتفاق أجر سجل العمل')
    const reversedByLedgerEntryId = raw.reversedByLedgerEntryId ?? raw.reversedByEntryId
    result.reversedByEntryId = reversedByLedgerEntryId
      ? requiredLocalReference(mappings, 'employeeLedgerEntry', reversedByLedgerEntryId, 'حركة عكس سجل العمل')
      : undefined
  }
  if (change.entityType === 'employeeLedgerEntry') {
    result.employeeId = requiredLocalReference(mappings, 'employee', raw.employeeId, 'موظف حركة دفتر الأجور')
    for (const field of ['workEntryId', 'relatedEntryId', 'reversalOfId'] as const) {
      result[field] = raw[field]
        ? requiredLocalReference(
            mappings,
            field === 'workEntryId' ? 'employeeWorkEntry' : 'employeeLedgerEntry',
            raw[field],
            field === 'workEntryId' ? 'سجل العمل المرتبط' : 'الحركة المرتبطة',
          )
        : undefined
    }
  }
  if (change.entityType === 'productVariant') {
    result.productId = requiredLocalReference(mappings, 'product', raw.productId, 'المنتج الأساسي للمتغير')
  }
  if (change.entityType === 'damage' || change.entityType === 'stockCount') {
    result.productId = localReference(mappings, 'product', raw.productId)
    result.variantId = raw.variantId
      ? requiredLocalReference(
          mappings,
          'productVariant',
          raw.variantId,
          change.entityType === 'damage' ? 'متغير سجل التلف' : 'متغير سجل الجرد',
        )
      : undefined
  }
  if (change.entityType === 'saleReturn') {
    result.saleId = localReference(mappings, 'sale', raw.saleId)
  }
  if (change.entityType === 'purchaseReturn') {
    result.purchaseId = localReference(mappings, 'purchase', raw.purchaseId)
  }
  if (change.entityType === 'suspendedCart') {
    result.customerId = localReference(mappings, 'customer', raw.customerId)
  }
  if (change.entityType === 'suspendedCart' && Array.isArray(raw.lines)) {
    result.lines = raw.lines.map((line) => {
      const item = row(line, 'سطر السلة')
      return {
        ...item,
        productId: localReference(mappings, 'product', item.productId),
        variantId: item.variantId
          ? requiredLocalReference(mappings, 'productVariant', item.variantId, 'متغير سطر السلة المعلقة')
          : undefined,
      }
    })
  }
  return result
}

function mapReferenceForMovement(raw: Row, mappings: Map<string, string>): string {
  const type = raw.movementType ?? raw.type
  const ref = raw.referenceId
  const candidates: StoreChangeEntityType[] =
    type === 'sale' || type === 'sale_cancel' ? ['sale'] :
    type === 'purchase' || type === 'purchase_cancel' ? ['purchase'] :
    type === 'customer_payment' || type === 'supplier_payment' ? ['payment'] :
    type === 'expense' ? ['expense'] :
    type === 'sale_return' ? ['saleReturn'] :
    type === 'purchase_return' ? ['purchaseReturn'] :
    type === 'damage' ? ['damage'] :
    type === 'stock_count' ? ['stockCount'] :
    ['cashAccount']
  for (const candidate of candidates) {
    const mapped = localReference(mappings, candidate, ref)
    if (mapped) return mapped
  }
  return requiredText(ref, 'مرجع حركة الصندوق')
}

function mapStockReference(raw: Row, mappings: Map<string, string>): string {
  const type = raw.movementType ?? raw.type
  const ref = raw.referenceId
  const candidate: StoreChangeEntityType =
    type === 'sale' || type === 'sale_cancel' ? 'sale' :
    type === 'purchase' || type === 'purchase_cancel' ? 'purchase' :
    type === 'sale_return' ? 'saleReturn' :
    type === 'purchase_return' ? 'purchaseReturn' :
    type === 'damage' ? 'damage' :
    type === 'count' ? 'stockCount' : 'product'
  return localReference(mappings, candidate, ref) ?? requiredText(ref, 'مرجع حركة المخزون')
}

function normalizeLine(
  change: StoreChange,
  mappings: Map<string, string>,
  localId: string,
): Row {
  const raw = row(camelize(change.rowData), 'سطر الفاتورة')
  return {
    ...raw,
    id: localId,
    lineId: localId,
    productId: localReference(mappings, 'product', raw.productId),
    variantId: raw.variantId
      ? requiredLocalReference(mappings, 'productVariant', raw.variantId, 'متغير سطر الفاتورة')
      : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : change.rowData.created_at,
  }
}

async function validateVariantReferences(
  storeId: string,
  changes: StoreChange[],
  mappings: Map<string, string>,
  resolvedIds: Map<string, string>,
  conflictProtectedIds: Set<string>,
): Promise<void> {
  const [existingProducts, existingVariants] = await Promise.all([
    db.products.where('storeId').equals(storeId).toArray(),
    db.productVariants.where('storeId').equals(storeId).toArray(),
  ])
  const availableProductIds = new Set(existingProducts.map((item) => item.id))
  const existingVariantByLocalId = new Map(
    existingVariants.map((item) => [item.id, item] as const),
  )
  const availableVariantLocalIds = new Set(existingVariants.map((item) => item.id))
  const variantParentByRemoteId = new Map<string, string>()
  const incomingProductIds = new Set<string>()

  for (const change of changes) {
    if (change.operation !== 'upsert') continue
    const localId = resolvedIds.get(mapKey(change.entityType, change.entityId))
    if (!localId || conflictProtectedIds.has(localId)) continue
    if (change.entityType === 'product') incomingProductIds.add(localId)
  }
  for (const id of incomingProductIds) availableProductIds.add(id)

  for (const [key, localId] of mappings) {
    if (!key.startsWith('productVariant:')) continue
    const remoteId = key.slice('productVariant:'.length)
    const existing = existingVariantByLocalId.get(localId)
    if (existing) variantParentByRemoteId.set(remoteId, existing.productId)
  }

  for (const change of changes) {
    if (change.entityType !== 'productVariant' || change.operation !== 'upsert') continue
    const remoteId = requiredText(change.entityId, 'معرّف متغير المنتج')
    const localId = resolvedIds.get(mapKey('productVariant', remoteId))
    if (!localId || conflictProtectedIds.has(localId)) continue
    const raw = row(camelize(change.rowData), 'متغير المنتج')
    if (raw.storeId !== storeId) throw new Error('متغير المنتج لا ينتمي إلى المحل الحالي.')
    const remoteProductId = requiredText(raw.productId, 'المنتج الأساسي للمتغير')
    const localProductId = requiredLocalReference(mappings, 'product', remoteProductId, 'المنتج الأساسي للمتغير')
    if (!availableProductIds.has(localProductId)) {
      throw new Error('متغير المنتج يشير إلى منتج غير موجود على هذا الجهاز.')
    }
    variantParentByRemoteId.set(remoteId, localProductId)
    availableVariantLocalIds.add(localId)
  }

  const variantReferenceTypes = new Set<StoreChangeEntityType>([
    'saleLine','purchaseLine','saleReturnLine','purchaseReturnLine',
    'stockMovement','stockCount','damage',
  ])
  const variantReferenceRows: Array<{ row: Row; storeId: unknown }> = []
  for (const change of changes) {
    if (change.operation !== 'upsert') continue
    if (change.entityType === 'suspendedCart') {
      const cart = row(camelize(change.rowData), 'السلة المعلقة')
      if (!Array.isArray(cart.lines)) continue
      for (const line of cart.lines) {
        variantReferenceRows.push({
          row: row(line, 'سطر السلة المعلقة'),
          storeId: cart.storeId,
        })
      }
      continue
    }
    if (!variantReferenceTypes.has(change.entityType)) continue
    const raw = row(camelize(change.rowData), change.entityType)
    variantReferenceRows.push({ row: raw, storeId: raw.storeId })
  }

  for (const reference of variantReferenceRows) {
    const raw = reference.row
    if (raw.variantId == null || raw.variantId === '') continue
    if (reference.storeId !== storeId) throw new Error('مرجع متغير المنتج لا ينتمي إلى المحل الحالي.')
    const remoteVariantId = requiredText(raw.variantId, 'معرّف متغير المنتج المرتبط')
    const localVariantId = requiredLocalReference(
      mappings, 'productVariant', remoteVariantId, 'متغير المنتج المرتبط',
    )
    const expectedProductId = variantParentByRemoteId.get(remoteVariantId)
    if (!expectedProductId || !availableVariantLocalIds.has(localVariantId)) {
      throw new Error('متغير المنتج المرتبط غير موجود على هذا الجهاز؛ لم نطبق المراجعة.')
    }
    const remoteProductId = requiredText(raw.productId, 'المنتج المرتبط بمتغير المنتج')
    const localProductId = requiredLocalReference(
      mappings, 'product', remoteProductId, 'المنتج المرتبط بمتغير المنتج',
    )
    if (!availableProductIds.has(localProductId) || expectedProductId !== localProductId) {
      throw new Error('متغير المنتج لا يتبع المنتج المرتبط بالسجل؛ لم نطبق المراجعة.')
    }
  }

}

async function validateEmployeeReferences(
  storeId: string,
  changes: StoreChange[],
  mappings: Map<string, string>,
  resolvedIds: Map<string, string>,
  conflictProtectedIds: Set<string>,
): Promise<void> {
  const [employees, payTerms, workEntries, ledgerEntries] = await Promise.all([
    db.employees.where('storeId').equals(storeId).toArray(),
    db.employeePayTerms.where('storeId').equals(storeId).toArray(),
    db.employeeWorkEntries.where('storeId').equals(storeId).toArray(),
    db.employeeLedgerEntries.where('storeId').equals(storeId).toArray(),
  ])
  const employeeById = new Map(employees.map((item) => [item.id, item]))
  const payTermById = new Map(payTerms.map((item) => [item.id, item]))
  const workById = new Map(workEntries.map((item) => [item.id, item]))
  const ledgerById = new Map(ledgerEntries.map((item) => [item.id, item]))
  const validDate = (value: unknown) =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  const requireValid = (condition: boolean, label: string) => {
    if (!condition) throw new Error(`بيانات مزامنة الموظفين غير متطابقة: ${label}.`)
  }

  for (const change of changes) {
    if (change.operation !== 'upsert') continue
    const localId = resolvedIds.get(mapKey(change.entityType, change.entityId))
    if (!localId || conflictProtectedIds.has(localId)) continue
    if (!['employee', 'employeePayTerm', 'employeeWorkEntry', 'employeeLedgerEntry'].includes(change.entityType)) continue
    const raw = row(camelize(change.rowData), change.entityType)
    if (raw.storeId !== storeId) throw new Error('سجل الموظف لا ينتمي إلى المحل الحالي.')
    if (change.entityType === 'employee') {
      requireValid(typeof raw.fullName === 'string' && raw.fullName.trim().length > 0 &&
        ['active', 'inactive'].includes(String(raw.status)), 'ملف الموظف')
      employeeById.set(localId, {
        id: localId, storeId, fullName: String(raw.fullName), status: raw.status,
      } as typeof employees[number])
    }
  }

  for (const change of changes) {
    if (change.operation !== 'upsert' || change.entityType !== 'employeePayTerm') continue
    const localId = resolvedIds.get(mapKey('employeePayTerm', change.entityId))
    if (!localId || conflictProtectedIds.has(localId)) continue
    const raw = row(camelize(change.rowData), 'اتفاق الأجر')
    const employeeId = requiredLocalReference(mappings, 'employee', raw.employeeId, 'موظف اتفاق الأجر')
    const existing = employeeById.get(employeeId)
    requireValid(Boolean(existing), 'موظف اتفاق الأجر')
    requireValid(
      ['daily', 'weekly', 'monthly'].includes(String(raw.frequency)) &&
      ['day', 'shift', 'hour'].includes(String(raw.workUnit)) &&
      Number.isSafeInteger(raw.amountYer) && Number(raw.amountYer) > 0 &&
      Number.isSafeInteger(raw.standardUnitsPerPeriod) && Number(raw.standardUnitsPerPeriod) > 0 &&
      validDate(raw.effectiveFrom) &&
      (raw.effectiveTo == null || (validDate(raw.effectiveTo) && String(raw.effectiveTo) >= String(raw.effectiveFrom))) &&
      (raw.frequency !== 'daily' || raw.standardUnitsPerPeriod === 1),
      'حقول اتفاق الأجر',
    )
    payTermById.set(localId, {
      id: localId, storeId, employeeId, frequency: raw.frequency,
      amountYer: Number(raw.amountYer), workUnit: raw.workUnit,
      standardUnitsPerPeriod: Number(raw.standardUnitsPerPeriod),
      effectiveFrom: String(raw.effectiveFrom),
      effectiveTo: raw.effectiveTo == null ? undefined : String(raw.effectiveTo),
    } as typeof payTerms[number])
  }

  const termsByEmployee = new Map<string, typeof payTerms>()
  for (const term of payTermById.values()) {
    const list = termsByEmployee.get(term.employeeId) ?? []
    list.push(term)
    termsByEmployee.set(term.employeeId, list)
  }
  for (const terms of termsByEmployee.values()) {
    terms.sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom))
    for (let index = 1; index < terms.length; index += 1) {
      const previous = terms[index - 1]
      const current = terms[index]
      requireValid(previous.effectiveTo != null && previous.effectiveTo < current.effectiveFrom,
        'تداخل فترات اتفاقات الأجر')
    }
  }

  for (const change of changes) {
    if (change.operation !== 'upsert' || change.entityType !== 'employeeWorkEntry') continue
    const localId = resolvedIds.get(mapKey('employeeWorkEntry', change.entityId))
    if (!localId || conflictProtectedIds.has(localId)) continue
    const raw = row(camelize(change.rowData), 'سجل العمل')
    const employeeId = requiredLocalReference(mappings, 'employee', raw.employeeId, 'موظف سجل العمل')
    const payTermId = requiredLocalReference(mappings, 'employeePayTerm', raw.payTermId, 'اتفاق أجر سجل العمل')
    const term = payTermById.get(payTermId)
    requireValid(Boolean(employeeById.has(employeeId) && term) &&
      term?.employeeId === employeeId && term?.storeId === storeId,
      'موظف واتفاق سجل العمل')
    requireValid(
      employeeById.get(employeeId)?.status === 'active' &&
      validDate(raw.workDate) && raw.workUnit === term?.workUnit &&
      String(raw.workDate) >= (term?.effectiveFrom ?? '9999-12-31') &&
      (term?.effectiveTo == null || String(raw.workDate) <= term.effectiveTo) &&
      Number.isSafeInteger(raw.quantity) && Number(raw.quantity) > 0 &&
      ['draft', 'approved', 'reversed'].includes(String(raw.status)) &&
      typeof raw.idempotencyKey === 'string' && raw.idempotencyKey.trim().length >= 8,
      'حقول سجل العمل',
    )
    const reversedByLedgerEntryId = raw.reversedByLedgerEntryId ?? raw.reversedByEntryId
    const reversedByEntryId = reversedByLedgerEntryId
      ? requiredLocalReference(mappings, 'employeeLedgerEntry', reversedByLedgerEntryId, 'حركة عكس سجل العمل')
      : undefined
    workById.set(localId, {
      id: localId, storeId, employeeId, payTermId, workDate: String(raw.workDate),
      workUnit: raw.workUnit, quantity: Number(raw.quantity), status: raw.status,
      reversedByEntryId, idempotencyKey: String(raw.idempotencyKey),
    } as typeof workEntries[number])
  }

  for (const change of changes) {
    if (change.operation !== 'upsert' || change.entityType !== 'employeeLedgerEntry') continue
    const localId = resolvedIds.get(mapKey('employeeLedgerEntry', change.entityId))
    if (!localId || conflictProtectedIds.has(localId)) continue
    const raw = row(camelize(change.rowData), 'حركة دفتر الأجور')
    const employeeId = requiredLocalReference(mappings, 'employee', raw.employeeId, 'موظف حركة دفتر الأجور')
    requireValid(employeeById.has(employeeId), 'موظف حركة دفتر الأجور')
    const workEntryId = raw.workEntryId
      ? requiredLocalReference(mappings, 'employeeWorkEntry', raw.workEntryId, 'سجل العمل المرتبط')
      : undefined
    const relatedEntryId = raw.relatedEntryId
      ? requiredLocalReference(mappings, 'employeeLedgerEntry', raw.relatedEntryId, 'الحركة المرتبطة')
      : undefined
    const reversalOfId = raw.reversalOfId
      ? requiredLocalReference(mappings, 'employeeLedgerEntry', raw.reversalOfId, 'الحركة الأصلية للعكس')
      : undefined
    if (workEntryId) {
      const work = workById.get(workEntryId)
      requireValid(Boolean(work) && work?.employeeId === employeeId &&
        raw.movementType === 'wage_accrual', 'سجل العمل المرتبط بحركة الأجر')
    }
    if (relatedEntryId) {
      requireValid(ledgerById.get(relatedEntryId)?.employeeId === employeeId,
        'الحركة المرتبطة بموظف مختلف')
    }
    const amount = Number(raw.amountYer)
    const payableDelta = Number(raw.payableDelta)
    const advanceDelta = Number(raw.advanceBalanceDelta)
    requireValid(Number.isSafeInteger(amount) && amount > 0 &&
      Number.isSafeInteger(payableDelta) && Number.isSafeInteger(advanceDelta) &&
      validDate(raw.dateKey) && typeof raw.description === 'string' &&
      raw.description.trim().length > 0 &&
      typeof raw.idempotencyKey === 'string' && raw.idempotencyKey.trim().length >= 8,
      'حقول حركة دفتر الأجور',
    )
    if (raw.movementType === 'reversal') {
      const original = reversalOfId ? ledgerById.get(reversalOfId) : undefined
      requireValid(Boolean(original) && original?.employeeId === employeeId &&
        original?.movementType !== 'reversal' && original?.amountYer === amount &&
        original?.payableDelta === -payableDelta &&
        original?.advanceBalanceDelta === -advanceDelta &&
        typeof raw.reason === 'string' && raw.reason.trim().length > 0,
        'مطابقة حركة العكس')
      requireValid(relatedEntryId === reversalOfId &&
        !ledgerEntries.some((entry) => entry.reversalOfId === reversalOfId) &&
        ![...ledgerById.values()].some((entry) => entry.reversalOfId === reversalOfId),
        'تكرار عكس الحركة الأصلية')
    } else {
      requireValid(reversalOfId === undefined, 'مرجع عكس غير متوقع')
      const expected = raw.movementType === 'wage_accrual' || raw.movementType === 'bonus_accrual'
        ? [amount, 0]
        : raw.movementType === 'advance_issued'
          ? [0, amount]
          : raw.movementType === 'payment' || raw.movementType === 'deduction'
            ? [-amount, 0]
            : raw.movementType === 'advance_repayment'
              ? [0, -amount]
              : raw.movementType === 'advance_recovery'
                ? [-amount, -amount]
                : null
      requireValid(Boolean(expected) && payableDelta === expected?.[0] &&
        advanceDelta === expected?.[1], 'أثر حركة دفتر الأجور')
    }
    ledgerById.set(localId, {
      id: localId, storeId, employeeId, amountYer: amount,
      payableDelta, advanceBalanceDelta: advanceDelta,
      movementType: raw.movementType,
      workEntryId, relatedEntryId, reversalOfId,
      dateKey: String(raw.dateKey), description: String(raw.description),
    } as typeof ledgerEntries[number])
  }

  for (const [workId, work] of workById) {
    const accruals = [...ledgerById.values()].filter((entry) =>
      entry.workEntryId === workId && entry.movementType === 'wage_accrual',
    )
    requireValid(work.status === 'draft' ? accruals.length === 0 : accruals.length === 1,
      'استحقاق سجل العمل المعتمد')
    if (work.status === 'reversed') {
      const reversal = work.reversedByEntryId
        ? ledgerById.get(work.reversedByEntryId)
        : undefined
      requireValid(Boolean(reversal) && reversal?.movementType === 'reversal' &&
        reversal.reversalOfId === accruals[0]?.id, 'عكس استحقاق سجل العمل')
    }
  }
}

async function chooseLocalId(
  storeId: string,
  type: StoreChangeEntityType,
  remoteId: string,
  table: TableName | undefined,
): Promise<string> {
  if (!MAPPABLE_TYPES.has(type)) return remoteId
  const candidates = await db.syncEntityMappings
    .where('[storeId+entityType+remoteId]')
    .equals([storeId, type as SyncEntityType, remoteId])
    .toArray()
  if (table) {
    const target = db[table] as unknown as { get(id: string): Promise<unknown> }
    for (const candidate of candidates) {
      if (await target.get(candidate.localId)) return candidate.localId
    }
  }
  return candidates[0]?.localId ?? remoteId
}

function collectConflictProtectedIds(value: unknown, ids = new Set<string>()): Set<string> {
  if (!value || typeof value !== 'object') return ids
  if (Array.isArray(value)) {
    for (const item of value) collectConflictProtectedIds(item, ids)
    return ids
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key !== 'storeId' && (key === 'id' || key.endsWith('Id')) && typeof child === 'string' && child.trim()) {
      ids.add(child)
    } else if (child && typeof child === 'object') {
      collectConflictProtectedIds(child, ids)
    }
  }
  return ids
}

/**
 * Applies one complete server transaction to Dexie. The local cursor and all
 * affected rows commit together. Active local writes block pull. Terminal
 * conflict rows remain pinned locally while unrelated server changes can flow.
 */
export async function applyStoreChangeTransaction(
  storeId: string,
  transaction: StoreChangeTransaction,
): Promise<'applied' | 'already_applied'> {
  if (!storeId.trim() || !Number.isSafeInteger(transaction.revision) || transaction.revision < 1) {
    throw new Error('معاملة التغييرات أو المحل غير صالحين.')
  }

  return db.transaction('rw', TABLES, async () => {
    const cursor = await db.syncCursors.get(storeId)
    if (!cursor) {
      throw new Error('هذا الجهاز لا يملك نقطة استعادة آمنة؛ يجب إكمال تهيئة المزامنة أولاً.')
    }
    if (transaction.revision <= cursor.revision) return 'already_applied'
    if (transaction.revision !== cursor.revision + 1) {
      throw new Error('هناك فجوة في تسلسل المزامنة؛ لم نطبق التغييرات.')
    }

    if(transaction.changes.length===0){
      const local=await db.stores.get(storeId)
      if(transaction.roleProjected!==true||local?.role!=='cashier')throw new Error('لا يمكن اعتماد مراجعة فارغة بلا إسقاط خادمي لدور الكاشير.')
    }
    const outboxRows = await db.syncOutbox.where('storeId').equals(storeId).toArray()
    const activeLocalWrites = outboxRows.filter((event) => event.status !== 'conflict')
    if (activeLocalWrites.length > 0) {
      throw new Error('توجد عمليات محلية لم تصل إلى الخادم؛ ارفعها قبل تنزيل تغييرات الأجهزة الأخرى.')
    }

    const conflictProtectedIds = new Set<string>()
    for (const event of outboxRows) {
      if (event.status === 'conflict') collectConflictProtectedIds(event.payload, conflictProtectedIds)
    }

    const mappings = new Map<string, string>()
    const currentMappings = await db.syncEntityMappings.where('storeId').equals(storeId).toArray()
    for (const item of currentMappings) mappings.set(mapKey(item.entityType, item.remoteId), item.localId)

    const mappingRows: SyncEntityMapping[] = []
    const pendingMappingKeys = new Map<string, string>()
    const linePatches = new Map<string, Map<string, Row | null>>()
    const returnLinePatches = new Map<string, Map<string, Row | null>>()

    // Resolve every identity before applying rows so foreign keys are independent
    // of trigger order inside the remote transaction.
    const resolvedIds = new Map<string, string>()
    const movement = (change: StoreChange) => change.entityType === 'cashMovement' || change.entityType === 'stockMovement'
    const identityOrder = [...transaction.changes.filter(change => !movement(change)), ...transaction.changes.filter(movement)]
    for (const change of identityOrder) {
      if (change.operation === 'delete' && change.entityType !== 'suspendedCart') {
        throw new Error('وصل حذف لسجل مالي أو مرجعي؛ أوقفنا المزامنة لحماية البيانات.')
      }
      const type = change.entityType
      const remoteId = requiredText(change.entityId, 'معرّف السجل')
      let localId = await chooseLocalId(storeId, type, remoteId, ENTITY_TO_TABLE[type])
      if (type === 'cashMovement' || type === 'stockMovement') {
        if (change.rowData.store_id !== storeId || change.rowData.id !== remoteId) {
          throw new Error('هوية الحركة أو المحل غير مطابقة للتغيير.')
        }
        // Parent mappings were durably saved before acknowledging our outbox.
        // A remote-only transaction may have its parents later in the feed.
        const linked = mappings.get(mapKey(type, remoteId))
        const echo = await localLedgerEcho(storeId, type, normalizeRecord(change, storeId, localId, mappings))
        if (echo) {
          if (linked && linked !== echo) throw new Error('هوية الحركة السحابية مرتبطة بحركة أخرى.')
          localId = echo
        }
      }
      resolvedIds.set(mapKey(type, remoteId), localId)
      if (MAPPABLE_TYPES.has(type)) {
        const existing = await db.syncEntityMappings
          .where('[storeId+entityType+localId]')
          .equals([storeId, type as SyncEntityType, localId])
          .first()
        if (existing && existing.remoteId !== remoteId) {
          throw new Error('تعارض في ربط معرّفات السجل؛ لم نكتب أي تغيير.')
        }
        if (!existing) {
          const pendingKey = `${type}:${localId}`
          const pendingRemote = pendingMappingKeys.get(pendingKey)
          if (pendingRemote && pendingRemote !== remoteId) {
            throw new Error('تعارض في ربط سجل محلي بأكثر من معرّف سحابي.')
          }
          if (!pendingRemote) {
            const raw = row(camelize(change.rowData), type)
            const at = typeof raw.createdAt === 'string' ? raw.createdAt : String(change.rowData.created_at ?? transaction.committedAt)
            const mapping = makeMapping(storeId, type, remoteId, localId, at)
            if (mapping) {
              mappingRows.push(mapping)
              pendingMappingKeys.set(pendingKey, remoteId)
            }
          }
          mappings.set(mapKey(type, remoteId), localId)
        } else {
          mappings.set(mapKey(type, remoteId), localId)
        }
      }
    }

    await validateVariantReferences(
      storeId, transaction.changes, mappings, resolvedIds, conflictProtectedIds,
    )
    await validateEmployeeReferences(
      storeId, transaction.changes, mappings, resolvedIds, conflictProtectedIds,
    )

    for (const change of transaction.changes) {
      const type = change.entityType
      const remoteId = requiredText(change.entityId, 'معرّف السجل')
      const localId = resolvedIds.get(mapKey(type, remoteId))
      if (!localId) throw new Error('تعذر حل المعرّف المحلي للتغيير السحابي.')
      const raw = row(camelize(change.rowData), type)
      // Pin records explicitly referenced by unresolved conflicts. Their
      // invoice-line children are pinned below by parent identity; other feed
      // rows continue to flow so one conflict cannot starve unrelated changes.
      if (conflictProtectedIds.has(localId)) continue
      if (change.operation === 'delete') {
        if (type !== 'suspendedCart') {
          throw new Error('نوع الحذف غير مدعوم؛ لم نحرك مؤشر المزامنة.')
        }
        await db.suspendedCarts.delete(localId)
        continue
      }
      if (type === 'saleLine' || type === 'purchaseLine' ||
          type === 'saleReturnLine' || type === 'purchaseReturnLine') {
        const line = normalizeLine(change, mappings, localId)
        const parentType: StoreChangeEntityType =
          type === 'saleLine' ? 'sale' :
          type === 'purchaseLine' ? 'purchase' :
          type === 'saleReturnLine' ? 'saleReturn' : 'purchaseReturn'
        const remoteParentId = type === 'saleLine' || type === 'saleReturnLine'
          ? raw.saleId ?? raw.saleReturnId
          : raw.purchaseId ?? raw.purchaseReturnId
        const parentId = localReference(mappings, parentType, remoteParentId)
        if (!parentId) throw new Error('سطر الفاتورة وصل قبل تعريف الفاتورة المرتبطة به.')
        if (conflictProtectedIds.has(parentId)) continue
        const patches = type === 'saleLine' || type === 'purchaseLine' ? linePatches : returnLinePatches
        const key = `${parentType}:${parentId}`
        const group = patches.get(key) ?? new Map<string, Row | null>()
        const patchId = type === 'saleReturnLine'
          ? localReference(mappings, 'saleLine', line.saleLineId)
          : type === 'purchaseReturnLine'
            ? localReference(mappings, 'purchaseLine', line.purchaseLineId)
            : localId
        if (!patchId) throw new Error('سطر المرتجع لا يشير إلى سطر فاتورة معروف.')
        group.set(patchId, line)
        patches.set(key, group)
        continue
      }

      const normalized = normalizeRecord(change, storeId, localId, mappings)
      const table = tableFor(type) as unknown as { get(id: string): Promise<Row | undefined>; put(value: Row): Promise<unknown> }
      if (type === 'store') {
        // Store role is user-specific, not a shared store attribute. Change-feed
        // rows must never promote a member to owner or overwrite their local role.
        const existingStore = await table.get(localId)
        if (!existingStore || typeof existingStore.role !== 'string') {
          throw new Error('تعذر الحفاظ على صلاحية العضو الحالية أثناء تحديث بيانات المحل.')
        }
        normalized.role = existingStore.role
        // Shared cloud rows never own device-local identity or bootstrap metadata.
        if (existingStore.cacheAccess) normalized.cacheAccess = existingStore.cacheAccess
        else delete normalized.cacheAccess
        if (existingStore.syncBootstrap) normalized.syncBootstrap = existingStore.syncBootstrap
      }
      if (type === 'stockMovement') {
        const previous = await db.stockMovements.get(localId)
        if (previous?.sourceLineId) normalized.sourceLineId = previous.sourceLineId
      }
      if (type === 'sale' || type === 'purchase') {
        const previous = await table.get(localId)
        normalized.lines = previous && Array.isArray(previous.lines) ? previous.lines : []
      }
      await table.put(normalized)
    }

    for (const [key, patches] of linePatches) {
      const split = key.indexOf(':')
      const parentType = key.slice(0, split) as 'sale' | 'purchase'
      const parentId = key.slice(split + 1)
      const parentTable = (parentType === 'sale' ? db.sales : db.purchases) as unknown as {
        get(id: string): Promise<Row | undefined>
        put(value: Row): Promise<unknown>
      }
      const parent = await parentTable.get(parentId)
      if (!parent) throw new Error('تعذر تطبيق سطر فاتورة دون وجود الفاتورة.')
      const existingLines = Array.isArray(parent.lines) ? parent.lines as Row[] : []
      const byId = new Map<string, Row>(existingLines.map((item) => [String(item.lineId ?? ''), item]))
      for (const [lineId, patch] of patches) {
        if (patch) {
          const line = patch as Row
          const common = {
            lineId,
            productId: String(line.productId),
            variantId: typeof line.variantId === 'string' ? line.variantId : undefined,
            quantity: Number(line.quantity),
            enteredQuantity: Number(line.enteredQuantity),
            enteredUnit: String(line.enteredUnit) as never,
            conversionFactorSnapshot: line.conversionFactorSnapshot == null ? undefined : Number(line.conversionFactorSnapshot),
            lineTotal: Number(line.lineTotal),
          }
          byId.set(lineId, parentType === 'sale'
            ? {
                ...common,
                unitPrice: Number(line.unitPrice),
                cost: Number(line.cost ?? 0),
                costKnown: line.costKnown === true,
              }
            : {
                ...common,
                unitCost: Number(line.unitCost),
              })
        } else byId.delete(lineId)
      }
      await parentTable.put({ ...parent, lines: [...byId.values()] })
    }

    for (const [key, patches] of returnLinePatches) {
      const split = key.indexOf(':')
      const parentType = key.slice(0, split) as 'saleReturn' | 'purchaseReturn'
      const parentId = key.slice(split + 1)
      const parentTable = (parentType === 'saleReturn' ? db.saleReturns : db.purchaseReturns) as unknown as {
        get(id: string): Promise<Row | undefined>
        put(value: Row): Promise<unknown>
      }
      const parent = await parentTable.get(parentId)
      if (!parent) throw new Error('تعذر تطبيق سطر مرتجع دون وجود سجل المرتجع.')
      const byId = new Map<string, Row>()
      const existingReturnLines = Array.isArray(parent.lines) ? parent.lines as Row[] : []
      for (const line of existingReturnLines) {
        const reference = parentType === 'saleReturn' ? line.saleLineId : line.purchaseLineId
        byId.set(String(reference ?? ''), line)
      }
      for (const [lineId, patch] of patches) {
        if (!patch) byId.delete(lineId)
        else {
          const line = patch as Row
          byId.set(lineId, parentType === 'saleReturn'
            ? {
                saleLineId: localReference(mappings, 'saleLine', line.saleLineId),
                productId: line.productId,
                variantId: line.variantId ? localReference(mappings, 'productVariant', line.variantId) : undefined,
                variantLabelSnapshot: typeof line.variantLabelSnapshot === 'string' ? line.variantLabelSnapshot : undefined,
                quantity: Number(line.quantity),
                amount: Number(line.amount),
                cost: Number(line.cost ?? 0),
              }
            : {
                purchaseLineId: localReference(mappings, 'purchaseLine', line.purchaseLineId),
                productId: line.productId,
                variantId: line.variantId ? localReference(mappings, 'productVariant', line.variantId) : undefined,
                variantLabelSnapshot: typeof line.variantLabelSnapshot === 'string' ? line.variantLabelSnapshot : undefined,
                quantity: Number(line.quantity),
                amount: Number(line.amount),
              })
        }
      }
      await parentTable.put({ ...parent, lines: [...byId.values()] } as never)
    }

    if (mappingRows.length) await db.syncEntityMappings.bulkAdd(mappingRows)
    await db.syncCursors.put({
      storeId,
      revision: transaction.revision,
      updatedAt: transaction.committedAt,
    })
    return 'applied'
  })
}
