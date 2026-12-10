import { db } from '../data/db'
import type { Employee, EmployeeLedgerEntry, EmployeeMovementType, EmployeePayTerm, EmployeeWorkEntry, EmployeeWorkUnit } from './types'

const nowIso = () => new Date().toISOString()
<<<<<<< HEAD
const dateKey = () => nowIso().slice(0, 10)
const id = () => crypto.randomUUID()
const validMoney = (value: number) => Number.isSafeInteger(value) && value > 0
const validQuantity = (value: number) => Number.isSafeInteger(value) && value > 0
=======
const dateKey = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-') }
const id = () => crypto.randomUUID()
const validMoney = (value: number) => Number.isSafeInteger(value) && value > 0
const validQuantity = (value: number) => Number.isSafeInteger(value) && value > 0
const validDateKey = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09

export interface EmployeeBalance {
  earned: number
  paid: number
  deductions: number
  payable: number
  advancesIssued: number
  advancesRepaid: number
  advancesRecovered: number
  advanceBalance: number
}

<<<<<<< HEAD
=======
export function calculateEmployeeWage(term: Pick<EmployeePayTerm, 'frequency' | 'amountYer' | 'standardUnitsPerPeriod'>, quantity: number): number {
  if (!validMoney(term.amountYer) || !validQuantity(quantity) || !validQuantity(term.standardUnitsPerPeriod)) {
    throw new Error('قيمة الأجر أو كمية العمل أو الوحدات القياسية غير صالحة.')
  }
  const numerator = term.amountYer * quantity
  if (!Number.isSafeInteger(numerator)) throw new Error('قيمة احتساب الأجر تتجاوز الحد الحسابي الآمن.')
  const amount = Math.round(term.frequency === 'daily' ? numerator : numerator / term.standardUnitsPerPeriod)
  if (!validMoney(amount)) throw new Error('نتيجة احتساب الأجر غير صالحة.')
  return amount
}

export function summarizeEmployeeLedger(rows: EmployeeLedgerEntry[]): EmployeeBalance {
  const byId = new Map(rows.map(row => [row.id, row]))
  const totals: EmployeeBalance = { earned: 0, paid: 0, deductions: 0, payable: 0, advancesIssued: 0, advancesRepaid: 0, advancesRecovered: 0, advanceBalance: 0 }
  const reversed = new Set<string>()
  const add = (key: keyof EmployeeBalance, value: number) => {
    const next = totals[key] + value
    if (!Number.isSafeInteger(next)) throw new Error('إجمالي كشف الموظف تجاوز الحد الحسابي الآمن.')
    totals[key] = next
  }
  for (const row of rows) {
    let source = row
    let sign = 1
    if (row.movementType === 'reversal') {
      const original = row.reversalOfId ? byId.get(row.reversalOfId) : undefined
      if (!original || original.movementType === 'reversal' || original.storeId !== row.storeId || original.employeeId !== row.employeeId ||
          original.amountYer !== row.amountYer || row.payableDelta !== -original.payableDelta ||
          row.advanceBalanceDelta !== -original.advanceBalanceDelta || reversed.has(original.id)) {
        throw new Error('يوجد عكس غير مطابق لحركته الأصلية؛ راجع كشف الموظف.')
      }
      reversed.add(original.id)
      source = original
      sign = -1
    } else if (row.reversalOfId) {
      throw new Error('مرجع العكس موجود في حركة ليست عكساً.')
    }
    if (source.movementType === 'wage_accrual' || source.movementType === 'bonus_accrual') add('earned', sign * source.amountYer)
    if (source.movementType === 'payment') add('paid', sign * source.amountYer)
    if (source.movementType === 'deduction') add('deductions', sign * source.amountYer)
    if (source.movementType === 'advance_issued') add('advancesIssued', sign * source.amountYer)
    if (source.movementType === 'advance_repayment') add('advancesRepaid', sign * source.amountYer)
    if (source.movementType === 'advance_recovery') add('advancesRecovered', sign * source.amountYer)
    add('payable', row.payableDelta)
    add('advanceBalance', row.advanceBalanceDelta)
  }
  return totals
}

>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
export async function listEmployees(storeId: string): Promise<Employee[]> {
  return db.employees.where('storeId').equals(storeId).toArray()
}

