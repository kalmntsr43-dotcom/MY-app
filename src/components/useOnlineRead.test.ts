import { describe, expect, it, vi } from 'vitest'
import { LatestRead } from './latestRead'
import source from './useOnlineRead?raw'
import overview from '../features/admin/PlatformOverviewPanel?raw'
import audit from '../features/settings/StaffMembershipAuditPanel?raw'
import directory from '../features/admin/PlatformStoresPanel?raw'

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
