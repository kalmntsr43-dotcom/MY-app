import { db } from '../data/db'
import { sumSafeIntegers } from './money'
import { isPostingDateClosed } from './closing'
import { adenDateKey } from './ledger'
import type { CashMovement, Employee, EmployeeLedgerEntry, EmployeeMovementType, EmployeePayTerm, EmployeeWorkEntry, EmployeeWorkUnit } from './types'

const nowIso = () => new Date().toISOString()
const dateKey = adenDateKey
const id = () => crypto.randomUUID()
const validMoney = (value: number) => Number.isSafeInteger(value) && value > 0
const validQuantity = (value: number) => Number.isSafeInteger(value) && value > 0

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

export function calculateEmployeeWage(
  term: Pick<EmployeePayTerm, 'frequency' | 'amountYer' | 'standardUnitsPerPeriod'>,
  units: number,
): number {
  if (!Number.isSafeInteger(term.amountYer) || term.amountYer <= 0 ||
      !Number.isSafeInteger(term.standardUnitsPerPeriod) || term.standardUnitsPerPeriod <= 0 ||
      !Number.isSafeInteger(units) || units <= 0) {
    throw new Error('بيانات احتساب الأجر أو وحدات العمل غير صالحة.');
  }
  if (term.frequency === 'daily' && term.standardUnitsPerPeriod !== 1) {
    throw new Error('الأجر اليومي يجب أن يعتمد وحدة واحدة لكل يوم.');
  }
  // Multiply and round exactly even when the intermediate product exceeds
  // Number.MAX_SAFE_INTEGER but the final payable amount does not.
  const numerator = BigInt(term.amountYer) * BigInt(units)
  const denominator = BigInt(term.frequency === 'daily' ? 1 : term.standardUnitsPerPeriod)
  const amount = (2n * numerator + denominator) / (2n * denominator)
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('نتيجة احتساب الأجر تتجاوز النطاق الآمن.');
  return Number(amount);
}

export function summarizeEmployeeLedger(rows: EmployeeLedgerEntry[]): EmployeeBalance {
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (byId.size !== rows.length || rows.some(row => !validMoney(row.amountYer) ||
      !Number.isSafeInteger(row.payableDelta) || !Number.isSafeInteger(row.advanceBalanceDelta))) {
    throw new Error('بيانات سجل الأجور غير صالحة أو مكررة.')
  }
  const reversed = new Set<string>();
  for (const row of rows) {
    if (row.movementType !== 'reversal') continue;
    const originalId = row.reversalOfId;
    const original = originalId ? byId.get(originalId) : undefined;
    if (!original || original.movementType === 'reversal' ||
        original.storeId !== row.storeId || original.employeeId !== row.employeeId ||
        row.amountYer !== original.amountYer ||
        row.payableDelta !== -original.payableDelta ||
        row.advanceBalanceDelta !== -original.advanceBalanceDelta ||
        reversed.has(original.id)) {
      throw new Error('سجل عكس حركة الموظف غير مطابق للحركة الأصلية أو مكرر.');
    }
    reversed.add(original.id);
  }

  // Use exact totals, not order-dependent floating point additions. Historical
  // rows are read as stored; no amounts are rounded or rewritten.
  const empty: Record<keyof EmployeeBalance, bigint> = {
    earned: 0n, paid: 0n, deductions: 0n, payable: 0n,
    advancesIssued: 0n, advancesRepaid: 0n, advancesRecovered: 0n, advanceBalance: 0n,
  };
  const totals = rows.reduce((sum, row) => {
    const sign = row.movementType === 'reversal' ? -1n : 1n;
    const source = row.movementType === 'reversal'
      ? byId.get(row.reversalOfId!)!
      : row;
    switch (source.movementType) {
      case 'wage_accrual':
      case 'bonus_accrual':
        sum.earned += sign * BigInt(source.amountYer);
        break;
      case 'payment':
        sum.paid += sign * BigInt(source.amountYer);
        break;
      case 'deduction':
        sum.deductions += sign * BigInt(source.amountYer);
        break;
      case 'advance_issued':
        sum.advancesIssued += sign * BigInt(source.amountYer);
        break;
      case 'advance_repayment':
        sum.advancesRepaid += sign * BigInt(source.amountYer);
        break;
      case 'advance_recovery':
        sum.advancesRecovered += sign * BigInt(source.amountYer);
        break;
    }
    sum.payable += BigInt(row.payableDelta);
    sum.advanceBalance += BigInt(row.advanceBalanceDelta);
    return sum;
  }, empty);
  const safe = (value: bigint): number => {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error('إجمالي سجل الأجور يتجاوز الحد الحسابي الآمن.')
    }
    return Number(value)
  }
  return {
    earned: safe(totals.earned), paid: safe(totals.paid), deductions: safe(totals.deductions),
    payable: safe(totals.payable), advancesIssued: safe(totals.advancesIssued),
    advancesRepaid: safe(totals.advancesRepaid), advancesRecovered: safe(totals.advancesRecovered),
    advanceBalance: safe(totals.advanceBalance),
  };
}