export async function getEmployeeBalance(storeId: string, employeeId: string): Promise<EmployeeBalance> {
  const rows = await db.employeeLedgerEntries.where('[storeId+employeeId+dateKey]')
    .between([storeId, employeeId, '0000-01-01'], [storeId, employeeId, '\uffff']).toArray()
<<<<<<< HEAD
  return rows.reduce<EmployeeBalance>((sum, row) => {
    if (row.movementType === 'wage_accrual' || row.movementType === 'bonus_accrual') sum.earned += row.amountYer
    if (row.movementType === 'payment') sum.paid += row.amountYer
    if (row.movementType === 'deduction') sum.deductions += row.amountYer
    if (row.movementType === 'advance_issued') sum.advancesIssued += row.amountYer
    if (row.movementType === 'advance_repayment') sum.advancesRepaid += row.amountYer
    if (row.movementType === 'advance_recovery') sum.advancesRecovered += row.amountYer
    sum.payable += row.payableDelta
    sum.advanceBalance += row.advanceBalanceDelta
    return sum
  }, { earned: 0, paid: 0, deductions: 0, payable: 0, advancesIssued: 0, advancesRepaid: 0, advancesRecovered: 0, advanceBalance: 0 })
=======
  return summarizeEmployeeLedger(rows)
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
}

function makeLedger(input: Omit<EmployeeLedgerEntry, 'id' | 'createdAt' | 'updatedAt'>): EmployeeLedgerEntry {
  const timestamp = nowIso()
  return { ...input, id: id(), createdAt: timestamp, updatedAt: timestamp }
}

export async function createEmployee(input: { storeId: string; fullName: string; phone?: string; jobTitle?: string; startedOn?: string; notes?: string }): Promise<Employee> {
  const fullName = input.fullName.trim()
<<<<<<< HEAD
=======
  if (input.startedOn && !validDateKey(input.startedOn)) throw new Error('تاريخ بدء العمل غير صالح.')
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
  if (!fullName) throw new Error('اكتب اسم الموظف أولاً.')
  const timestamp = nowIso()
  const employee: Employee = {
    id: id(), storeId: input.storeId, fullName,
    ...(input.phone?.trim() ? { phone: input.phone.trim() } : {}),
    ...(input.jobTitle?.trim() ? { jobTitle: input.jobTitle.trim() } : {}),
    ...(input.startedOn ? { startedOn: input.startedOn } : {}),
    ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    status: 'active', createdAt: timestamp, updatedAt: timestamp,
  }
  await db.employees.add(employee)
  return employee
}

export async function setEmployeeStatus(storeId: string, employeeId: string, status: Employee['status']) {
  const employee = await db.employees.get(employeeId)
  if (!employee || employee.storeId !== storeId) throw new Error('الموظف غير موجود في هذا المحل.')
  await db.employees.update(employeeId, { status, updatedAt: nowIso() })
}

