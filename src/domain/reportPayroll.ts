import type { EmployeeLedgerEntry } from './types'
import type { SyncEntityMapping } from '../data/db'

/** Compare authoritative cloud rows against the local synchronized ledger.
 * Never mix cloud-only payroll changes with an older local financial snapshot. */
export function matchingPayrollLedger(storeId:string,local:EmployeeLedgerEntry[],remote:EmployeeLedgerEntry[],mappings:SyncEntityMapping[]):boolean {
  const ids=new Map(mappings.filter(m=>m.storeId===storeId).map(m=>[m.entityType+':'+m.localId,m.remoteId]))
  const encode=(rows:EmployeeLedgerEntry[],isLocal:boolean)=>{
    const canonical=(type:string,id:string|undefined)=>id?(isLocal?ids.get(type+':'+id)??id:id):null
    if(rows.some(r=>r.storeId!==storeId)||new Set(rows.map(r=>r.id)).size!==rows.length)return null
    return rows.map(r=>JSON.stringify([canonical('employeeLedgerEntry',r.id),canonical('employee',r.employeeId),r.idempotencyKey,r.movementType,r.dateKey,r.amountYer,r.payableDelta,r.advanceBalanceDelta,canonical('employeeLedgerEntry',r.reversalOfId)])).sort()
  }
  const a=encode(local,true),b=encode(remote,false)
  return a!==null&&b!==null&&a.length===b.length&&a.every((row,i)=>row===b[i])
}
