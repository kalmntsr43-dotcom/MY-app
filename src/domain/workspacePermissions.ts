import type { Role } from './types'

/** Explicit presentation and local write policy for the three roles currently
 * enforced by the database. Server RLS/RPC remains the authorization boundary. */
const businessRoutes = new Set(['/','/pos','/restaurant','/products','/purchases','/inventory','/returns','/debts','/cash','/reports','/employees','/staff-invitations'])
const cashierRoutes = new Set(['/','/pos','/restaurant','/debts','/staff-invitations'])
export function canOpenWorkspaceRoute(role:Role, path:string):boolean {
  if(role==='owner')return businessRoutes.has(path)||path==='/settings'
  if(role==='manager')return businessRoutes.has(path)
  return role==='cashier'&&cashierRoutes.has(path)
}
export function canManageSuppliers(role:Role):boolean {
  return role==='owner'||role==='manager'
}
export function canQueueBusinessEvent(role:Role,eventType:string,payload:Record<string,unknown>):boolean {
  if(role==='owner'||role==='manager')return true
  if(role!=='cashier')return false
  if(eventType==='sale.created'||eventType==='customer.created')return true
  if(eventType!=='payment.created')return false
  const payment=payload.payment
  return Boolean(payment&&typeof payment==='object'&&(payment as Record<string,unknown>).partyType==='customer')
}