export async function createPayTerm(input: Omit<EmployeePayTerm, 'id' | 'createdAt' | 'updatedAt'>): Promise<EmployeePayTerm> {
  if (!validMoney(input.amountYer) || !validQuantity(input.standardUnitsPerPeriod)) throw new Error('قيمة الأجر وعدد الوحدات يجب أن يكونا أعداداً صحيحة موجبة.')
<<<<<<< HEAD
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)) throw new Error('حدد تاريخ بدء سريان الاتفاق.')
=======
  if (!validDateKey(input.effectiveFrom)) throw new Error('حدد تاريخ بدء سريان صحيحاً.')
  if (!['daily','weekly','monthly'].includes(input.frequency) || !['day','shift','hour'].includes(input.workUnit)) throw new Error('نوع الأجر أو وحدة العمل غير صالحة.')
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
  if (input.frequency === 'daily' && input.standardUnitsPerPeriod !== 1) throw new Error('الأجر اليومي يُحسب على وحدة واحدة لكل يوم مسجل.')
  return db.transaction('rw', db.employees, db.employeePayTerms, db.employeeWorkEntries, async () => {
    const employee = await db.employees.get(input.employeeId)
    if (!employee || employee.storeId !== input.storeId || employee.status !== 'active') throw new Error('لا يمكن إضافة اتفاق أجر لموظف غير نشط أو تابع لمحل آخر.')
    const terms = await db.employeePayTerms.where('[storeId+employeeId]').equals([input.storeId, input.employeeId]).toArray()
<<<<<<< HEAD
    if (terms.some(term => term.effectiveFrom <= input.effectiveFrom && (!term.effectiveTo || term.effectiveTo >= input.effectiveFrom))) throw new Error('تاريخ الاتفاق الجديد يتداخل مع اتفاق سابق.')
    const openTerms = terms.filter(term => !term.effectiveTo)
    for (const previous of openTerms) {
      if (input.effectiveFrom <= previous.effectiveFrom) throw new Error('تاريخ الاتفاق الجديد يجب أن يأتي بعد بداية الاتفاق السابق.')
      const previousEnd = new Date(`${input.effectiveFrom}T00:00:00Z`)
=======
    const openTerms = terms.filter(term => !term.effectiveTo)
    for (const previous of openTerms) {
      if (input.effectiveFrom <= previous.effectiveFrom) throw new Error('تاريخ الاتفاق الجديد يجب أن يأتي بعد بداية الاتفاق السابق.')
      const previousEnd = new Date(input.effectiveFrom + 'T00:00:00Z')
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
      previousEnd.setUTCDate(previousEnd.getUTCDate() - 1)
      const effectiveTo = previousEnd.toISOString().slice(0, 10)
      const laterWork = await db.employeeWorkEntries.where('payTermId').equals(previous.id).filter(entry => entry.workDate > effectiveTo).count()
      if (laterWork > 0) throw new Error('يوجد عمل مسجل بعد تاريخ نهاية الاتفاق المقترح؛ صحح سجلات العمل أولاً.')
<<<<<<< HEAD
      await db.employeePayTerms.update(previous.id, { effectiveTo, updatedAt: nowIso() })
    }
    const timestamp = nowIso()
    const term: EmployeePayTerm = { ...input, id: id(), createdAt: timestamp, updatedAt: timestamp }
=======
    }
    if (terms.some(term => term.effectiveTo && term.effectiveFrom <= input.effectiveFrom && term.effectiveTo >= input.effectiveFrom)) throw new Error('تاريخ الاتفاق الجديد يتداخل مع اتفاق سابق.')
    const timestamp = nowIso()
    const term: EmployeePayTerm = { ...input, id: id(), createdAt: timestamp, updatedAt: timestamp }
    for (const previous of openTerms) {
      const previousEnd = new Date(input.effectiveFrom + 'T00:00:00Z')
      previousEnd.setUTCDate(previousEnd.getUTCDate() - 1)
      await db.employeePayTerms.update(previous.id, { effectiveTo: previousEnd.toISOString().slice(0, 10), updatedAt: timestamp })
    }
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
    await db.employeePayTerms.add(term)
    return term
  })
}
<<<<<<< HEAD

function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export async function closePayTerm(storeId: string, termId: string, effectiveTo: string) {
  if (!isValidDateKey(effectiveTo)) throw new Error('تاريخ نهاية الاتفاق غير صالح.')
  return db.transaction('rw', db.employeePayTerms, db.employeeWorkEntries, async () => {
    const term = await db.employeePayTerms.get(termId)
    if (!term || term.storeId !== storeId || term.effectiveTo) throw new Error('اتفاق الأجر غير موجود أو منتهٍ مسبقاً.')
    if (effectiveTo < term.effectiveFrom) throw new Error('تاريخ نهاية الاتفاق يسبق تاريخ بدايته.')

    const terms = await db.employeePayTerms
      .where('[storeId+employeeId]')
      .equals([storeId, term.employeeId])
      .toArray()
    if (terms.some(candidate =>
      candidate.id !== term.id &&
      candidate.effectiveFrom <= effectiveTo &&
      (!candidate.effectiveTo || candidate.effectiveTo >= term.effectiveFrom),
    )) {
      throw new Error('تاريخ نهاية الاتفاق يتداخل مع اتفاق أجر آخر.')
    }

    const laterWork = await db.employeeWorkEntries
      .where('payTermId')
      .equals(term.id)
      .filter(entry => entry.storeId === storeId && entry.workDate > effectiveTo)
      .count()
    if (laterWork > 0) {
      throw new Error('يوجد عمل مسجل بعد تاريخ نهاية الاتفاق؛ صحح سجلات العمل أولاً.')
    }

    await db.employeePayTerms.update(termId, { effectiveTo, updatedAt: nowIso() })
  })
}

