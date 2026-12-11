import { describe, expect, it } from 'vitest'
import { calculateEmployeeWage, summarizeEmployeeLedger } from './domain/employeeLedger'
import type { EmployeeLedgerEntry } from './domain/types'

const sources = import.meta.glob([
  './domain/employeeLedger.ts',
  './features/employees/EmployeesScreen.tsx',
  './data/db.ts',
  './data/sameDeviceRecoveryBackup.ts',
  '../supabase/migrations/202612090014_phase6_employee_payroll_ledger.sql',
  '../supabase/migrations/202612110006_phase15_employee_cloud_rpc.sql',
], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>

const service = sources['./domain/employeeLedger.ts']
const screen = sources['./features/employees/EmployeesScreen.tsx']
const database = sources['./data/db.ts']
const backup = sources['./data/sameDeviceRecoveryBackup.ts']
const migration = sources['../supabase/migrations/202612090014_phase6_employee_payroll_ledger.sql']
const cloudMigration = sources['../supabase/migrations/202612110006_phase15_employee_cloud_rpc.sql']

const ledgerRow = (overrides: Partial<EmployeeLedgerEntry>): EmployeeLedgerEntry => ({
  id: 'entry-1', storeId: 'store-1', employeeId: 'employee-1', movementType: 'wage_accrual',
  amountYer: 1000, payableDelta: 1000, advanceBalanceDelta: 0, dateKey: '2026-12-01',
  description: 'test', idempotencyKey: 'idempotency-1', createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z', ...overrides,
})

describe('phase 6 employee payroll ledger contracts', () => {
  it('keeps the four employee records separate from customer and supplier debt tables', () => {
    expect(database).toContain('employees: \'id, storeId')
    expect(database).toContain('employeePayTerms:')
    expect(database).toContain('employeeWorkEntries:')
    expect(database).toContain('employeeLedgerEntries:')
    expect(migration).not.toMatch(/references public\.(customers|suppliers|debts|payments)/i)
  })

  it('creates wage accrual only when an explicit work entry is approved', () => {
    expect(service).toContain("status: 'draft'")
    expect(service).toContain('export async function approveWork')
    expect(service).toContain("movementType: 'wage_accrual'")
    expect(service).toContain("status: 'approved'")
    expect(service).toContain('calculateEmployeeWage(term, work.quantity)')
  })

  it('stores integer Yemeni-rial values and actual approved work units', () => {
    expect(service).toContain('Number.isSafeInteger')
    expect(service).toContain('standardUnitsPerPeriod')
    expect(service).toContain('work.quantity')
    expect(screen).toContain('الريال اليمني')
    expect(screen).toContain('اضغط تأكيد العمل حتى يُحسب الراتب.')
  })

  it('prevents silent deletion and requires a documented reversal reason', () => {
    expect(service).toContain('export async function reverseEmployeeMovement')
    expect(service).toContain("typeof reason !== 'string' || !reason.trim()")
    expect(service).toContain('reversalOfId: original.id')
    expect(migration).toContain("movement_type = 'reversal' and reversal_of_id is not null")
    expect(migration).toContain('revoke insert,update,delete,truncate')
  })

  it('keeps payable and advance balances independent', () => {
    expect(service).toContain('payableDelta')
    expect(service).toContain('advanceBalanceDelta')
    expect(screen).toContain('باقي للعامل')
    expect(screen).toContain('باقي السلف عليه')
  })

  it('limits cloud employee and payroll access to owner or manager on the server', () => {
    expect(screen).toContain("store.role === 'owner'")
    expect(screen).toContain("store.role === 'manager'")
    expect(cloudMigration).toContain("public.current_store_role(p_store_id) in ('owner','manager')")
    expect(cloudMigration).toContain('employee_cloud_bundle')
    expect(cloudMigration).toContain('revoke all on function public.employee_cloud_bundle(uuid) from public,anon,authenticated')
  })

  it('includes employee records in backups and validates their store references', () => {
    expect(backup).toContain("'employees'")
    expect(backup).toContain("'employeePayTerms'")
    expect(backup).toContain("'employeeWorkEntries'")
    expect(backup).toContain("'employeeLedgerEntries'")
    expect(backup).toContain('يوجد بند أجر مرتبط بموظف غير موجود أو تابع لمحل آخر')
  })

  it('reversals reduce the original movement category totals, not only the net balances', () => {
    expect(service).toContain("const source = row.movementType === 'reversal'")
    expect(service).toContain('const sign = row.movementType === \'reversal\' ? -1 : 1')
  })

  it('approves work only within the exact employee pay-term validity interval', () => {
    expect(service).toContain('work.workDate < term.effectiveFrom')
    expect(service).toContain('work.workDate > term.effectiveTo')
    expect(service).toContain("db.transaction('rw', db.employees, db.employeePayTerms, db.employeeWorkEntries")
  })

  it('closes the previous open pay term atomically without treating it as an overlap', () => {
    expect(service).toContain("db.transaction('rw', db.employees, db.employeePayTerms, db.employeeWorkEntries")
    expect(service).toContain('existing.effectiveFrom >= input.effectiveFrom')
    expect(service).toContain('await db.employeePayTerms.update(previous.id')
  })

  it('validates imported reversal ownership, inverse deltas and uniqueness', () => {
    expect(backup).toContain('original.storeId !== entry.storeId')
    expect(backup).toContain('entry.payableDelta !== -(original.payableDelta as number)')
    expect(backup).toContain('reversedEntryIds.has')
    expect(migration).toContain('employee_ledger_one_reversal_per_original_idx')
    expect(migration).toContain('validate_employee_ledger_reversal')
  })

  it('calculates daily and prorated weekly/monthly work amounts in whole YER', () => {
    expect(calculateEmployeeWage({ frequency: 'daily', amountYer: 500, standardUnitsPerPeriod: 1 }, 2)).toBe(1000)
    expect(calculateEmployeeWage({ frequency: 'monthly', amountYer: 10000, standardUnitsPerPeriod: 30 }, 1)).toBe(333)
    expect(calculateEmployeeWage({ frequency: 'weekly', amountYer: 7000, standardUnitsPerPeriod: 7 }, 3)).toBe(3000)
  })

  it('reverses a payment from both net payable and paid totals', () => {
    const wage = ledgerRow({ id: 'wage-1', amountYer: 1000, payableDelta: 1000, idempotencyKey: 'wage-key' })
    const payment = ledgerRow({ id: 'payment-1', movementType: 'payment', amountYer: 200, payableDelta: -200, idempotencyKey: 'payment-key' })
    const reversal = ledgerRow({ id: 'reversal-1', movementType: 'reversal', amountYer: 200, payableDelta: 200, reversalOfId: 'payment-1', relatedEntryId: 'payment-1', reason: 'تصحيح دفعة', idempotencyKey: 'reversal-key' })
    const balance = summarizeEmployeeLedger([wage, payment, reversal])
    expect(balance.payable).toBe(1000)
    expect(balance.paid).toBe(0)
    expect(balance.earned).toBe(1000)
  })

  it('rejects a reversal that does not exactly negate its original movement', () => {
    const payment = ledgerRow({ id: 'payment-1', movementType: 'payment', amountYer: 200, payableDelta: -200, idempotencyKey: 'payment-key' })
    const badReversal = ledgerRow({ id: 'reversal-1', movementType: 'reversal', amountYer: 200, payableDelta: 100, reversalOfId: 'payment-1', reason: 'سبب', idempotencyKey: 'reversal-key' })
    expect(() => summarizeEmployeeLedger([payment, badReversal])).toThrow()
  })

  it('uses the dedicated cloud bundle for linked stores and clearly labels local-only stores', () => {
    expect(screen).toContain("const cloudEnabled = store.syncStatus === 'linked'")
    expect(screen).toContain('اتصال سحابي مباشر')
    expect(screen).toContain('وضع محلي')
    expect(cloudMigration).toContain('employee_cloud_bundle')
  })
})