/** Period payroll expense, using complete ledger history to resolve reversals. */
export function calculatePeriodPayrollExpense(rows: EmployeeLedgerEntry[], storeId: string, start: string, end: string): number {
  const scoped = rows.filter(row => row.storeId === storeId)
  if (new Set(scoped.map(row => row.id)).size !== scoped.length || scoped.some(row => !validMoney(row.amountYer) || !Number.isSafeInteger(row.payableDelta) || !Number.isSafeInteger(row.advanceBalanceDelta))) throw new Error('بيانات سجل الأجور غير صالحة أو مكررة.')
  summarizeEmployeeLedger(scoped)
  const byId = new Map(scoped.map(row => [row.id, row]))
  return sumSafeIntegers(scoped.filter(row => row.dateKey >= start && row.dateKey <= end).map(row => {
    const source = row.movementType === 'reversal' ? byId.get(row.reversalOfId!)! : row
    const sign = row.movementType === 'reversal' ? -1 : 1
    if (source.movementType === 'wage_accrual' || source.movementType === 'bonus_accrual') return sign * source.amountYer
    if (source.movementType === 'deduction') return -sign * source.amountYer
    return 0
  }))
}

export async function listEmployees(storeId: string): Promise<Employee[]> {
  return db.employees.where('storeId').equals(storeId).toArray()
}

async function employeeLedgerRows(storeId: string, employeeId: string): Promise<EmployeeLedgerEntry[]> {
  return db.employeeLedgerEntries.where('[storeId+employeeId+dateKey]')
    .between([storeId, employeeId, '0000-01-01'], [storeId, employeeId, '\uffff']).toArray()
}

export async function getEmployeeBalance(storeId: string, employeeId: string): Promise<EmployeeBalance> {
  return summarizeEmployeeLedger(await employeeLedgerRows(storeId, employeeId))
}

function makeLedger(input: Omit<EmployeeLedgerEntry, 'id' | 'createdAt' | 'updatedAt'>): EmployeeLedgerEntry {
  const timestamp = nowIso()
  return { ...input, id: id(), createdAt: timestamp, updatedAt: timestamp }
}

