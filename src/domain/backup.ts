import { db } from '../data/db'
import { DEBT_NOTE_MAX_LENGTH, hasInvalidDebtNoteControls } from './debtNote'

const SCHEMA_VERSION = 3

export interface BackupPayload {
  app: 'daftar-al-mahall'
  schemaVersion: number
  exportedAt: string
  tables: Record<string, unknown[]>
}

const tableNames = [
  'stores',
  'products',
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
  'employees',
  'employeePayTerms',
  'employeeWorkEntries',
  'employeeLedgerEntries',
] as const

const isValidDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
  new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value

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
  let record = value as Partial<BackupPayload>
  if (record.app !== 'daftar-al-mahall') return { valid: false, message: 'الملف ليس نسخة من دفتر المحل الذكي' }
  if (record.schemaVersion !== 2 && record.schemaVersion !== SCHEMA_VERSION) return { valid: false, message: 'إصدار بنية النسخة غير مدعوم' }
  if (typeof record.exportedAt !== 'string' || !Number.isFinite(Date.parse(record.exportedAt))) {
    return { valid: false, message: 'تاريخ إنشاء النسخة غير صالح' }
  }
  if (!record.tables || typeof record.tables !== 'object' || Array.isArray(record.tables)) {
    return { valid: false, message: 'لا يحتوي الملف على بيانات الجداول' }
  }
  const tables = record.tables as Record<string, unknown[]>
  if (record.schemaVersion === 2) {
    for (const name of ['employees','employeePayTerms','employeeWorkEntries','employeeLedgerEntries']) {
      if (tables[name] === undefined) tables[name] = []
    }
  }
  if (record.schemaVersion === 2) {
    record = { ...record, schemaVersion: SCHEMA_VERSION }
  }
  for (const name of tableNames) {
    const rows = tables[name]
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
  if (tables.stores.length === 0) {
    return { valid: false, message: 'النسخة لا تحتوي على أي محل؛ رُفض الاستيراد لحماية البيانات الحالية' }
  }
  // Validate foreign keys and store ownership before the import transaction can clear live data.
  const rows = record.tables as unknown as Record<string, Array<Record<string, unknown>>>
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

  // Employee data is a separate ledger domain; validate every cross-table link and
  // preserve append-only ledger references before any restore transaction can clear data.
  for (const term of rows.employeePayTerms) {
    const employee = byId('employees', term.employeeId)
    if (!employee || employee.storeId !== term.storeId ||
        !Number.isSafeInteger(term.amountYer) || (term.amountYer as number) <= 0 ||
        !Number.isSafeInteger(term.standardUnitsPerPeriod) || (term.standardUnitsPerPeriod as number) <= 0 ||
        !['daily', 'weekly', 'monthly'].includes(String(term.frequency)) ||
        !['day', 'shift', 'hour'].includes(String(term.workUnit)) ||
        typeof term.effectiveFrom !== 'string' ||
        (term.effectiveTo !== undefined && (typeof term.effectiveTo !== 'string' || term.effectiveTo < term.effectiveFrom))) {
      return invalidReference('تحتوي النسخة على اتفاق أجر مرتبط بموظف غير موجود أو ببيانات غير صالحة')
    }
  }
  for (const work of rows.employeeWorkEntries) {
    const employee = byId('employees', work.employeeId)
    const term = byId('employeePayTerms', work.payTermId)
    if (!employee || !term || employee.storeId !== work.storeId || term.storeId !== work.storeId ||
        term.employeeId !== work.employeeId || !['draft', 'approved', 'reversed'].includes(String(work.status)) ||
        !Number.isSafeInteger(work.quantity) || (work.quantity as number) <= 0 ||
        typeof work.workDate !== 'string' || work.workDate < String(term.effectiveFrom) ||
        (term.effectiveTo !== undefined && work.workDate > String(term.effectiveTo))) {
      return invalidReference('تحتوي النسخة على سجل دوام مرتبط بموظف أو اتفاق أجر غير صالح')
    }
    if (work.reversedByEntryId !== undefined &&
        !rows.employeeLedgerEntries.some(entry => entry.id === work.reversedByEntryId &&
          entry.storeId === work.storeId && entry.employeeId === work.employeeId &&
          entry.movementType === 'reversal')) {
      return invalidReference('يحتوي سجل الدوام على مرجع عكس غير موجود أو تابع لموظف آخر')
    }
  }
  const reversedEmployeeEntries = new Set<string>()
  for (const entry of rows.employeeLedgerEntries) {
    const employee = byId('employees', entry.employeeId)
    const work = entry.workEntryId === undefined ? undefined : byId('employeeWorkEntries', entry.workEntryId)
    const original = entry.reversalOfId === undefined ? undefined : byId('employeeLedgerEntries', entry.reversalOfId)
    const movementType = String(entry.movementType)
    if (!employee || employee.storeId !== entry.storeId ||
        !['wage_accrual', 'bonus_accrual', 'advance_issued', 'payment', 'deduction', 'advance_recovery', 'advance_repayment', 'reversal'].includes(movementType) ||
        !Number.isSafeInteger(entry.amountYer) || (entry.amountYer as number) <= 0 ||
        !Number.isSafeInteger(entry.payableDelta) || !Number.isSafeInteger(entry.advanceBalanceDelta) ||
        typeof entry.dateKey !== 'string' || typeof entry.description !== 'string' || !entry.description.trim() ||
        (work && (work.storeId !== entry.storeId || work.employeeId !== entry.employeeId)) ||
        (entry.workEntryId !== undefined && !work)) {
      return invalidReference('تحتوي النسخة على حركة موظف مرتبطة بموظف أو دوام غير صالح')
    }
    if (movementType === 'reversal') {
      if (!original || original.storeId !== entry.storeId || original.employeeId !== entry.employeeId ||
          original.movementType === 'reversal' || entry.amountYer !== original.amountYer ||
          entry.payableDelta !== -(original.payableDelta as number) ||
          entry.advanceBalanceDelta !== -(original.advanceBalanceDelta as number) ||
          typeof entry.reason !== 'string' || !entry.reason.trim() || reversedEmployeeEntries.has(String(entry.reversalOfId))) {
        return invalidReference('تحتوي النسخة على عكس حركة موظف غير صالح أو مكرر')
      }
      reversedEmployeeEntries.add(String(entry.reversalOfId))
    } else if (entry.reversalOfId !== undefined) {
      return invalidReference('تحتوي النسخة على مرجع عكس في حركة موظف ليست عكساً')
    }
    if (movementType === 'wage_accrual' || movementType === 'bonus_accrual') {
      if (entry.payableDelta !== entry.amountYer || entry.advanceBalanceDelta !== 0) return invalidReference('أثر استحقاق الموظف المالي غير متطابق')
    } else if (movementType === 'advance_issued') {
      if (entry.payableDelta !== 0 || entry.advanceBalanceDelta !== entry.amountYer) return invalidReference('أثر صرف السلفة غير متطابق')
    } else if (movementType === 'payment' || movementType === 'deduction') {
      if (entry.payableDelta !== -(entry.amountYer as number) || entry.advanceBalanceDelta !== 0) return invalidReference('أثر دفعة أو خصم الموظف غير متطابق')
    } else if (movementType === 'advance_repayment') {
      if (entry.payableDelta !== 0 || entry.advanceBalanceDelta !== -(entry.amountYer as number)) return invalidReference('أثر إعادة سداد السلفة غير متطابق')
    } else if (movementType === 'advance_recovery') {
      if (entry.payableDelta !== -(entry.amountYer as number) || entry.advanceBalanceDelta !== -(entry.amountYer as number)) return invalidReference('أثر استقطاع السلفة غير متطابق')
    }
  }
  for (const work of rows.employeeWorkEntries) {
    if (work.status === 'approved' && !rows.employeeLedgerEntries.some(entry =>
      entry.storeId === work.storeId && entry.employeeId === work.employeeId &&
      entry.workEntryId === work.id && entry.movementType === 'wage_accrual')) {
      return invalidReference('سجل دوام معتمد لا يحتوي على استحقاق أجر مرتبط به')
    }
  }
  for (const sale of rows.sales) {
    if (sale.customerId !== undefined && !sameStoreReference('customers', sale.customerId, sale.storeId)) {
      return invalidReference('تحتوي النسخة على فاتورة بيع مرتبطة بعميل غير موجود أو تابع لمحل آخر')
    }
    if (!Array.isArray(sale.lines) || sale.lines.some((line) =>
      !line || typeof line !== 'object' || !sameStoreReference('products', (line as Record<string, unknown>).productId, sale.storeId)
    )) return invalidReference('تحتوي النسخة على فاتورة بيع مرتبطة بصنف غير موجود أو تابع لمحل آخر')
  }
  for (const purchase of rows.purchases) {
    if (purchase.supplierId !== undefined && !sameStoreReference('suppliers', purchase.supplierId, purchase.storeId)) {
      return invalidReference('تحتوي النسخة على فاتورة شراء مرتبطة بمورد غير موجود أو تابع لمحل آخر')
    }
    if (!Array.isArray(purchase.lines) || purchase.lines.some((line) =>
      !line || typeof line !== 'object' || !sameStoreReference('products', (line as Record<string, unknown>).productId, purchase.storeId)
    )) return invalidReference('تحتوي النسخة على فاتورة شراء مرتبطة بصنف غير موجود أو تابع لمحل آخر')
  }
  for (const debt of rows.debts) {
    const partyTable = debt.partyType === 'customer' ? 'customers' : debt.partyType === 'supplier' ? 'suppliers' : ''
    const sourceTable = debt.partyType === 'customer' ? 'sales' : debt.partyType === 'supplier' ? 'purchases' : ''
    if (!partyTable || !sourceTable ||
        !sameStoreReference(partyTable, debt.partyId, debt.storeId) ||
        (debt.referenceId !== debt.storeId && !sameStoreReference(sourceTable, debt.referenceId, debt.storeId))) {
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
    if (debt.note != null && (typeof debt.note !== 'string' || debt.note.length > DEBT_NOTE_MAX_LENGTH || hasInvalidDebtNoteControls(debt.note))) return invalidReference('ملاحظة الدين في النسخة غير صالحة')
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
          !line || typeof line !== 'object' || !sameStoreReference('products', (line as Record<string, unknown>).productId, returned.storeId)
        )) return invalidReference('تحتوي النسخة على مرتجع بيع مرتبط بفاتورة أو صنف غير موجود')
  }
  for (const returned of rows.purchaseReturns) {
    if (!sameStoreReference('purchases', returned.purchaseId, returned.storeId) ||
        !Array.isArray(returned.lines) || returned.lines.some((line) =>
          !line || typeof line !== 'object' || !sameStoreReference('products', (line as Record<string, unknown>).productId, returned.storeId)
        )) return invalidReference('تحتوي النسخة على مرتجع شراء مرتبط بفاتورة أو صنف غير موجود')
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
    const openingDebt = operation.operation === 'opening' && rows.debts.some(debt => debt.id === operation.referenceId && debt.storeId === operation.storeId && debt.referenceId === debt.storeId)
    if (!openingDebt && (!target || !sameStoreReference(target, operation.referenceId, operation.storeId))) {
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


  const workEntryIds = new Set(rows.employeeWorkEntries.map(item => item.id))
  const employeeById = new Map(rows.employees.map(item => [String(item.id), item]))
  for (const employee of rows.employees) {
    if (typeof employee.fullName !== 'string' || !employee.fullName.trim() ||
        !['active','inactive'].includes(String(employee.status))) {
      return invalidReference('تحتوي النسخة على ملف موظف غير صالح')
    }
  }
  for (const term of rows.employeePayTerms) {
    const employee = employeeById.get(String(term.employeeId))
    if (!employee || employee.storeId !== term.storeId ||
        !['daily','weekly','monthly'].includes(String(term.frequency)) ||
        !['day','shift','hour'].includes(String(term.workUnit)) ||
        !Number.isSafeInteger(term.amountYer) || (term.amountYer as number) <= 0 ||
        !Number.isSafeInteger(term.standardUnitsPerPeriod) || (term.standardUnitsPerPeriod as number) <= 0 ||
        (term.frequency === 'daily' && term.standardUnitsPerPeriod !== 1) ||
         !isValidDate(term.effectiveFrom) ||
        (term.effectiveTo !== undefined && (!isValidDate(term.effectiveTo) || term.effectiveTo < term.effectiveFrom))) {
      return invalidReference('اتفاق أجر غير صالح أو مرتبط بموظف من محل آخر')
    }
  }
  for (const entry of rows.employeeWorkEntries) {
    const employee = employeeById.get(String(entry.employeeId))
    const term = rows.employeePayTerms.find(item => item.id === entry.payTermId)
    if (!employee || employee.storeId !== entry.storeId || !term ||
        term.storeId !== entry.storeId || term.employeeId !== entry.employeeId ||
        term.workUnit !== entry.workUnit || !isValidDate(entry.workDate) || entry.workDate < String(term.effectiveFrom) || (term.effectiveTo !== undefined && entry.workDate > String(term.effectiveTo)) ||
        !Number.isSafeInteger(entry.quantity) || (entry.quantity as number) <= 0 ||
        !['draft','approved','reversed'].includes(String(entry.status))) {
      return invalidReference('سجل عمل غير صالح أو مرتبط باتفاق/موظف من محل آخر')
    }
  }
  const reversedEntryIds = new Set<string>()
  for (const entry of rows.employeeLedgerEntries) {
    const employee = employeeById.get(String(entry.employeeId))
    const original = entry.reversalOfId ? rows.employeeLedgerEntries.find(item => item.id === entry.reversalOfId) : undefined
    const related = entry.relatedEntryId ? rows.employeeLedgerEntries.find(item => item.id === entry.relatedEntryId) : undefined
    if (!employee || employee.storeId !== entry.storeId ||
        !Number.isSafeInteger(entry.amountYer) || (entry.amountYer as number) <= 0 ||
        !Number.isSafeInteger(entry.payableDelta) || !Number.isSafeInteger(entry.advanceBalanceDelta) || !isValidDate(entry.dateKey) ||
        !['wage_accrual','bonus_accrual','advance_issued','payment','deduction','advance_recovery','advance_repayment','reversal'].includes(String(entry.movementType)) ||
        (entry.workEntryId && !workEntryIds.has(String(entry.workEntryId))) ||
        (entry.reversalOfId && (!original || original.storeId !== entry.storeId || original.employeeId !== entry.employeeId)) ||
        (entry.relatedEntryId && (!related || related.storeId !== entry.storeId || related.employeeId !== entry.employeeId)) ||
        (entry.movementType === 'reversal' && (!original || original.movementType === 'reversal' || typeof entry.reason !== 'string' || !entry.reason.trim() ||
          entry.amountYer !== original.amountYer || entry.payableDelta !== -(original.payableDelta as number) ||
          entry.advanceBalanceDelta !== -(original.advanceBalanceDelta as number) || reversedEntryIds.has(String(original.id)))) ||
        (entry.movementType !== 'reversal' && entry.reversalOfId !== undefined)) {
      return invalidReference('حركة موظف غير صالحة أو عكس غير مطابق للأصل أو مرتبط بسجل من محل آخر')
    }
    if (entry.reversalOfId) reversedEntryIds.add(String(entry.reversalOfId))
    if (entry.workEntryId) {
      const workEntry = rows.employeeWorkEntries.find(item => item.id === entry.workEntryId)
      if (!workEntry || workEntry.storeId !== entry.storeId || workEntry.employeeId !== entry.employeeId ||
          entry.movementType !== 'wage_accrual') {
        return invalidReference('استحقاق الأجر مرتبط بسجل عمل لموظف آخر أو بنوع حركة غير صالح')
      }
    }
    const expected = entry.movementType === 'wage_accrual' || entry.movementType === 'bonus_accrual'
      ? [entry.amountYer, 0]
      : entry.movementType === 'advance_issued' ? [0, entry.amountYer]
      : entry.movementType === 'payment' || entry.movementType === 'deduction' ? [-(entry.amountYer as number), 0]
      : entry.movementType === 'advance_repayment' ? [0, -(entry.amountYer as number)]
      : entry.movementType === 'advance_recovery' ? [-(entry.amountYer as number), -(entry.amountYer as number)]
      : null
    if (expected && (entry.payableDelta !== expected[0] || entry.advanceBalanceDelta !== expected[1])) {
      return invalidReference('أثر حركة الموظف لا يطابق نوعها ومبلغها')
    }
  }
  for (const work of rows.employeeWorkEntries) {
    if (work.status === 'approved' && !rows.employeeLedgerEntries.some(item => item.workEntryId === work.id && item.movementType === 'wage_accrual')) {
      return invalidReference('سجل عمل معتمد دون حركة استحقاق مرتبطة به')
    }
  }

  return { valid: true, message: 'النسخة صالحة للاستيراد', payload: record as BackupPayload }
}

export async function importBackup(payload: BackupPayload): Promise<number> {
  const validation = validateBackup(payload)
  if (!validation.valid) throw new Error(validation.message)

  await db.transaction('rw', [
    db.stores,
    db.products,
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
    db.employees,
    db.employeePayTerms,
    db.employeeWorkEntries,
    db.employeeLedgerEntries,
  ], async () => {
    for (const name of tableNames) {
      const table = (db as unknown as Record<string, { clear: () => Promise<void>; bulkPut: (rows: unknown[]) => Promise<unknown> }>)[name]
      await table.clear()
      await table.bulkPut(payload.tables[name])
    }
  })
  return tableNames.reduce((sum, name) => sum + payload.tables[name].length, 0)
}