export async function recordWork(input: { storeId: string; employeeId: string; payTermId: string; workDate: string; workUnit: EmployeeWorkUnit; quantity: number; note?: string }): Promise<EmployeeWorkEntry> {
  if (!validQuantity(input.quantity) || !/^\d{4}-\d{2}-\d{2}$/.test(input.workDate)) throw new Error('أدخل تاريخاً وكمية عمل صحيحة.')
=======
export async function closePayTerm(storeId: string, termId: string, effectiveTo: string) {
  const term = await db.employeePayTerms.get(termId)
  if (!term || term.storeId !== storeId || term.effectiveTo) throw new Error('اتفاق الأجر غير موجود أو منتهٍ مسبقاً.')
  if (!validDateKey(effectiveTo) || effectiveTo < term.effectiveFrom) throw new Error('تاريخ نهاية الاتفاق غير صالح أو يسبق تاريخ بدايته.')
  const laterWork = await db.employeeWorkEntries.where('payTermId').equals(termId).filter(entry => entry.workDate > effectiveTo).count()
  if (laterWork > 0) throw new Error('لا يمكن إنهاء الاتفاق قبل تاريخ عمل مسجل عليه؛ عالج سجلات العمل أولاً.')
  await db.employeePayTerms.update(termId, { effectiveTo, updatedAt: nowIso() })
}

export async function recordWork(input: { storeId: string; employeeId: string; payTermId: string; workDate: string; workUnit: EmployeeWorkUnit; quantity: number; note?: string }): Promise<EmployeeWorkEntry> {
  if (!validQuantity(input.quantity) || !validDateKey(input.workDate)) throw new Error('أدخل تاريخاً وكمية عمل صحيحة.')
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
  const [employee, term] = await Promise.all([db.employees.get(input.employeeId), db.employeePayTerms.get(input.payTermId)])
  if (!employee || employee.storeId !== input.storeId || employee.status !== 'active') throw new Error('الموظف غير نشط أو لا يتبع هذا المحل.')
  if (!term || term.storeId !== input.storeId || term.employeeId !== employee.id || term.workUnit !== input.workUnit || input.workDate < term.effectiveFrom || (term.effectiveTo && input.workDate > term.effectiveTo)) throw new Error('اتفاق الأجر لا يطابق الموظف أو وحدة العمل أو تاريخ العمل.')
  const timestamp = nowIso()
  const entry: EmployeeWorkEntry = { id: id(), storeId: input.storeId, employeeId: input.employeeId, payTermId: input.payTermId, workDate: input.workDate, workUnit: input.workUnit, quantity: input.quantity, status: 'draft', ...(input.note?.trim() ? { note: input.note.trim() } : {}), idempotencyKey: id(), createdAt: timestamp, updatedAt: timestamp }
  await db.employeeWorkEntries.add(entry)
  return entry
}

export async function approveWork(storeId: string, workEntryId: string): Promise<EmployeeLedgerEntry> {
  return db.transaction('rw', db.employees, db.employeePayTerms, db.employeeWorkEntries, db.employeeLedgerEntries, async () => {
    const work = await db.employeeWorkEntries.get(workEntryId)
    if (!work || work.storeId !== storeId || work.status !== 'draft') throw new Error('سجل العمل غير موجود أو سبق اعتماده.')
    const employee = await db.employees.get(work.employeeId)
    const term = await db.employeePayTerms.get(work.payTermId)
<<<<<<< HEAD
    if (!employee || employee.storeId !== storeId || employee.status !== 'active' || !term || term.storeId !== storeId) throw new Error('تعذر التحقق من الموظف أو اتفاق الأجر.')
    const existing = await db.employeeLedgerEntries.where('workEntryId').equals(work.id).first()
    if (existing) throw new Error('تم إنشاء استحقاق لهذا السجل مسبقاً.')
    const raw = term.frequency === 'daily' ? term.amountYer * work.quantity : (term.amountYer * work.quantity) / term.standardUnitsPerPeriod
    const amount = Math.round(raw)
    if (!validMoney(amount) || !Number.isSafeInteger(amount)) throw new Error('نتيجة احتساب الأجر غير صالحة.')
=======
    if (!employee || employee.storeId !== storeId || employee.status !== 'active' || !term || term.storeId !== storeId || term.employeeId !== employee.id || term.workUnit !== work.workUnit || work.workDate < term.effectiveFrom || (term.effectiveTo && work.workDate > term.effectiveTo)) throw new Error('تعذر التحقق من الموظف أو اتفاق الأجر أو تاريخ سريانه.')
    const existing = await db.employeeLedgerEntries.where('workEntryId').equals(work.id).first()
    if (existing) throw new Error('تم إنشاء استحقاق لهذا السجل مسبقاً.')
    const amount = calculateEmployeeWage(term, work.quantity)
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
    const ledger = makeLedger({ storeId, employeeId: employee.id, movementType: 'wage_accrual', amountYer: amount, payableDelta: amount, advanceBalanceDelta: 0, dateKey: work.workDate, periodStart: work.workDate, periodEnd: work.workDate, workEntryId: work.id, description: 'استحقاق عمل معتمد', reason: work.note, idempotencyKey: work.idempotencyKey })
    await db.employeeLedgerEntries.add(ledger)
    await db.employeeWorkEntries.update(work.id, { status: 'approved', approvedAt: nowIso(), approvedBy: 'owner-local', updatedAt: nowIso() })
    return ledger
  })
}

<<<<<<< HEAD
export async function postEmployeeMovement(input: { storeId: string; employeeId: string; movementType: Exclude<EmployeeMovementType, 'wage_accrual' | 'reversal'>; amountYer: number; dateKey: string; description: string; reason?: string; paymentChannel?: string; idempotencyKey?: string }): Promise<EmployeeLedgerEntry> {
  if (!validMoney(input.amountYer)) throw new Error('أدخل مبلغاً صحيحاً موجباً بالريال اليمني.')
  if (!input.description.trim()) throw new Error('اكتب وصف الحركة.')
  const idempotencyKey = input.idempotencyKey?.trim() || id()
  if (idempotencyKey.length > 160) throw new Error('مفتاح الحركة أطول من الحد المسموح.')
  return db.transaction('rw', db.employees, db.employeeLedgerEntries, async () => {
    const employee = await db.employees.get(input.employeeId)
    if (!employee || employee.storeId !== input.storeId || employee.status !== 'active') throw new Error('الموظف غير نشط أو لا يتبع هذا المحل.')
    const duplicate = await db.employeeLedgerEntries.where('[storeId+idempotencyKey]').equals([input.storeId, idempotencyKey]).first()
    if (duplicate) {
      const sameRequest = duplicate.employeeId === input.employeeId &&
        duplicate.movementType === input.movementType &&
        duplicate.amountYer === input.amountYer &&
        duplicate.dateKey === input.dateKey &&
        duplicate.description === input.description.trim() &&
        duplicate.reason === (input.reason?.trim() || undefined) &&
        duplicate.paymentChannel === input.paymentChannel
      if (!sameRequest) throw new Error('مفتاح الحركة مستخدم لبيانات مختلفة.')
      return duplicate
    }
=======
export async function postEmployeeMovement(input: { storeId: string; employeeId: string; movementType: Exclude<EmployeeMovementType, 'wage_accrual' | 'reversal'>; amountYer: number; dateKey: string; description: string; reason?: string; paymentChannel?: string }): Promise<EmployeeLedgerEntry> {
  if (!['bonus_accrual','advance_issued','payment','deduction','advance_recovery','advance_repayment'].includes(input.movementType)) throw new Error('نوع حركة الموظف غير صالح.')
  if (!validMoney(input.amountYer)) throw new Error('أدخل مبلغاً صحيحاً موجباً بالريال اليمني.')
  if (!validDateKey(input.dateKey)) throw new Error('تاريخ الحركة غير صالح.')
  if (!input.description?.trim()) throw new Error('اكتب وصف الحركة.')
  return db.transaction('rw', db.employees, db.employeeLedgerEntries, async () => {
    const employee = await db.employees.get(input.employeeId)
    if (!employee || employee.storeId !== input.storeId || employee.status !== 'active') throw new Error('الموظف غير نشط أو لا يتبع هذا المحل.')
    const idempotencyKey = id()
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
    const balance = await getEmployeeBalance(input.storeId, input.employeeId)
    let payableDelta = 0, advanceBalanceDelta = 0
    switch (input.movementType) {
      case 'bonus_accrual': payableDelta = input.amountYer; break
      case 'payment':
      case 'deduction':
        if (input.amountYer > balance.payable) throw new Error('المبلغ أكبر من صافي المستحق المتاح.')
        payableDelta = -input.amountYer; break
      case 'advance_issued': advanceBalanceDelta = input.amountYer; break
      case 'advance_repayment':
        if (input.amountYer > balance.advanceBalance) throw new Error('المبلغ أكبر من رصيد السلف القائم.')
        advanceBalanceDelta = -input.amountYer; break
      case 'advance_recovery':
        if (input.amountYer > balance.payable || input.amountYer > balance.advanceBalance) throw new Error('المبلغ يتجاوز المستحق أو رصيد السلف القائم.')
        payableDelta = -input.amountYer; advanceBalanceDelta = -input.amountYer; break
    }
    const ledger = makeLedger({ storeId: input.storeId, employeeId: input.employeeId, movementType: input.movementType, amountYer: input.amountYer, payableDelta, advanceBalanceDelta, dateKey: input.dateKey, description: input.description.trim(), ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}), ...(input.paymentChannel ? { paymentChannel: input.paymentChannel } : {}), idempotencyKey })
    await db.employeeLedgerEntries.add(ledger)
    return ledger
  })
}

export async function reverseEmployeeMovement(storeId: string, employeeId: string, originalId: string, reason: string): Promise<EmployeeLedgerEntry> {
<<<<<<< HEAD
  if (!reason.trim()) throw new Error('سبب العكس إلزامي لحماية كشف الحساب.')
=======
  if (typeof reason !== 'string' || !reason.trim()) throw new Error('سبب العكس إلزامي لحماية كشف الحساب.')
  if (reason.trim().length > 500) throw new Error('سبب العكس طويل جداً؛ اختصره إلى 500 حرف.')
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
  return db.transaction('rw', db.employeeLedgerEntries, db.employeeWorkEntries, async () => {
    const original = await db.employeeLedgerEntries.get(originalId)
    if (!original || original.storeId !== storeId || original.employeeId !== employeeId || original.movementType === 'reversal') throw new Error('الحركة الأصلية غير صالحة للعكس.')
    const already = await db.employeeLedgerEntries.where('reversalOfId').equals(originalId).first()
<<<<<<< HEAD
    if (already) {
      if (already.reason !== reason.trim()) throw new Error('سبق عكس هذه الحركة بسبب مختلف؛ لا يمكن تغيير سبب العكس.')
      return already
    }
=======
    if (already) throw new Error('سبق عكس هذه الحركة؛ لا يمكن تكرار العكس.')
>>>>>>> origin/feature/phase-7-restaurant-orders-2026-12-09
    const balance = await getEmployeeBalance(storeId, employeeId)
    if (balance.payable - original.payableDelta < 0 || balance.advanceBalance - original.advanceBalanceDelta < 0) {
      throw new Error('لا يمكن عكس الحركة لأن ذلك سيجعل أحد الأرصدة سالباً؛ صحح الحركات المرتبطة أولاً.')
    }
    const timestamp = nowIso()
    const reversal = makeLedger({ storeId, employeeId, movementType: 'reversal', amountYer: original.amountYer, payableDelta: -original.payableDelta, advanceBalanceDelta: -original.advanceBalanceDelta, dateKey: dateKey(), relatedEntryId: original.id, reversalOfId: original.id, description: 'عكس حركة سابقة', reason: reason.trim(), idempotencyKey: id() })
    await db.employeeLedgerEntries.add(reversal)
    if (original.workEntryId) await db.employeeWorkEntries.update(original.workEntryId, { status: 'reversed', reversedByEntryId: reversal.id, updatedAt: timestamp })
    return reversal
  })
}
