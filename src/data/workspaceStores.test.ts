import { describe, expect, it } from 'vitest'
import type { Store } from '../domain/types'
import { assertRunningWorkspaceAccess, assertWorkspaceCacheAccess, getAvailableWorkspaceStores, getOfflineOwnerStores, parseActiveWorkspaceRoles, WorkspaceAccessChangedError } from './workspaceStores'

const baseStore: Store = {
  id: 'cloud-store-id',
  storeId: 'cloud-store-id',
  name: 'المحل السحابي',
  activity: 'grocery',
  role: 'owner',
  ownerUserId: 'current-user',
  syncStatus: 'linked',
  preventNegativeStock: true,
  onboardingCompleted: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
}

describe('اختيار محلات مساحة العمل', () => {
  it('يعرض العضوية السحابية والمحل المحلي المعلّق كخيارين منفصلين دون ربط تلقائي', () => {
    const pendingLocal: Store = {
      ...baseStore,
      id: 'pending-local-id',
      storeId: 'pending-local-id',
      name: 'محل محلي غير مربوط',
      syncStatus: 'pending_link',
    }

    const visible = getAvailableWorkspaceStores(
      [baseStore, pendingLocal],
      new Set([baseStore.id]),
      'current-user',
    )

    expect(visible.map((store) => store.id)).toEqual(['cloud-store-id', 'pending-local-id'])
    expect(visible[0].syncStatus).toBe('linked')
    expect(visible[1]).toMatchObject({
      id: 'pending-local-id',
      ownerUserId: 'current-user',
      syncStatus: 'pending_link',
    })
  })

  it('لا يعرض محلاً محلياً معلّقاً يخص حساباً آخر', () => {
    const otherUserPending: Store = {
      ...baseStore,
      id: 'other-user-local-id',
      storeId: 'other-user-local-id',
      ownerUserId: 'another-user',
      syncStatus: 'pending_link',
    }

    expect(getAvailableWorkspaceStores([otherUserPending], new Set(), 'current-user')).toEqual([])
  })
})

describe('workspace membership isolation', () => {
  it('excludes a linked store when active membership is missing, even for its local owner', () => {
    expect(getAvailableWorkspaceStores([baseStore], new Set(), 'current-user')).toEqual([])
  })
  it('allows a non-owner only through an authorized cloud membership', () => {
    expect(getAvailableWorkspaceStores([baseStore], new Set([baseStore.id]), 'employee')).toEqual([baseStore])
    expect(getAvailableWorkspaceStores([baseStore], new Set(), 'employee')).toEqual([])
  })
  it('excludes incomplete stores even with a cloud membership', () => {
    expect(getAvailableWorkspaceStores([{ ...baseStore, onboardingCompleted: false }], new Set([baseStore.id]), 'current-user')).toEqual([])
  })
})

 describe('signed offline owner store selection',()=>{
  it('requires a linked completed owner store, same account, signed scope and durable cursor',()=>{
    const ids=new Set([baseStore.id])
    expect(getOfflineOwnerStores([baseStore],ids,'current-user',ids)).toEqual([baseStore])
    for(const row of [{...baseStore,role:'cashier' as const},{...baseStore,syncStatus:'pending_link' as const},{...baseStore,ownerUserId:'other'},{...baseStore,onboardingCompleted:false}])
      expect(getOfflineOwnerStores([row],ids,'current-user',ids)).toEqual([])
    expect(getOfflineOwnerStores([baseStore],new Set(),'current-user',ids)).toEqual([])
    expect(getOfflineOwnerStores([baseStore],ids,'current-user',new Set())).toEqual([])
  })
})

it('does not activate an ownerless portable archive even if the ID matches a cloud membership',()=>{
 const imported:Store={...baseStore,syncStatus:'pending_link',ownerUserId:undefined}
 expect(getAvailableWorkspaceStores([imported],new Set([baseStore.id]),'current-user')).toEqual([])
})