export async function createEmployee(input: { storeId: string; fullName: string; phone?: string; jobTitle?: string; startedOn?: string; notes?: string }): Promise<Employee> {
  const fullName = input.fullName.trim()
  if (!fullName) throw new Error('اكتب اسم الموظف أولاً.')
  if (input.startedOn !== undefined && !isValidDateKey(input.startedOn)) throw new Error('تاريخ بدء عمل الموظف غير صالح.')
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
  if (!isValidDateKey(input.effectiveFrom)) throw new Error('حدد تاريخ بدء سريان الاتفاق.')
  if (input.frequency === 'daily' && input.standardUnitsPerPeriod !== 1) throw new Error('الأجر اليومي يُحسب على وحدة واحدة لكل يوم مسجل.')
  return db.transaction('rw', db.employees, db.employeePayTerms, db.employeeWorkEntries, async () => {
    const employee = await db.employees.get(input.employeeId)
    if (!employee || employee.storeId !== input.storeId || employee.status !== 'active') throw new Error('لا يمكن إضافة اتفاق أجر لموظف غير نشط أو تابع لمحل آخر.')
    const terms = await db.employeePayTerms.where('[storeId+employeeId]').equals([input.storeId, input.employeeId]).toArray()
    const openTerms = terms.filter(term => !term.effectiveTo)
    for (const existing of terms) {
      if (existing.effectiveFrom >= input.effectiveFrom ||
          (existing.effectiveTo && existing.effectiveTo >= input.effectiveFrom)) {
        throw new Error('تاريخ الاتفاق الجديد يتداخل مع اتفاق سابق.')
      }
    }
    for (const previous of openTerms) {
      if (input.effectiveFrom <= previous.effectiveFrom) {
        throw new Error('تاريخ الاتفاق الجديد يجب أن يأتي بعد بداية الاتفاق السابق.')
      }
      const previousEnd = new Date(`${input.effectiveFrom}T00:00:00Z`)
      previousEnd.setUTCDate(previousEnd.getUTCDate() - 1)
      const effectiveTo = previousEnd.toISOString().slice(0, 10)
      const laterWork = await db.employeeWorkEntries.where('payTermId').equals(previous.id).filter(entry => entry.workDate > effectiveTo).count()
      if (laterWork > 0) throw new Error('يوجد عمل مسجل بعد تاريخ نهاية الاتفاق المقترح؛ صحح سجلات العمل أولاً.')
      await db.employeePayTerms.update(previous.id, { effectiveTo, updatedAt: nowIso() })
    }
    const timestamp = nowIso()
    const term: EmployeePayTerm = { ...input, id: id(), createdAt: timestamp, updatedAt: timestamp }
    await db.employeePayTerms.add(term)
    return term
  })
}

function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false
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
  if (!validQuantity(input.quantity) || !isValidDateKey(input.workDate)) throw new Error('أدخل تاريخاً وكمية عمل صحيحة.')
  const [employee, term] = await Promise.all([db.employees.get(input.employeeId), db.employeePayTerms.get(input.payTermId)])
  if (!employee || employee.storeId !== input.storeId || employee.status !== 'active') throw new Error('الموظف غير نشط أو لا يتبع هذا المحل.')
  if (!term || term.storeId !== input.storeId || term.employeeId !== employee.id || term.workUnit !== input.workUnit || input.workDate < term.effectiveFrom || (term.effectiveTo && input.workDate > term.effectiveTo)) throw new Error('اتفاق الأجر لا يطابق الموظف أو وحدة العمل أو تاريخ العمل.')
  const timestamp = nowIso()
  const entry: EmployeeWorkEntry = { id: id(), storeId: input.storeId, employeeId: input.employeeId, payTermId: input.payTermId, workDate: input.workDate, workUnit: input.workUnit, quantity: input.quantity, status: 'draft', ...(input.note?.trim() ? { note: input.note.trim() } : {}), idempotencyKey: id(), createdAt: timestamp, updatedAt: timestamp }
  await db.employeeWorkEntries.add(entry)
  return entry
}

export async function approveWork(storeId: string, workEntryId: string): Promise<EmployeeLedgerEntry> {
  return db.transaction('rw', [db.employees, db.employeePayTerms, db.employeeWorkEntries, db.employeeLedgerEntries, db.dayCloses], async () => {
    const work = await db.employeeWorkEntries.get(workEntryId)
    if (!work || work.storeId !== storeId || work.status !== 'draft') throw new Error('سجل العمل غير موجود أو سبق اعتماده.')
    const employee = await db.employees.get(work.employeeId)
    const term = await db.employeePayTerms.get(work.payTermId)
    if (!employee || employee.storeId !== storeId || employee.status !== 'active' || !term || term.storeId !== storeId || term.employeeId !== employee.id || term.workUnit !== work.workUnit || work.workDate < term.effectiveFrom || (term.effectiveTo && work.workDate > term.effectiveTo)) throw new Error('تعذر التحقق من الموظف أو اتفاق الأجر أو تاريخ سريانه.')
    const existing = await db.employeeLedgerEntries.where('workEntryId').equals(work.id).first()
    if (existing) throw new Error('تم إنشاء استحقاق لهذا السجل مسبقاً.')
    await assertEmployeePostingOpen(storeId, work.workDate)
    const amount = calculateEmployeeWage(term, work.quantity)
    if (!validMoney(amount) || !Number.isSafeInteger(amount)) throw new Error('نتيجة احتساب الأجر غير صالحة.')
    const ledger = makeLedger({ storeId, employeeId: employee.id, movementType: 'wage_accrual', amountYer: amount, payableDelta: amount, advanceBalanceDelta: 0, dateKey: work.workDate, periodStart: work.workDate, periodEnd: work.workDate, workEntryId: work.id, description: 'استحقاق عمل معتمد', reason: work.note, idempotencyKey: work.idempotencyKey })
    summarizeEmployeeLedger([...await employeeLedgerRows(storeId, employee.id), ledger])
    await db.employeeLedgerEntries.add(ledger)
    await db.employeeWorkEntries.update(work.id, { status: 'approved', approvedAt: nowIso(), approvedBy: 'owner-local', updatedAt: nowIso() })
    return ledger
  })
}

