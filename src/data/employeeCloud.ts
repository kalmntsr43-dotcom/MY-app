import type { Employee, EmployeeLedgerEntry, EmployeePayTerm, EmployeeWorkEntry } from '../domain/types'
import type { EmployeeBalance } from '../domain/employeeLedger'
import { summarizeEmployeeLedger } from '../domain/employeeLedger'
import { openVerifiedWorkspaceCloud } from './verifiedWorkspaceCloud'
import { db } from './db'
import { getSyncEntityMapping } from './syncEntityMap'

type Row = Record<string, unknown>
type MovementType = EmployeeLedgerEntry['movementType']

function positiveInteger(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`قيمة ${label} يجب أن تكون عدداً صحيحاً موجباً ضمن الحد الآمن.`)
}

export interface EmployeeCloudBundle {
  employees: Employee[]
  payTerms: EmployeePayTerm[]
  workEntries: EmployeeWorkEntry[]
  ledgerEntries: EmployeeLedgerEntry[]
  balanceByEmployee: Map<string, EmployeeBalance>
}

function asRecord(value: unknown, label: string): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`بيانات ${label} السحابية غير صالحة.`)
  return value as Row
}

function camelKey(key: string) {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

function camelize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelize)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [camelKey(key), camelize(item)]))
}

function rows<T>(value: unknown, label: string, storeId: string): T[] {
  if (!Array.isArray(value)) throw new Error(`قائمة ${label} السحابية غير مكتملة.`)
  return value.map((raw) => {
    const row = asRecord(camelize(raw), label)
    if (row.storeId !== storeId || typeof row.id !== 'string') throw new Error(`سجل ${label} لا يخص هذا المحل.`)
    return row as T
  })
}

async function rpc<T>(name: string, args: Row): Promise<T> {
  if(typeof args.p_store_id!=='string')throw new Error('معرّف المحل غير صالح.')
  const {client,verify}=await openVerifiedWorkspaceCloud(args.p_store_id,['owner','manager'])
  const { data, error } = await client.rpc(name, args)
  if (error) throw error
  await verify()
  return data as T
}

export async function loadEmployeeCloudBundle(storeId: string): Promise<EmployeeCloudBundle> {
  const data = asRecord(await rpc<unknown>('employee_cloud_bundle', { p_store_id: storeId }), 'حزمة الموظفين')
  const employees = rows<Employee>(data.employees, 'الموظفين', storeId)
  const payTerms = rows<EmployeePayTerm>(data.pay_terms, 'اتفاقات الأجور', storeId)
  const workEntries = rows<EmployeeWorkEntry>(data.work_entries, 'سجلات العمل', storeId)
  const ledgerEntries = rows<EmployeeLedgerEntry>(data.ledger_entries, 'كشف الأجور', storeId)
  const balanceByEmployee = new Map<string, EmployeeBalance>()
  for (const employee of employees) {
    balanceByEmployee.set(employee.id, summarizeEmployeeLedger(ledgerEntries.filter((entry) => entry.employeeId === employee.id)))
  }
  return { employees, payTerms, workEntries, ledgerEntries, balanceByEmployee }
}

export async function createCloudEmployee(input: {
  storeId: string; fullName: string; phone?: string; jobTitle?: string;
  startedOn?: string; notes?: string; idempotencyKey: string
}): Promise<string> {
  return rpc<string>('employee_cloud_create', {
    p_store_id: input.storeId, p_full_name: input.fullName,
    p_phone: input.phone || null, p_job_title: input.jobTitle || null,
    p_started_on: input.startedOn || null, p_notes: input.notes || null,
    p_idempotency_key: input.idempotencyKey,
  })
}

export async function setCloudEmployeeStatus(storeId: string, employeeId: string, status: 'active' | 'inactive') {
  await rpc<void>('employee_cloud_set_status', { p_store_id: storeId, p_employee_id: employeeId, p_status: status })
}