describe('server membership and cached workspace boundary', () => {
  it('rejects unknown roles and duplicate memberships', () => {
    expect(() => parseActiveWorkspaceRoles([{store_id: baseStore.id, role: 'admin'}])).toThrow()
    expect(() => parseActiveWorkspaceRoles([{store_id: baseStore.id, role: 'owner'}, {store_id: baseStore.id, role: 'cashier'}])).toThrow()
    expect(parseActiveWorkspaceRoles([{store_id: baseStore.id, role: 'cashier'}]).get(baseStore.id)).toBe('cashier')
  })
  it('accepts the matching legacy owner but rejects a stale privileged cache or missing membership', () => {
    expect(() => assertWorkspaceCacheAccess(baseStore, new Map([[baseStore.id, 'owner']]), 'current-user')).not.toThrow()
    expect(() => assertWorkspaceCacheAccess(baseStore, new Map([[baseStore.id, 'cashier']]), 'employee')).toThrow()
    expect(() => assertWorkspaceCacheAccess(baseStore, new Map([[baseStore.id, 'owner']]), 'other')).toThrow()
    expect(() => assertWorkspaceCacheAccess(baseStore, new Map(), 'current-user')).toThrow()
  })
  it('rejects unscoped staff caches and same-role account switches', () => {
    const staff: Store = {...baseStore, role: 'cashier'}
    const roles = parseActiveWorkspaceRoles([{store_id: staff.id, role: 'cashier'}])
    expect(() => assertWorkspaceCacheAccess(staff, roles, 'employee')).toThrow()
    const scoped: Store = {...staff, cacheAccess: {userId: 'employee', role: 'cashier'}}
    expect(() => assertWorkspaceCacheAccess(scoped, roles, 'employee')).not.toThrow()
    expect(() => assertWorkspaceCacheAccess(scoped, roles, 'other-employee')).toThrow()
    expect(() => assertWorkspaceCacheAccess(scoped, parseActiveWorkspaceRoles([{store_id: staff.id, role:'manager'}]), 'employee')).toThrow()
  })
  it('retains the matching pending local owner without treating it as a cloud membership', () => {
    const pending: Store = {...baseStore, syncStatus: 'pending_link'}
    expect(() => assertWorkspaceCacheAccess(pending, new Map(), 'current-user')).not.toThrow()
    expect(() => assertWorkspaceCacheAccess(pending, new Map(), 'other')).toThrow()
  })
})

describe('running workspace authorization', () => {
  const staff: Store = {...baseStore, role:'cashier', cacheAccess:{userId:'staff',role:'cashier'}}
  it('accepts only the same active actor and role', () => {
    expect(() => assertRunningWorkspaceAccess(staff, 'staff', 'staff', 'cashier', true)).not.toThrow()
    for (const actor of ['other', undefined]) expect(() => assertRunningWorkspaceAccess(staff, 'staff', actor, 'cashier', true)).toThrow(WorkspaceAccessChangedError)
    for (const role of ['manager', 'owner', null]) expect(() => assertRunningWorkspaceAccess(staff, 'staff', 'staff', role, true)).toThrow(WorkspaceAccessChangedError)
    expect(() => assertRunningWorkspaceAccess(staff, 'staff', 'staff', 'cashier', false)).toThrow(WorkspaceAccessChangedError)
  })
  it('preserves the original pending link but denies a missing role after link', () => {
    expect(() => assertRunningWorkspaceAccess({...baseStore,syncStatus:'pending_link'},'current-user','current-user',null,true)).not.toThrow()
    expect(() => assertRunningWorkspaceAccess(baseStore,'current-user','current-user',null,true)).toThrow(WorkspaceAccessChangedError)
    expect(() => assertRunningWorkspaceAccess({...baseStore,syncStatus:'pending_link'},'current-user','current-user','cashier',true)).toThrow(WorkspaceAccessChangedError)
  })
})


describe('concurrent snapshot adoption',()=>{
  it('accepts only the completed cache with matching actor, role and cursor',async()=>{
    const {isCompletedWorkspaceCache}=await import('./workspaceStores')
    const local={id:'shop-a',role:'cashier',onboardingCompleted:true,syncStatus:'linked',cacheAccess:{userId:'user-a',role:'cashier'}} as unknown as import('../domain/types').Store
    const cursor={storeId:'shop-a',revision:0}
    expect(isCompletedWorkspaceCache(local,cursor,'shop-a','user-a','cashier')).toBe(true)
    expect(isCompletedWorkspaceCache(local,cursor,'shop-a','user-b','cashier')).toBe(false)
    expect(isCompletedWorkspaceCache(local,cursor,'shop-a','user-a','manager')).toBe(false)
    expect(isCompletedWorkspaceCache(local,{...cursor,revision:-1},'shop-a','user-a','cashier')).toBe(false)
    expect(isCompletedWorkspaceCache({...local,cacheAccess:undefined},cursor,'shop-a','user-a','cashier')).toBe(false)
    expect(isCompletedWorkspaceCache({...local,syncStatus:'pending_link'},cursor,'shop-a','user-a','cashier')).toBe(false)
  })
})
