import { db } from '../data/db'

const SCHEMA_VERSION = 5

export interface BackupPayload {
  app: 'daftar-al-mahall'
  schemaVersion: number
  exportedAt: string
  tables: Record<string, unknown[]>
}

const tableNames = [
  'stores',
  'products',
  'productVariants',
  'customers',
  'suppliers',
  'sales',
  'purchases',
  'debts',
  'payments',
  'paymentAllocations',
  'cashAccounts',
  'cashMovements',
  'expenses',
  'operations',
  'saleReturns',
  'purchaseReturns',
  'damages',
  'audits',
  'suspendedCarts',
  'stockMovements',
  'stockCounts',
  'dayCloses',
] as const

export async function createBackup(): Promise<BackupPayload> {
  const tables: Record<string, unknown[]> = {}
  const databaseTables = tableNames.map((name) =>
    (db as unknown as Record<string, unknown>)[name],
  )
  await db.transaction('r', databaseTables as never, async () => {
    for (const name of tableNames) {
      tables[name] = await (db as unknown as Record<string, { toArray: () => Promise<unknown[]> }>)[name].toArray()
    }
  })
  return {
    app: 'daftar-al-mahall',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    tables,
  }
}

export function validateBackup(value: unknown): { valid: boolean; message: string; payload?: BackupPayload } {
  if (!value || typeof value !== 'object') return { valid: false, message: 'ملف النسخة غير صالح' }
  const record = value as Partial<BackupPayload>
  if (record.app !== 'daftar-al-mahall') return { valid: false, message: 'الملف ليس نسخة من دفتر المحل الذكي' }
  if (record.schemaVersion !== 2 && record.schemaVersion !== 3 && record.schemaVersion !== SCHEMA_VERSION) return { valid: false, message: 'إصدار بنية النسخة غير مدعوم' }
  if (typeof record.exportedAt !== 'string' || !Number.isFinite(Date.parse(record.exportedAt))) {
    return { valid: false, message: 'تاريخ إنشاء النسخة غير صالح' }
  }
  if (!record.tables || typeof record.tables !== 'object' || Array.isArray(record.tables)) {
    return { valid: false, message: 'لا يحتوي الملف على بيانات الجداول' }
  }
  const normalizedTables: Record<string, unknown[]> = {
    ...record.tables,
    productVariants: Array.isArray(record.tables.productVariants) ? record.tables.productVariants : [],
  }
  if (record.schemaVersion >= 3 && !Array.isArray(record.tables.productVariants)) {
    return { valid: false, message: 'النسخة الحديثة لا تحتوي على جدول متغيرات المنتجات' }
  }
  for (const name of tableNames) {
    const rows = normalizedTables[name]
    if (!Array.isArray(rows)) return { valid: false, message: `جدول مفقود في النسخة: ${name}` }
    const ids = new Set<string>()
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return { valid: false, message: `يحتوي جدول ${name} على سجل غير صالح` }
      }
      const item = row as Record<string, unknown>
      if (typeof item.id !== 'string' || item.id.trim() === '' ||
          typeof item.storeId !== 'string' || item.storeId.trim() === '') {
        return { valid: false, message: `يحتوي جدول ${name} على سجل دون معرّف أو محل صالح` }
      }
      if (ids.has(item.id)) return { valid: false, message: `يحتوي جدول ${name} على معرّفات مكررة` }
      ids.add(item.id)
    }
  }
  if (record.tables.stores.length === 0) {
    return { valid: false, message: 'النسخة لا تحتوي على أي محل؛ رُفض الاستيراد لحماية البيانات الحالية' }
  }
  // Validate foreign keys and store ownership before the import transaction can clear live data.
  const rows = normalizedTables as unknown as Record<string, Array<Record<string, unknown>>>
  const storeIds = new Set(rows.stores.map((store) => store.id))
  if (rows.stores.some((store) => store.storeId !== store.id)) {
    return { valid: false, message: 'معرّف أحد المحلات غير متطابق؛ تعذر التحقق من ملكية البيانات' }
  }
  for (const name of tableNames) {
    if (rows[name].some((item) => !storeIds.has(item.storeId as string))) {
      return { valid: false, message: `يحتوي جدول ${name} على بيانات تابعة لمحل غير موجود في النسخة` }
    }
  }
  const byId = (table: string, id: unknown) =>
    typeof id === 'string' ? rows[table].find((item) => item.id === id) : undefined
  const sameStoreReference = (table: string, id: unknown, storeId: unknown) => {
    const target = byId(table, id)
    return Boolean(target && target.storeId === storeId)
  }
  const invalidReference = (message: string) => ({ valid: false, message })
  const isValidDateOnly = (value: unknown): value is string => {
    if (typeof value !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false
    const [year, month, day] = value.split('-').map(Number)
    const parsed = new Date(Date.UTC(year, month - 1, day))
    return parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
  }

  for (const variant of rows.productVariants) {
    if (!sameStoreReference('products', variant.productId, variant.storeId)) {
      return invalidReference('يحتوي متغير المنتج على مرجع لصنف غير موجود أو تابع لمحل آخر')
    }
  }
  for (const sale of rows.sales) {
    if (sale.customerId !== undefined && !sameStoreReference('customers', sale.customerId, sale.storeId)) {
      return invalidReference('تحتوي النسخة على فاتورة بيع مرتبطة بعميل غير موجود أو تابع لمحل آخر')
    }
    if (!Array.isArray(sale.lines) || sale.lines.some((line) =>
      !line || typeof line !== 'object' || !sameStoreReference('products', (line as Record<string, unknown>).productId, sale.storeId) ||
      ((line as Record<string, unknown>).variantId !== undefined && !sameStoreReference('productVariants', (line as Record<string, unknown>).variantId, sale.storeId))
    )) return invalidReference('تحتوي النسخة على فاتورة بيع مرتبطة بصنف غير موجود أو تابع لمحل آخر')
  }
  for (const purchase of rows.purchases) {
    if (purchase.supplierId !== undefined && !sameStoreReference('suppliers', purchase.supplierId, purchase.storeId)) {
      return invalidReference('تحتوي النسخة على فاتورة شراء مرتبطة بمورد غير موجود أو تابع لمحل آخر')
    }
    if (!Array.isArray(purchase.lines) || purchase.lines.some((line) =>
      !line || typeof line !== 'object' || !sameStoreReference('products', (line as Record<string, unknown>).productId, purchase.storeId) ||
      ((line as Record<string, unknown>).variantId !== undefined && !sameStoreReference('productVariants', (line as Record<string, unknown>).variantId, purchase.storeId)) ||
      ((line as Record<string, unknown>).expiryDate !== undefined &&
        (line as Record<string, unknown>).expiryDate !== null &&
        !isValidDateOnly((line as Record<string, unknown>).expiryDate))
    )) return invalidReference('تحتوي النسخة على فاتورة شراء مرتبطة بصنف غير موجود أو تاريخ صلاحية غير صحيح')
  }
  // Validate dated purchase-lot references before an imported backup can replace local data.
  // Legacy records without lotAllocations remain valid; when allocations exist, every
  // reference must resolve to the exact purchase line, product, variant and store.
  const purchaseLineById = new Map<string, { purchase: Record<string, unknown>; line: Record<string, unknown> }>()
  for (const purchase of rows.purchases) {
    if (!Array.isArray(purchase.lines)) continue
    for (const rawLine of purchase.lines) {
      if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) continue
      const line = rawLine as Record<string, unknown>
      if (typeof line.lineId !== 'string' || line.lineId.trim() === '') continue
      if (purchaseLineById.has(line.lineId)) {
        return invalidReference('تحتوي النسخة على معرّفات مكررة لسطور دفعات الشراء')
      }
      purchaseLineById.set(line.lineId, { purchase, line })
    }
  }
  const saleLineById = new Map<string, { sale: Record<string, unknown>; line: Record<string, unknown> }>()
  for (const sale of rows.sales) {
    if (!Array.isArray(sale.lines)) continue
    for (const rawLine of sale.lines) {
      if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) continue
      const line = rawLine as Record<string, unknown>
      if (typeof line.lineId === 'string' && line.lineId.trim() !== '') {
        if (saleLineById.has(line.lineId)) {
          return invalidReference('تحتوي النسخة على معرّفات مكررة لسطور البيع')
        }
        saleLineById.set(line.lineId, { sale, line })
      }
      if (line.lotAllocations === undefined) continue
      if (!Array.isArray(line.lotAllocations)) {
        return invalidReference('تخصيص دفعات أحد سطور البيع غير صالح')
      }
      let allocated = 0
      const seenLots = new Set<string>()
      for (const rawAllocation of line.lotAllocations) {
        if (!rawAllocation || typeof rawAllocation !== 'object' || Array.isArray(rawAllocation)) {
          return invalidReference('يحتوي تخصيص دفعة بيع على سجل غير صالح')
        }
        const allocation = rawAllocation as Record<string, unknown>
        const purchaseId = allocation.purchaseId
        const purchaseLineId = allocation.purchaseLineId
        const quantity = allocation.quantity
        const lot = typeof purchaseLineId === 'string' ? purchaseLineById.get(purchaseLineId) : undefined
        const key = String(purchaseId) + ':' + String(purchaseLineId)
        if (!lot || lot.purchase.id !== purchaseId || lot.purchase.storeId !== sale.storeId ||
            lot.line.productId !== line.productId || lot.line.variantId !== line.variantId ||
            !Number.isSafeInteger(quantity) || (quantity as number) <= 0 || seenLots.has(key)) {
          return invalidReference('يرتبط تخصيص دفعة بيع بفاتورة أو صنف أو متغير غير صحيح')
        }
        seenLots.add(key)
        allocated += quantity as number
        if (!Number.isSafeInteger(allocated)) {
          return invalidReference('إجمالي كميات دفعات البيع يتجاوز الحد الحسابي الآمن')
        }
      }
      if (!Number.isSafeInteger(line.quantity) || (line.quantity as number) <= 0 || allocated > (line.quantity as number)) {
        return invalidReference('تتجاوز كميات دفعات الشراء كمية سطر البيع')
      }
    }
  }
  const returnedLotQuantities = new Map<string, number>()
  for (const returned of rows.saleReturns) {
    if (!Array.isArray(returned.lines)) continue
    for (const rawLine of returned.lines) {
      if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) continue
      const line = rawLine as Record<string, unknown>
      if (line.lotAllocations === undefined) continue
      if (!Array.isArray(line.lotAllocations)) {
        return invalidReference('تخصيص دفعات أحد مرتجعات البيع غير صالح')
      }
      const original = typeof line.saleLineId === 'string' ? saleLineById.get(line.saleLineId) : undefined
      if (!original || original.sale.id !== returned.saleId || original.sale.storeId !== returned.storeId ||
          original.line.productId !== line.productId || original.line.variantId !== line.variantId) {
        return invalidReference('يرتبط مرتجع البيع بسطر بيع غير مطابق')
      }
      const originalAllocations = Array.isArray(original.line.lotAllocations)
        ? original.line.lotAllocations as Array<Record<string, unknown>>
        : []
      const originalByLot = new Map(originalAllocations.map((item) => [
        String(item.purchaseId) + ':' + String(item.purchaseLineId),
        Number(item.quantity),
      ]))
      let allocated = 0
      for (const rawAllocation of line.lotAllocations) {
        if (!rawAllocation || typeof rawAllocation !== 'object' || Array.isArray(rawAllocation)) {
          return invalidReference('يحتوي تخصيص دفعة مرتجع على سجل غير صالح')
        }
        const allocation = rawAllocation as Record<string, unknown>
        const key = String(allocation.purchaseId) + ':' + String(allocation.purchaseLineId)
        const quantity = allocation.quantity
        const available = originalByLot.get(key)
        if (available === undefined || !Number.isSafeInteger(quantity) || (quantity as number) <= 0) {
          return invalidReference('يعيد مرتجع البيع كمية من دفعة لم تُخصص في الفاتورة الأصلية')
        }
        const cumulativeKey = String(line.saleLineId) + ':' + key
        const cumulative = (returnedLotQuantities.get(cumulativeKey) ?? 0) + (quantity as number)
        if (!Number.isSafeInteger(cumulative) || cumulative > available) {
          return invalidReference('تتجاوز مرتجعات البيع كمية الدفعة المخصصة في الفاتورة الأصلية')
        }
        returnedLotQuantities.set(cumulativeKey, cumulative)
        allocated += quantity as number
      }
      if (!Number.isSafeInteger(line.quantity) || (line.quantity as number) <= 0 || allocated > (line.quantity as number)) {
        return invalidReference('تتجاوز دفعات مرتجع البيع كمية المرتجع')
      }
    }
  }
  // Reconcile total consumption of every dated purchase lot across the whole backup.
  // This catches individually valid allocations whose combined quantity exceeds the lot.
  const soldByPurchaseLine = new Map<string, number>()
  for (const sale of rows.sales) {
    if (sale.status !== 'confirmed' || !Array.isArray(sale.lines)) continue
    for (const rawLine of sale.lines) {
      if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) continue
      const line = rawLine as Record<string, unknown>
      if (!Array.isArray(line.lotAllocations)) continue
      for (const rawAllocation of line.lotAllocations) {
        if (!rawAllocation || typeof rawAllocation !== 'object' || Array.isArray(rawAllocation)) continue
        const allocation = rawAllocation as Record<string, unknown>
        const id = String(allocation.purchaseLineId)
        const total = (soldByPurchaseLine.get(id) ?? 0) + Number(allocation.quantity)
        if (!Number.isSafeInteger(total)) {
          return invalidReference('إجمالي الكميات المباعة من إحدى دفعات الشراء يتجاوز الحد الحسابي الآمن')
        }
        soldByPurchaseLine.set(id, total)
      }
    }
  }
  const customerReturnedByPurchaseLine = new Map<string, number>()
  for (const returned of rows.saleReturns) {
    if (!Array.isArray(returned.lines)) continue
    for (const rawLine of returned.lines) {
      if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) continue
      const line = rawLine as Record<string, unknown>
      if (!Array.isArray(line.lotAllocations)) continue
      for (const rawAllocation of line.lotAllocations) {
        if (!rawAllocation || typeof rawAllocation !== 'object' || Array.isArray(rawAllocation)) continue
        const allocation = rawAllocation as Record<string, unknown>
        const id = String(allocation.purchaseLineId)
        const total = (customerReturnedByPurchaseLine.get(id) ?? 0) + Number(allocation.quantity)
        if (!Number.isSafeInteger(total)) {
          return invalidReference('إجمالي مرتجعات دفعة الشراء يتجاوز الحد الحسابي الآمن')
        }
        customerReturnedByPurchaseLine.set(id, total)
      }
    }
  }
  const supplierReturnedByPurchaseLine = new Map<string, number>()
  for (const returned of rows.purchaseReturns) {
    if (!Array.isArray(returned.lines)) continue
    for (const rawLine of returned.lines) {
      if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) continue
      const line = rawLine as Record<string, unknown>
      if (typeof line.purchaseLineId !== 'string') continue
      const total = (supplierReturnedByPurchaseLine.get(line.purchaseLineId) ?? 0) + Number(line.quantity)
      if (!Number.isSafeInteger(total)) {
        return invalidReference('إجمالي مرتجعات المورد من إحدى الدفعات يتجاوز الحد الحسابي الآمن')
      }
      supplierReturnedByPurchaseLine.set(line.purchaseLineId, total)
    }
  }
  for (const [purchaseLineId, reference] of purchaseLineById) {
    const purchased = reference.line.quantity
    const sold = soldByPurchaseLine.get(purchaseLineId) ?? 0
    const customerReturned = customerReturnedByPurchaseLine.get(purchaseLineId) ?? 0
    const supplierReturned = supplierReturnedByPurchaseLine.get(purchaseLineId) ?? 0
    if (!Number.isSafeInteger(purchased) || (purchased as number) <= 0 ||
        !Number.isSafeInteger(sold) || !Number.isSafeInteger(customerReturned) ||
        !Number.isSafeInteger(supplierReturned) || customerReturned > sold ||
        supplierReturned > (purchased as number) ||
        sold - customerReturned > (purchased as number) - supplierReturned) {
      return invalidReference('تتجاوز حركة البيع والمرتجعات الكمية المسجلة في إحدى دفعات الشراء')
    }
    if (reference.purchase.status === 'cancelled' && sold > 0) {
      return invalidReference('تحتوي النسخة على بيع مرتبط بفاتورة شراء ملغاة')
    }
  }
  for (const debt of rows.debts) {
    const partyTable = debt.partyType === 'customer' ? 'customers' : debt.partyType === 'supplier' ? 'suppliers' : ''
    const sourceTable = debt.partyType === 'customer' ? 'sales' : debt.partyType === 'supplier' ? 'purchases' : ''
    if (!partyTable || !sourceTable ||
        !sameStoreReference(partyTable, debt.partyId, debt.storeId) ||
        !sameStoreReference(sourceTable, debt.referenceId, debt.storeId)) {
      return invalidReference('تحتوي النسخة على دين مرتبط بحساب أو فاتورة غير صحيحة')
    }
  }
  for (const payment of rows.payments) {
    const partyTable = payment.partyType === 'customer' ? 'customers' : payment.partyType === 'supplier' ? 'suppliers' : ''
    if (!partyTable || !sameStoreReference(partyTable, payment.partyId, payment.storeId) ||
        !Number.isSafeInteger(payment.amount) || (payment.amount as number) <= 0) {
      return invalidReference('تحتوي النسخة على تسديد مرتبط بحساب غير موجود أو تابع لمحل آخر أو بمبلغ غير صالح')
    }
  }
  for (const debt of rows.debts) {
    if (!Number.isSafeInteger(debt.originalAmount) || (debt.originalAmount as number) <= 0 ||
        !Number.isSafeInteger(debt.remainingAmount) || (debt.remainingAmount as number) < 0 ||
        (debt.remainingAmount as number) > (debt.originalAmount as number) ||
        debt.settled !== ((debt.remainingAmount as number) === 0)) {
      return invalidReference('تحتوي النسخة على رصيد دين غير متطابق أو غير صالح')
    }
  }
  const allocatedByPayment = new Map<string, number>()
  const allocationPairs = new Set<string>()
  for (const allocation of rows.paymentAllocations) {
    const payment = byId('payments', allocation.paymentId)
    const debt = byId('debts', allocation.debtId)
    const pair = `${String(allocation.paymentId)}:${String(allocation.debtId)}`
    if (!payment || !debt || payment.storeId !== allocation.storeId || debt.storeId !== allocation.storeId ||
        payment.partyType !== debt.partyType || payment.partyId !== debt.partyId ||
        !Number.isSafeInteger(allocation.amount) || (allocation.amount as number) <= 0 ||
        !Number.isSafeInteger(allocation.allocationOrder) || (allocation.allocationOrder as number) < 0 ||
        allocationPairs.has(pair)) {
      return invalidReference('تحتوي النسخة على توزيع تسديد غير صالح أو مرتبط بدين حساب آخر')
    }
    allocationPairs.add(pair)
    const total = (allocatedByPayment.get(allocation.paymentId as string) ?? 0) + (allocation.amount as number)
    if (!Number.isSafeInteger(total)) return invalidReference('إجمالي توزيعات التسديد يتجاوز الحد الحسابي الآمن')
    allocatedByPayment.set(allocation.paymentId as string, total)
  }
  for (const payment of rows.payments) {
    if (allocatedByPayment.get(payment.id as string) !== payment.amount) {
      return invalidReference('مبلغ إيصال التسديد لا يطابق مجموع توزيعاته على الديون')
    }
  }
  for (const returned of rows.saleReturns) {
    if (!sameStoreReference('sales', returned.saleId, returned.storeId) ||
        !Array.isArray(returned.lines) || returned.lines.some((line) =>
          !line || typeof line !== 'object' || !sameStoreReference('products', (line as Record<string, unknown>).productId, returned.storeId) ||
          ((line as Record<string, unknown>).variantId !== undefined && !sameStoreReference('productVariants', (line as Record<string, unknown>).variantId, returned.storeId))
        )) return invalidReference('تحتوي النسخة على مرتجع بيع مرتبط بفاتورة أو صنف غير موجود')
  }
  for (const returned of rows.purchaseReturns) {
    const purchase = byId('purchases', returned.purchaseId)
    if (!purchase || purchase.storeId !== returned.storeId || !Array.isArray(returned.lines) ||
        returned.lines.some((rawLine) => {
          if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) return true
          const line = rawLine as Record<string, unknown>
          if (!sameStoreReference('products', line.productId, returned.storeId)) return true
          if (line.purchaseLineId === undefined) return false
          const sourceLine = typeof line.purchaseLineId === 'string'
            ? purchaseLineById.get(line.purchaseLineId)
            : undefined
          return !sourceLine || sourceLine.purchase.id !== returned.purchaseId ||
            sourceLine.purchase.storeId !== returned.storeId ||
            sourceLine.line.productId !== line.productId ||
            sourceLine.line.variantId !== line.variantId ||
            !Number.isSafeInteger(line.quantity) || (line.quantity as number) <= 0
        })) {
      return invalidReference('تحتوي النسخة على مرتجع شراء مرتبط بفاتورة أو سطر دفعة أو صنف غير موجود')
    }
  }
  for (const table of ['damages', 'stockMovements', 'stockCounts'] as const) {
    for (const item of rows[table]) {
      if (!sameStoreReference('products', item.productId, item.storeId)) {
        return invalidReference(`يحتوي جدول ${table} على حركة مرتبطة بصنف غير موجود أو تابع لمحل آخر`)
      }
    }
  }
  for (const cart of rows.suspendedCarts) {
    if (!Array.isArray(cart.lines) || cart.lines.some((line) =>
      !line || typeof line !== 'object' || !sameStoreReference('products', (line as Record<string, unknown>).productId, cart.storeId)
    )) return invalidReference('تحتوي النسخة على سلة معلقة مرتبطة بصنف غير موجود')
  }

  const operationTargets: Record<string, string> = {
    opening: 'cashAccounts',
    sale: 'sales',
    purchase: 'purchases',
    customer_payment: 'payments',
    supplier_payment: 'payments',
    expense: 'expenses',
    withdrawal: 'cashMovements',
    sale_return: 'saleReturns',
    purchase_return: 'purchaseReturns',
    damage: 'damages',
    stock_count: 'stockCounts',
    sale_cancel: 'sales',
    purchase_cancel: 'purchases',
  }
  for (const operation of rows.operations) {
    const target = operationTargets[String(operation.operation)]
    if (!target || !sameStoreReference(target, operation.referenceId, operation.storeId)) {
      return invalidReference('يحتوي سجل العمليات على مرجع غير موجود أو تابع لمحل آخر')
    }
  }

  const cashAccountStores = new Set<string>()
  for (const account of rows.cashAccounts) {
    if (cashAccountStores.has(account.storeId as string)) {
      return invalidReference('تحتوي النسخة على أكثر من حساب صندوق للمحل الواحد')
    }
    cashAccountStores.add(account.storeId as string)
  }

  const cashTargets: Record<string, string> = {
    opening: 'cashAccounts',
    sale: 'sales',
    purchase: 'purchases',
    customer_payment: 'payments',
    supplier_payment: 'payments',
    expense: 'expenses',
    withdrawal: 'cashAccounts',
    sale_return: 'saleReturns',
    purchase_return: 'purchaseReturns',
    sale_cancel: 'sales',
    purchase_cancel: 'purchases',
    damage: 'damages',
    stock_count: 'stockCounts',
  }
  for (const movement of rows.cashMovements) {
    const target = cashTargets[String(movement.type)]
    if (!target || !sameStoreReference(target, movement.referenceId, movement.storeId)) {
      return invalidReference('تحتوي حركة الصندوق على مرجع غير موجود أو تابع لمحل آخر')
    }
  }

  const stockTargets: Record<string, string> = {
    opening: 'products',
    purchase: 'purchases',
    sale: 'sales',
    sale_return: 'saleReturns',
    purchase_return: 'purchaseReturns',
    damage: 'damages',
    count: 'stockCounts',
    sale_cancel: 'sales',
    purchase_cancel: 'purchases',
  }
  for (const movement of rows.stockMovements) {
    const target = stockTargets[String(movement.type)]
    if (!target || !sameStoreReference(target, movement.referenceId, movement.storeId)) {
      return invalidReference('تحتوي حركة المخزون على مرجع غير موجود أو تابع لمحل آخر')
    }
  }

  const auditTargets: Record<string, string> = {
    sale_cancel: 'sales',
    purchase_cancel: 'purchases',
    sale_return: 'saleReturns',
    purchase_return: 'purchaseReturns',
    damage: 'damages',
    stock_count: 'stockCounts',
  }
  for (const audit of rows.audits) {
    const target = auditTargets[String(audit.action)]
    if (!target || !sameStoreReference(target, audit.referenceId, audit.storeId)) {
      return invalidReference('يحتوي سجل التدقيق على مرجع غير موجود أو تابع لمحل آخر')
    }
  }

  // Validate lot allocations recorded by damage and negative stock counts.
  for (const [tableName, events] of [['damages', rows.damages], ['stockCounts', rows.stockCounts]] as const) {
    for (const event of events) {
      const allocations = event.lotAllocations
      if (allocations === undefined) continue
      if (!Array.isArray(allocations)) return invalidReference('تخصيص دفعات التلف أو الجرد غير صالح')
      if (tableName === 'stockCounts' && Number(event.difference) >= 0 && allocations.length > 0) {
        return invalidReference('لا يجوز ربط زيادة الجرد بدفعات شراء سابقة')
      }
      let allocated = 0
      const seen = new Set<string>()
      for (const raw of allocations) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalidReference('يحتوي تخصيص دفعة التلف أو الجرد على سجل غير صالح')
        const allocation = raw as Record<string, unknown>
        const lot = typeof allocation.purchaseLineId === 'string' ? purchaseLineById.get(allocation.purchaseLineId) : undefined
        const key = String(allocation.purchaseId) + ':' + String(allocation.purchaseLineId)
        if (!lot || lot.purchase.id !== allocation.purchaseId || lot.purchase.storeId !== event.storeId ||
            lot.line.productId !== event.productId || lot.line.variantId !== event.variantId ||
            !Number.isSafeInteger(allocation.quantity) || (allocation.quantity as number) <= 0 || seen.has(key)) {
          return invalidReference('يرتبط تخصيص دفعة التلف أو الجرد بفاتورة أو صنف أو متغير غير صحيح')
        }
        seen.add(key)
        allocated += allocation.quantity as number
        if (!Number.isSafeInteger(allocated)) return invalidReference('إجمالي تخصيص دفعات التلف أو الجرد يتجاوز الحد الآمن')
      }
      const maximum = tableName === 'damages' ? Number(event.quantity) : Math.max(0, -Number(event.difference))
      if (!Number.isSafeInteger(maximum) || allocated > maximum) {
        return invalidReference('تتجاوز دفعات التلف أو الجرد كمية الحركة المسجلة')
      }
    }
  }

  return { valid: true, message: 'النسخة صالحة للاستيراد', payload: { ...(record as BackupPayload), schemaVersion: SCHEMA_VERSION, tables: normalizedTables } }
}

export async function importBackup(payload: BackupPayload): Promise<number> {
  const validation = validateBackup(payload)
  if (!validation.valid) throw new Error(validation.message)

  await db.transaction('rw', [
    db.stores,
    db.products,
    db.productVariants,
    db.customers,
    db.suppliers,
    db.sales,
    db.purchases,
    db.debts,
    db.payments,
    db.paymentAllocations,
    db.cashAccounts,
    db.cashMovements,
    db.expenses,
    db.operations,
    db.saleReturns,
    db.purchaseReturns,
    db.damages,
    db.audits,
    db.suspendedCarts,
    db.stockMovements,
    db.stockCounts,
    db.dayCloses,
  ], async () => {
    for (const name of tableNames) {
      const table = (db as unknown as Record<string, { clear: () => Promise<void>; bulkPut: (rows: unknown[]) => Promise<unknown> }>)[name]
      await table.clear()
      await table.bulkPut(payload.tables[name])
    }
  })
  return tableNames.reduce((sum, name) => sum + payload.tables[name].length, 0)
}
