import { normalizeProductOptionals } from '../domain/productOptionals'
import { db, type SyncEntityType } from './db'
import type {
  CashAccount, CashMovement, Customer, DamageRecord, DayClose, Debt, Expense,
  Employee, EmployeeLedgerEntry, EmployeePayTerm, EmployeeWorkEntry,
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
    ...(Array.isArray(raw.lotAllocations)?{lotAllocations:raw.lotAllocations}:{}),
  }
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
    ...(typeof raw.expiryDate==='string'?{expiryDate:raw.expiryDate}:{}),
    lineTotal: number(raw.lineTotal, 'إجمالي سطر الشراء'),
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
  options: { allowExistingEmptyStore?: boolean; cacheAccess?: NonNullable<Store['cacheAccess']> } = {},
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
    'employee','employeePayTerm','employeeWorkEntry','employeeLedgerEntry',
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
  const products = get('product').map((row) => normalizeProductOptionals(base(row, snapshot.storeId)) as unknown as Product)
  const productVariants = get('productVariant').map((row) => base(row, snapshot.storeId) as unknown as ProductVariant)
  const customers = get('customer').map((row) => ({...base(row,snapshot.storeId),balance:number(row.balance,'رصيد العميل')}) as unknown as Customer)
  const suppliers = get('supplier').map((row) => ({...base(row,snapshot.storeId),balance:number(row.balance,'رصيد المورد')}) as unknown as Supplier)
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
    originalAmount:number(row.originalAmount,'أصل الدين'),remainingAmount:number(row.remainingAmount,'متبقي الدين'),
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
  const stockCounts = get('stockCount').map((row) => base(row, snapshot.storeId) as unknown as StockCount)
  const damages = get('damage').map((row) => base(row, snapshot.storeId) as unknown as DamageRecord)
  const saleReturns = get('saleReturn').map((row) => ({
    ...base(row, snapshot.storeId),
    lines: mapReturnLines(get('saleReturnLine').filter((line) => line.saleReturnId === row.id), 'sale'),
  }) as unknown as SaleReturn)
  const purchaseReturns = get('purchaseReturn').map((row) => ({
    ...base(row, snapshot.storeId),
    lines: mapReturnLines(get('purchaseReturnLine').filter((line) => line.purchaseReturnId === row.id), 'purchase'),
  }) as unknown as PurchaseReturn)
  const dayCloses = get('dayClose').map((row) => base(row, snapshot.storeId) as unknown as DayClose)
  const employees = get('employee').map((row) => base(row, snapshot.storeId) as unknown as Employee)
  const employeePayTerms = get('employeePayTerm').map((row) => base(row, snapshot.storeId) as unknown as EmployeePayTerm)
  const employeeWorkEntries = get('employeeWorkEntry').map((row) => {
    const mapped = base(row, snapshot.storeId)
    return {
      ...mapped,
      reversedByEntryId: row.reversedByLedgerEntryId ?? row.reversedByEntryId ?? undefined,
    } as unknown as EmployeeWorkEntry
  })
  const employeeLedgerEntries = get('employeeLedgerEntry').map((row) => base(row, snapshot.storeId) as unknown as EmployeeLedgerEntry)
  const syncEntityMappings = get('syncEntityMapping')
  const remoteProductIdByLocal = new Map(
    syncEntityMappings
      .filter((row) => row.entityType === 'product')
      .map((row) => [String(row.localEntityId), String(row.remoteEntityId)]),
  )
  const remoteVariantIdByLocal = new Map(
    syncEntityMappings
      .filter((row) => row.entityType === 'productVariant')
      .map((row) => [String(row.localEntityId), String(row.remoteEntityId)]),
  )
  const suspendedCarts = get('suspendedCart').map((row) => {
    const cart = base(row, snapshot.storeId)
    const lines = Array.isArray(cart.lines) ? cart.lines.map((rawLine) => {
      const line = record(rawLine, 'سطر السلة المعلقة')
      const localProductId = text(line.productId, 'منتج السلة المعلقة')
      const localVariantId = typeof line.variantId === 'string' ? line.variantId : undefined
      return {
        ...line,
        productId: remoteProductIdByLocal.get(localProductId) ?? localProductId,
        variantId: localVariantId
          ? remoteVariantIdByLocal.get(localVariantId) ?? localVariantId
          : undefined,
      }
    }) : []
    return { ...cart, lines } as unknown as SuspendedCart
  })

  const snapshotRole = text(storeRow.role, 'صلاحية العضوية')
  if (snapshotRole !== 'owner' && snapshotRole !== 'manager' && snapshotRole !== 'cashier') {
    throw new Error('صلاحية العضوية في النسخة السحابية غير صالحة.')
  }
  if (options.cacheAccess && (options.allowExistingEmptyStore || snapshotRole !== options.cacheAccess.role || !options.cacheAccess.userId)) {
    throw new Error('لا تتطابق صلاحية النسخة السحابية مع العضوية الحالية.')
  }
  const store: Store = {
    id: snapshot.storeId,
    storeId: snapshot.storeId,
    name: text(storeRow.name, 'اسم المحل'),
    currencyCode: (() => {
      const currency = text(storeRow.currencyCode ?? 'YER', 'عملة المحل')
      if (currency !== 'YER') throw new Error('عملة المحل غير مدعومة في هذا الإصدار.')
      return 'YER' as const
    })(),
    activity: text(storeRow.activity, 'نوع النشاط') as Store['activity'],
    role: snapshotRole,
    ...(options.cacheAccess ? { cacheAccess: options.cacheAccess } : {}),
    ownerUserId: typeof storeRow.ownerUserId === 'string' ? storeRow.ownerUserId : undefined,
    syncStatus: 'linked',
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

  // Nested invoice rows are not stored independently in Dexie. Reject an
  // incomplete snapshot instead of silently dropping a line without a parent.
  const saleReturnIds = new Set(saleReturns.map((item) => item.id))
  const purchaseReturnIds = new Set(purchaseReturns.map((item) => item.id))
  for (const line of saleLineRows) requireReference(saleIds.has(String(line.saleId)), 'فاتورة سطر البيع')
  for (const line of purchaseLineRows) requireReference(purchaseIds.has(String(line.purchaseId)), 'فاتورة سطر الشراء')
  for (const line of get('saleReturnLine')) requireReference(saleReturnIds.has(String(line.saleReturnId)), 'فاتورة سطر مرتجع البيع')
  for (const line of get('purchaseReturnLine')) requireReference(purchaseReturnIds.has(String(line.purchaseReturnId)), 'فاتورة سطر مرتجع الشراء')

  const employeeIds = new Set(employees.map((item) => item.id))
  const payTermById = new Map(employeePayTerms.map((item) => [item.id, item]))
  const workEntryById = new Map(employeeWorkEntries.map((item) => [item.id, item]))
  const ledgerById = new Map(employeeLedgerEntries.map((item) => [item.id, item]))
  const validDate = (value: unknown) =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value

  for (const employee of employees) {
    requireReference(employee.storeId === snapshot.storeId && typeof employee.fullName === 'string' &&
      employee.fullName.trim().length > 0 && ['active', 'inactive'].includes(employee.status),
    'بيانات الموظف')
  }

  const termsByEmployee = new Map<string, EmployeePayTerm[]>()
  for (const term of employeePayTerms) {
    requireReference(employeeIds.has(term.employeeId), 'موظف اتفاق الأجر')
    requireReference(
      ['daily', 'weekly', 'monthly'].includes(term.frequency) &&
      ['day', 'shift', 'hour'].includes(term.workUnit) &&
      Number.isSafeInteger(term.amountYer) && term.amountYer > 0 &&
      Number.isSafeInteger(term.standardUnitsPerPeriod) && term.standardUnitsPerPeriod > 0 &&
      validDate(term.effectiveFrom) &&
      (term.effectiveTo == null || (validDate(term.effectiveTo) && term.effectiveTo >= term.effectiveFrom)) &&
      (term.frequency !== 'daily' || term.standardUnitsPerPeriod === 1),
      'حقول اتفاق الأجر',
    )
    const list = termsByEmployee.get(term.employeeId) ?? []
    list.push(term)
    termsByEmployee.set(term.employeeId, list)
  }
  for (const terms of termsByEmployee.values()) {
    terms.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    for (let index = 1; index < terms.length; index += 1) {
      const previous = terms[index - 1]
      const current = terms[index]
      requireReference(previous.effectiveTo != null && previous.effectiveTo < current.effectiveFrom,
        'تداخل فترات اتفاقات الأجر')
    }
  }

  const workKeys = new Set<string>()
  for (const work of employeeWorkEntries) {
    const term = payTermById.get(work.payTermId)
    requireReference(employeeIds.has(work.employeeId) && Boolean(term) &&
      term?.employeeId === work.employeeId && term.storeId === work.storeId,
      'موظف واتفاق سجل العمل')
    requireReference(
      validDate(work.workDate) && work.workUnit === term?.workUnit &&
      work.workDate >= (term?.effectiveFrom ?? '9999-12-31') &&
      (term?.effectiveTo == null || work.workDate <= term.effectiveTo) &&
      Number.isSafeInteger(work.quantity) && work.quantity > 0 &&
      ['draft', 'approved', 'reversed'].includes(work.status) &&
      typeof work.idempotencyKey === 'string' && work.idempotencyKey.trim().length >= 8,
      'حقول سجل العمل',
    )
    requireReference(!workKeys.has(work.idempotencyKey), 'تكرار مفتاح سجل العمل')
    workKeys.add(work.idempotencyKey)
    if (work.reversedByEntryId) {
      const reversal = ledgerById.get(work.reversedByEntryId)
      requireReference(work.status === 'reversed' && Boolean(reversal) &&
        reversal?.employeeId === work.employeeId && reversal.movementType === 'reversal',
        'حركة عكس سجل العمل')
    }
  }

  const reversalOrigins = new Set<string>()
  for (const entry of employeeLedgerEntries) {
    requireReference(employeeIds.has(entry.employeeId), 'موظف حركة دفتر الأجور')
    requireReference(
      Number.isSafeInteger(entry.amountYer) && entry.amountYer > 0 &&
      Number.isSafeInteger(entry.payableDelta) && Number.isSafeInteger(entry.advanceBalanceDelta) &&
      validDate(entry.dateKey) && typeof entry.description === 'string' &&
      entry.description.trim().length > 0 &&
      typeof entry.idempotencyKey === 'string' && entry.idempotencyKey.trim().length >= 8,
      'حقول حركة دفتر الأجور',
    )
    if (entry.workEntryId) {
      const work = workEntryById.get(entry.workEntryId)
      requireReference(Boolean(work) && work?.employeeId === entry.employeeId &&
        entry.movementType === 'wage_accrual', 'سجل العمل المرتبط بحركة الأجر')
    }
    for (const referenceId of [entry.relatedEntryId, entry.reversalOfId]) {
      if (!referenceId) continue
      const related = ledgerById.get(referenceId)
      requireReference(Boolean(related) && related?.employeeId === entry.employeeId,
        'الحركة المرتبطة في دفتر الأجور')
    }
    if (entry.movementType === 'reversal') {
      const original = entry.reversalOfId ? ledgerById.get(entry.reversalOfId) : undefined
      requireReference(Boolean(original) && original?.movementType !== 'reversal' &&
        original?.amountYer === entry.amountYer &&
        original?.payableDelta === -entry.payableDelta &&
        original?.advanceBalanceDelta === -entry.advanceBalanceDelta &&
        typeof entry.reason === 'string' && entry.reason.trim().length > 0,
        'مطابقة حركة العكس')
      requireReference(!reversalOrigins.has(entry.reversalOfId!), 'تكرار عكس الحركة الأصلية')
      reversalOrigins.add(entry.reversalOfId!)
    } else {
      requireReference(entry.reversalOfId == null, 'مرجع عكس غير متوقع')
      const expected = entry.movementType === 'wage_accrual' || entry.movementType === 'bonus_accrual'
        ? [entry.amountYer, 0]
        : entry.movementType === 'advance_issued'
          ? [0, entry.amountYer]
          : entry.movementType === 'payment' || entry.movementType === 'deduction'
            ? [-entry.amountYer, 0]
            : entry.movementType === 'advance_repayment'
              ? [0, -entry.amountYer]
              : entry.movementType === 'advance_recovery'
                ? [-entry.amountYer, -entry.amountYer]
                : null
      requireReference(Boolean(expected) && entry.payableDelta === expected?.[0] &&
        entry.advanceBalanceDelta === expected?.[1], 'أثر حركة دفتر الأجور')
    }
  }

  for (const work of employeeWorkEntries) {
    const accruals = employeeLedgerEntries.filter((entry) =>
      entry.workEntryId === work.id && entry.movementType === 'wage_accrual',
    )
    requireReference(
      work.status === 'draft' ? accruals.length === 0 : accruals.length === 1,
      'استحقاق سجل العمل المعتمد',
    )
    if (work.status === 'reversed') {
      requireReference(Boolean(work.reversedByEntryId) &&
        reversalOrigins.has(accruals[0]?.id ?? ''),
        'عكس استحقاق سجل العمل',
      )
    }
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
  for (const item of stockMovements) {
    requireReference(productIds.has(item.productId), 'منتج حركة المخزون')
    validateVariantReference(item.productId, item.variantId)
  }
  for (const item of stockCounts) {
    requireReference(productIds.has(item.productId), 'منتج الجرد')
    validateVariantReference(item.productId, item.variantId)
  }
  for (const item of damages) {
    requireReference(productIds.has(item.productId), 'منتج التلف')
    validateVariantReference(item.productId, item.variantId)
  }
  for (const item of saleReturns) {
    requireReference(saleIds.has(item.saleId), 'فاتورة المرتجع')
    for (const line of item.lines) {
      requireReference(productIds.has(line.productId) && saleLineIds.has(String(line.saleLineId)), 'سطر مرتجع البيع')
      validateVariantReference(line.productId, line.variantId)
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
    for (const line of cart.lines) {
      requireReference(productIds.has(line.productId), 'منتج السلة المعلقة')
      validateVariantReference(line.productId, line.variantId)
    }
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
  employees.forEach((row) => addIdentityMapping('employee', row as unknown as Row))
  employeePayTerms.forEach((row) => addIdentityMapping('employeePayTerm', row as unknown as Row))
  employeeWorkEntries.forEach((row) => addIdentityMapping('employeeWorkEntry', row as unknown as Row))
  employeeLedgerEntries.forEach((row) => addIdentityMapping('employeeLedgerEntry', row as unknown as Row))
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
    db.stockCounts, db.dayCloses, db.suspendedCarts, db.employees, db.employeePayTerms,
    db.employeeWorkEntries, db.employeeLedgerEntries, db.syncEntityMappings, db.syncOutbox,
    db.syncCursors, db.operations, db.audits, db.operationIntents,
  ]

  await db.transaction('rw', tables, async () => {
    const existingStore = await db.stores.get(snapshot.storeId)
    if (existingStore && !options.allowExistingEmptyStore) {
      throw new Error('هذا المحل موجود على الجهاز؛ لن نستبدل بياناته أثناء الاستعادة.')
    }
    if (await db.syncCursors.get(snapshot.storeId)) {
      throw new Error('يوجد مؤشر مزامنة محفوظ لهذا المحل؛ لن نستبدله بلقطة جديدة.')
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
      db.employees.where('storeId').equals(snapshot.storeId).count(),
      db.employeePayTerms.where('storeId').equals(snapshot.storeId).count(),
      db.employeeWorkEntries.where('storeId').equals(snapshot.storeId).count(),
      db.employeeLedgerEntries.where('storeId').equals(snapshot.storeId).count(),
      db.operationIntents.where('storeId').equals(snapshot.storeId).count(),
    ])
    if (existingRows.some((count) => count > 0)) {
      throw new Error('توجد بيانات محلية لهذا المحل؛ لن نستبدلها بالنسخة السحابية.')
    }

    if (existingStore) await db.stores.put({ ...store, role: existingStore.role, cacheAccess: existingStore.cacheAccess, syncBootstrap: existingStore.syncBootstrap })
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
    if (employees.length) await db.employees.bulkAdd(employees)
    if (employeePayTerms.length) await db.employeePayTerms.bulkAdd(employeePayTerms)
    if (employeeWorkEntries.length) await db.employeeWorkEntries.bulkAdd(employeeWorkEntries)
    if (employeeLedgerEntries.length) await db.employeeLedgerEntries.bulkAdd(employeeLedgerEntries)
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
      employees: employees.length,
      employeePayTerms: employeePayTerms.length,
      employeeWorkEntries: employeeWorkEntries.length,
      employeeLedgerEntries: employeeLedgerEntries.length,
    },
  }
}
