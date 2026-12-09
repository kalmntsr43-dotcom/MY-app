import { describe, expect, it } from 'vitest'

const sources = import.meta.glob([
  './domain/employeeLedger.ts',
  './features/employees/EmployeesScreen.tsx',
  './data/db.ts',
  './domain/backup.ts',
  '../supabase/migrations/202612090014_phase6_employee_payroll_ledger.sql',
], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>

const service = sources['./domain/employeeLedger.ts']
const screen = sources['./features/employees/EmployeesScreen.tsx']
const database = sources['./data/db.ts']
const backup = sources['./domain/backup.ts']
const migration = sources['../supabase/migrations/202612090014_phase6_employee_payroll_ledger.sql']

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
    expect(service).toContain('Math.round(raw)')
  })

  it('stores integer Yemeni-rial values and actual approved work units', () => {
    expect(service).toContain('Number.isSafeInteger')
    expect(service).toContain('standardUnitsPerPeriod')
    expect(service).toContain('work.quantity')
    expect(screen).toContain('الريال اليمني')
    expect(screen).toContain('استحقاق فقط مقابل عمل مسجل ومعتمد')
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
    expect(screen).toContain('صافي المستحق')
    expect(screen).toContain('رصيد السلف')
  })

  it('keeps employee access owner-only without pretending local role is server authorization', () => {
    expect(screen).toContain("store.role === 'owner'")
    expect(screen).toContain('ليس تفويضاً خادمياً')
    expect(migration).toContain("public.current_store_role(store_id) = 'owner'")
  })

  it('includes employee records in backups and validates their store references', () => {
    expect(backup).toContain("'employees'")
    expect(backup).toContain("'employeePayTerms'")
    expect(backup).toContain("'employeeWorkEntries'")
    expect(backup).toContain("'employeeLedgerEntries'")
    expect(backup).toContain('اتفاق أجر غير صالح أو مرتبط بموظف من محل آخر')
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

  it('validates imported reversal ownership, inverse deltas and uniqueness', () => {
    expect(backup).toContain('original.storeId !== entry.storeId')
    expect(backup).toContain('entry.payableDelta !== -original.payableDelta')
    expect(backup).toContain('reversedEntryIds.has')
    expect(migration).toContain('employee_ledger_one_reversal_per_original_idx')
    expect(migration).toContain('validate_employee_ledger_reversal')
  })

  it('clearly discloses that cloud sync and cash integration are not enabled yet', () => {
    expect(screen).toContain('لم يُفعّل ربطها بالمزامنة السحابية أو الصندوق بعد')
  })
})
