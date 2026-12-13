import { describe, expect, it, vi } from 'vitest'
import { LatestRead } from './latestRead'
import source from './useOnlineRead?raw'
import overview from '../features/admin/PlatformOverviewPanel?raw'
import audit from '../features/settings/StaffMembershipAuditPanel?raw'
import directory from '../features/admin/PlatformStoresPanel?raw'
import activation from '../features/admin/ActivationManagementPanel?raw'
import staff from '../features/settings/StaffMembershipsPanel?raw'
import invitations from '../features/settings/StaffInvitationsPanel?raw'

describe('read-only online view boundary', () => {
  it('never publishes an outstanding response after disconnect or unmount', async () => {
    const gate=new LatestRead(), publish=vi.fn()
    let resolve!: (value:string)=>void
    const pending=gate.run(()=>new Promise<string>(done=>{resolve=done}),publish,'failed')
    gate.invalidate()
    resolve('old protected data'); await pending
    expect(publish).not.toHaveBeenCalled()
    await gate.run(async()=> 'new request',publish,'failed')
    expect(publish).toHaveBeenCalledExactlyOnceWith({ok:true,data:'new request'})
  })
  it('keeps the original verified loaders and clears the view on disconnect', () => {
    expect(overview).toContain('loadPlatformOverview(userId)')
    expect(directory).toContain('loadPlatformStores(userId,25,offset,query,activity,mode)')
    expect(directory).toContain('JSON.stringify([userId,revision,offset,query,activity,mode,refresh])')
    expect(audit).toContain('readStaffAuditEntries(store)')
    expect(audit).toContain('store.cacheAccess?.userId,store.cacheAccess?.role')
    expect(source).toContain("window.addEventListener('offline', publishOffline)")
    expect(source).toContain('gate.invalidate()')
    expect(source).toContain('previous.gate !== gate')
    expect(source).toContain('data: empty, loading: false, error: offline')
    expect(source).not.toContain("addEventListener('online'")
  })
})

it('invalidates action receipts when a read is superseded or connectivity is lost', async () => {
  const gate=new LatestRead()
  await gate.run(async()=>1,()=>{},'failed')
  const receipt=gate.captureCurrent()
  expect(receipt()).toBe(true)
  gate.invalidate()
  expect(receipt()).toBe(false)
  await gate.run(async()=>2,()=>{},'failed')
  const next=gate.captureCurrent()
  expect(receipt()).toBe(false)
  expect(next()).toBe(true)
  await gate.run(async()=>3,()=>{},'failed')
  expect(next()).toBe(false)
  expect(activation).toContain('loadActivationManagement(userId,offset)')
  expect(activation).toContain('if(lock.current||!available||!navigator.onLine||!row.active)return')
  expect(activation).toContain('await disableActivationCode(userId,row.id)')
  expect(activation).toContain('if(stillCurrent())setRefresh')
})

it('retains staff capability, confirmation and invitation gating while invalidating stale effects', () => {
  expect(staff).toContain('const value = await readStaffMemberships(store)')
  expect(staff).toContain('const capability = await canManageStaffMemberships(store)')
  expect(staff).toContain('if (active()) { setRows(value); setCanManage(capability) }')
  expect(staff).toContain('if (!selected || !canManage || saveLock.current || !navigator.onLine) return')
  expect(staff).toContain('await updateStaffMembership(store,selected,role,status)')
  expect(invitations).toContain("onGate?.('checking')")
  expect(invitations).toContain("onGate?.(value.rows.length?'pending':'clear')")
  expect(invitations).toContain("onGate?.('error')")
  expect(invitations).toContain('if(!available||lock.current||!navigator.onLine)return')
  expect(invitations).toContain('await respondToMyStaffInvitation(userId,row,action)')
  for (const panel of [staff,invitations]) {
    expect(panel).toContain('epoch.captureCurrent()')
    expect(panel).toContain('epoch.invalidate();window.removeEventListener'.replace(';window',panel===staff?'; window':';window'))
    expect(panel).not.toContain('epoch.current')
  }
})
