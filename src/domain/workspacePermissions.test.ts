import {describe,it,expect} from 'vitest'
import {canOpenWorkspaceRoute,canManageSuppliers,canQueueBusinessEvent} from './workspacePermissions'
describe('Stage 6 explicit workspace permissions',()=>{
  it('keeps account administration owner-only and app admin separate',()=>{
    expect(canOpenWorkspaceRoute('owner','/settings')).toBe(true)
    for(const role of ['manager','cashier'] as const)expect(canOpenWorkspaceRoute(role,'/settings')).toBe(false)
    for(const role of ['owner','manager','cashier'] as const)expect(canOpenWorkspaceRoute(role,'/admin')).toBe(false)
  })
  it('retains cashier sales, customer collections and own invitations, denies sensitive pages',()=>{
    for(const path of ['/pos','/restaurant','/debts','/staff-invitations'])expect(canOpenWorkspaceRoute('cashier',path)).toBe(true)
    for(const path of ['/reports','/employees','/cash','/inventory','/purchases','/returns','/products'])expect(canOpenWorkspaceRoute('cashier',path)).toBe(false)
    expect(canManageSuppliers('cashier')).toBe(false)
    expect(canManageSuppliers('manager')).toBe(true)
  })
  it('allows cashier sale and collection only, not supplier disbursement or sensitive writes',()=>{
    for(const type of ['sale.created','customer.created'])expect(canQueueBusinessEvent('cashier',type,{})).toBe(true)
    expect(canQueueBusinessEvent('cashier','payment.created',{payment:{partyType:'customer'}})).toBe(true)
    expect(canQueueBusinessEvent('cashier','payment.created',{payment:{partyType:'supplier'}})).toBe(false)
    for(const type of ['purchase.created','expense.created','cash.withdrawal_created','sale.cancelled','day_close.created','inventory.stock_count_created'])expect(canQueueBusinessEvent('cashier',type,{})).toBe(false)
    expect(canQueueBusinessEvent('manager','purchase.created',{})).toBe(true)
  })
})
