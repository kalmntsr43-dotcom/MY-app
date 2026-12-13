import { db } from '../../data/db'
import { loadEmployeeCloudBundle } from '../../data/employeeCloud'
import { getEmployeeBalance, listEmployees, summarizeEmployeeLedger, type EmployeeBalance } from '../../domain/employeeLedger'
import type { Employee, EmployeeLedgerEntry, EmployeePayTerm, EmployeeWorkEntry } from '../../domain/types'

interface EmployeeSnapshot {
  employees: Employee[]
  activeId: string
  terms: EmployeePayTerm[]
  work: EmployeeWorkEntry[]
  ledger: EmployeeLedgerEntry[]
  balance: EmployeeBalance | null
  localOnlyCount?: number
}

function selectEmployee(all: Employee[], nextId: string) {
  const employees = all.sort((a,b) => a.fullName.localeCompare(b.fullName, 'ar'))
  return { employees, activeId: employees.some(item => item.id === nextId) ? nextId : employees[0]?.id ?? '' }
}

function emptyDetails() {
  return { terms: [], work: [], ledger: [], balance: null }
}

/** Read the selected employee as one coherent view. All balances still come
 * from the existing local ledger service or verified cloud bundle. */
export async function loadEmployeeSnapshot(storeId: string, cloudEnabled: boolean, nextId: string): Promise<EmployeeSnapshot> {
  if (cloudEnabled) {
    const bundle = await loadEmployeeCloudBundle(storeId)
    const localEmployees = await db.employees.where('storeId').equals(storeId).toArray()
    const remoteIds = new Set(bundle.employees.map(item => item.id))
    const localOnlyCount = localEmployees.filter(item => !remoteIds.has(item.id)).length
    const selection = selectEmployee(bundle.employees, nextId)
    const { activeId } = selection
    if (!activeId) return { ...selection, ...emptyDetails(), localOnlyCount }
    return {
      ...selection, localOnlyCount,
      terms: bundle.payTerms.filter(item => item.employeeId === activeId).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom)),
      work: bundle.workEntries.filter(item => item.employeeId === activeId).sort((a,b)=>b.workDate.localeCompare(a.workDate)),
      ledger: bundle.ledgerEntries.filter(item => item.employeeId === activeId).sort((a,b)=>b.dateKey.localeCompare(a.dateKey) || b.createdAt.localeCompare(a.createdAt)),
      balance: bundle.balanceByEmployee.get(activeId) ?? summarizeEmployeeLedger([]),
    }
  }
  const selection = selectEmployee(await listEmployees(storeId), nextId)
  const { activeId } = selection
  if (!activeId) return { ...selection, ...emptyDetails() }
  const [nextTerms,nextWork,nextLedger,nextBalance] = await Promise.all([
      db.employeePayTerms.where('[storeId+employeeId]').equals([storeId,activeId]).toArray(),
      db.employeeWorkEntries.where('[storeId+employeeId+workDate]').between([storeId,activeId,'0000-01-01'],[storeId,activeId,'\\uffff']).toArray(),
      db.employeeLedgerEntries.where('[storeId+employeeId+dateKey]').between([storeId,activeId,'0000-01-01'],[storeId,activeId,'\\uffff']).toArray(),
      getEmployeeBalance(storeId,activeId),
  ])
  return {
    ...selection,
    terms: nextTerms.sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom)),
    work: nextWork.sort((a,b)=>b.workDate.localeCompare(a.workDate)),
    ledger: nextLedger.sort((a,b)=>b.dateKey.localeCompare(a.dateKey) || b.createdAt.localeCompare(a.createdAt)),
    balance: nextBalance,
  }
}