export async function createCloudPayTerm(input: {
  storeId: string; employeeId: string; frequency: EmployeePayTerm['frequency'];
  amountYer: number; workUnit: EmployeePayTerm['workUnit'];
  standardUnitsPerPeriod: number; effectiveFrom: string; idempotencyKey: string
}) {
  positiveInteger(input.amountYer, 'الأجر')
  positiveInteger(input.standardUnitsPerPeriod, 'عدد الوحدات')
  return rpc<string>('employee_cloud_set_pay_term', {
    p_store_id: input.storeId, p_employee_id: input.employeeId,
    p_frequency: input.frequency, p_amount_yer: input.amountYer,
    p_work_unit: input.workUnit, p_standard_units: input.standardUnitsPerPeriod,
    p_effective_from: input.effectiveFrom, p_idempotency_key: input.idempotencyKey,
  })
}

export async function recordCloudWork(input: {
  storeId: string; employeeId: string; payTermId: string; workDate: string;
  workUnit: EmployeeWorkEntry['workUnit']; quantity: number; note?: string; idempotencyKey: string
}) {
  positiveInteger(input.quantity, 'كمية العمل')
  return rpc<string>('employee_cloud_record_work', {
    p_store_id: input.storeId, p_employee_id: input.employeeId, p_pay_term_id: input.payTermId,
    p_work_date: input.workDate, p_work_unit: input.workUnit, p_quantity: input.quantity,
    p_note: input.note || null, p_idempotency_key: input.idempotencyKey,
  })
}

export async function approveCloudWork(storeId: string, workEntryId: string) {
  return rpc<string>('employee_cloud_approve_work', {
    p_store_id: storeId, p_work_entry_id: workEntryId,
    p_accrual_key: `employee-accrual:${workEntryId}`,
  })
}

async function remoteCashAccountId(storeId: string): Promise<string> {
  const account = await db.cashAccounts.where('storeId').equals(storeId).first()
  if (!account) throw new Error('لا يوجد حساب صندوق لهذا المحل؛ افتح الصندوق أولاً.')
  const mapping = await getSyncEntityMapping(storeId, 'cashAccount', account.id)
  // Snapshot-restored rows already use their canonical cloud UUID.
  return mapping?.remoteId ?? account.id
}

export async function postCloudEmployeeMovement(input: {
  storeId: string; employeeId: string; movementType: Exclude<MovementType, 'wage_accrual' | 'reversal'>;
  amountYer: number; dateKey: string; description: string; reason?: string;
  idempotencyKey: string
}) {
  positiveInteger(input.amountYer, 'المبلغ')
  if (input.movementType === 'payment' || input.movementType === 'advance_issued') {
    const cashAccountId = await remoteCashAccountId(input.storeId)
    return rpc<string>('employee_cloud_post_cash_movement', {
      p_store_id: input.storeId, p_employee_id: input.employeeId,
      p_cash_account_id: cashAccountId, p_movement_type: input.movementType,
      p_amount_yer: input.amountYer, p_date_key: input.dateKey,
      p_description: input.description, p_idempotency_key: input.idempotencyKey,
    })
  }
  const cashAccountId = input.movementType === 'advance_repayment'
    ? await remoteCashAccountId(input.storeId)
    : null
  return rpc<string>('employee_cloud_post_adjustment', {
    p_store_id: input.storeId, p_employee_id: input.employeeId,
    p_movement_type: input.movementType, p_amount_yer: input.amountYer,
    p_date_key: input.dateKey, p_description: input.description,
    p_reason: input.reason || null, p_idempotency_key: input.idempotencyKey,
    p_cash_account_id: cashAccountId,
  })
}

export async function reverseCloudEmployeeMovement(
  storeId: string, employeeId: string, ledgerEntryId: string, reason: string
) {
  return rpc<string>('employee_cloud_reverse_movement', {
    p_store_id: storeId, p_employee_id: employeeId,
    p_ledger_entry_id: ledgerEntryId, p_reason: reason,
  })
}