async function assertEmployeePostingOpen(storeId: string, postingDate: string): Promise<void> {
  if (!isValidDateKey(postingDate)) throw new Error('تاريخ حركة الموظف غير صالح.')
  if (await isPostingDateClosed(storeId, postingDate)) throw new Error('تم إقفال هذا اليوم أو فترة لاحقة؛ لا يمكن تسجيل حركة للموظف')
}

async function postEmployeeCash(entry: EmployeeLedgerEntry, type: CashMovement['type'], direction: CashMovement['direction']) {
  await assertEmployeePostingOpen(entry.storeId, entry.dateKey)
  const cash = await db.cashAccounts.where('storeId').equals(entry.storeId).first()
  if (!cash) throw new Error('افتح الصندوق أولاً قبل تسجيل حركة نقدية.')
  if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح.')
  const balance = cash.balance + (direction === 'in' ? entry.amountYer : -entry.amountYer)
  if (!Number.isSafeInteger(balance)) throw new Error('المبلغ يتجاوز الحد الحسابي.')
  if (balance < 0) throw new Error('المبلغ أكبر من الموجود في الصندوق.')
  await db.cashAccounts.put({ ...cash, balance, updatedAt: entry.updatedAt })
  await db.cashMovements.add({ id: id(), storeId: entry.storeId, createdAt: entry.createdAt, updatedAt: entry.updatedAt, dateKey: entry.dateKey, type, direction, amount: entry.amountYer, referenceId: entry.id, description: entry.description })
}

export async function postEmployeeMovement(input: { storeId: string; employeeId: string; movementType: Exclude<EmployeeMovementType, 'wage_accrual' | 'reversal'>; amountYer: number; dateKey: string; description: string; reason?: string; paymentChannel?: string; idempotencyKey?: string }): Promise<EmployeeLedgerEntry> {
  if (!validMoney(input.amountYer)) throw new Error('اكتب مبلغاً أكبر من صفر بالريال اليمني، بدون كسور.')
  if (!isValidDateKey(input.dateKey)) throw new Error('تاريخ حركة الموظف غير صالح.')
  if (!input.description.trim()) throw new Error('اكتب ملاحظة عن العملية.')
  const idempotencyKey = input.idempotencyKey?.trim() || id()
  if (idempotencyKey.length > 160) throw new Error('مفتاح الحركة أطول من الحد المسموح.')
  return db.transaction('rw', [db.employees, db.employeeLedgerEntries, db.cashAccounts, db.cashMovements, db.dayCloses], async () => {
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
    await assertEmployeePostingOpen(input.storeId, input.dateKey)
    const rows = await employeeLedgerRows(input.storeId, input.employeeId)
    const balance = summarizeEmployeeLedger(rows)
    let payableDelta = 0, advanceBalanceDelta = 0
    switch (input.movementType) {
      case 'bonus_accrual': payableDelta = input.amountYer; break
      case 'payment':
      case 'deduction':
        if (input.amountYer > balance.payable) throw new Error('المبلغ أكبر من باقي راتب العامل. اكتب مبلغاً أقل أو يساوي الباقي.')
        payableDelta = -input.amountYer; break
      case 'advance_issued': advanceBalanceDelta = input.amountYer; break
      case 'advance_repayment':
        if (input.amountYer > balance.advanceBalance) throw new Error('المبلغ أكبر من باقي السلفة على العامل.')
        advanceBalanceDelta = -input.amountYer; break
      case 'advance_recovery':
        if (input.amountYer > balance.payable || input.amountYer > balance.advanceBalance) throw new Error('المبلغ أكبر من باقي الراتب أو باقي السلفة. راجع المبلغ قبل الحفظ.')
        payableDelta = -input.amountYer; advanceBalanceDelta = -input.amountYer; break
    }
    const ledger = makeLedger({ storeId: input.storeId, employeeId: input.employeeId, movementType: input.movementType, amountYer: input.amountYer, payableDelta, advanceBalanceDelta, dateKey: input.dateKey, description: input.description.trim(), ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}), ...(input.paymentChannel ? { paymentChannel: input.paymentChannel } : {}), idempotencyKey })
    summarizeEmployeeLedger([...rows, ledger])
    if (input.movementType === 'payment') await postEmployeeCash(ledger, 'employee_payment', 'out')
    if (input.movementType === 'advance_issued') await postEmployeeCash(ledger, 'employee_advance_issued', 'out')
    if (input.movementType === 'advance_repayment') await postEmployeeCash(ledger, 'employee_advance_repayment', 'in')
    await db.employeeLedgerEntries.add(ledger)
    return ledger
  })
}

export async function reverseEmployeeMovement(storeId: string, employeeId: string, originalId: string, reason: string): Promise<EmployeeLedgerEntry> {
  if (typeof reason !== 'string' || !reason.trim()) throw new Error('اكتب سبب تصحيح العملية حتى يبقى حساب العامل واضحاً.')
  return db.transaction('rw', [db.employeeLedgerEntries, db.employeeWorkEntries, db.cashAccounts, db.cashMovements, db.dayCloses], async () => {
    const original = await db.employeeLedgerEntries.get(originalId)
    if (!original || original.storeId !== storeId || original.employeeId !== employeeId || original.movementType === 'reversal') throw new Error('الحركة الأصلية غير صالحة للعكس.')
    const already = await db.employeeLedgerEntries.where('reversalOfId').equals(originalId).first()
    if (already) {
      if (already.reason !== reason.trim()) throw new Error('سبق عكس هذه الحركة بسبب مختلف؛ لا يمكن تغيير سبب العكس.')
      return already
    }
    const rows = await employeeLedgerRows(storeId, employeeId)
    const balance = summarizeEmployeeLedger(rows)
    if (sumSafeIntegers([balance.payable, -original.payableDelta]) < 0 || sumSafeIntegers([balance.advanceBalance, -original.advanceBalanceDelta]) < 0) {
      throw new Error('لا يمكن عكس الحركة لأن ذلك سيجعل أحد الأرصدة سالباً؛ صحح الحركات المرتبطة أولاً.')
    }
    const timestamp = nowIso()
    const reversal = makeLedger({ storeId, employeeId, movementType: 'reversal', amountYer: original.amountYer, payableDelta: -original.payableDelta, advanceBalanceDelta: -original.advanceBalanceDelta, dateKey: dateKey(), relatedEntryId: original.id, reversalOfId: original.id, description: 'عكس حركة سابقة', reason: reason.trim(), idempotencyKey: id() })
    await assertEmployeePostingOpen(storeId, reversal.dateKey)
    summarizeEmployeeLedger([...rows, reversal])
    const originalCash = await db.cashMovements.where('referenceId').equals(original.id).filter(row => row.storeId === storeId && ['employee_payment', 'employee_advance_issued', 'employee_advance_repayment'].includes(row.type)).first()
    if (originalCash) await postEmployeeCash(reversal, 'employee_reversal', originalCash.direction === 'in' ? 'out' : 'in')
    await db.employeeLedgerEntries.add(reversal)
    if (original.workEntryId) await db.employeeWorkEntries.update(original.workEntryId, { status: 'reversed', reversedByEntryId: reversal.id, updatedAt: timestamp })
    return reversal
  })
}
