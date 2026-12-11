import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
const mocks=vi.hoisted(()=>({getStore:vi.fn(),getSession:vi.fn(),rpc:vi.fn(),bind:vi.fn()}))
vi.mock('./db',()=>({db:{stores:{get:mocks.getStore}}}))
vi.mock('../supabaseClient',()=>({
  getSupabaseClient:()=>({auth:{getSession:mocks.getSession}}),
  getActorBoundSupabaseClient:mocks.bind,
}))
import {openVerifiedWorkspaceCloud} from './verifiedWorkspaceCloud'
import {WorkspaceAccessChangedError} from './workspaceStores'
const cashier={id:'store-a',role:'cashier',syncStatus:'linked',cacheAccess:{userId:'staff-a',role:'cashier'}}
const session=(id:string)=>({data:{session:{user:{id}}},error:null})
describe('verified direct business calls',()=>{
  beforeEach(()=>{
    vi.resetAllMocks()
    vi.stubGlobal('navigator',{onLine:true})
    mocks.getStore.mockResolvedValue(cashier)
    mocks.getSession.mockResolvedValue(session('staff-a'))
    mocks.rpc.mockResolvedValue({data:'cashier',error:null})
    mocks.bind.mockResolvedValue({rpc:mocks.rpc})
  })
  afterEach(()=>vi.unstubAllGlobals())
  it('never obtains a client for an unauthorized payroll role',async()=>{
    await expect(openVerifiedWorkspaceCloud('store-a',['owner','manager'])).rejects.toBeInstanceOf(WorkspaceAccessChangedError)
    expect(mocks.bind).not.toHaveBeenCalled()
  })
  it('binds the exact actor and refuses changed session or changed role after a request',async()=>{
    const {verify}=await openVerifiedWorkspaceCloud('store-a',['owner','manager','cashier'])
    expect(mocks.bind).toHaveBeenCalledExactlyOnceWith('staff-a')
    mocks.getSession.mockResolvedValueOnce(session('staff-b'))
    await expect(verify()).rejects.toBeInstanceOf(WorkspaceAccessChangedError)
    mocks.rpc.mockResolvedValueOnce({data:'manager',error:null})
    await expect(verify()).rejects.toBeInstanceOf(WorkspaceAccessChangedError)
    mocks.rpc.mockResolvedValueOnce({data:null,error:null})
    await expect(verify()).rejects.toBeInstanceOf(WorkspaceAccessChangedError)
  })
  it('fails closed on offline, incomplete, or unattributed staff caches',async()=>{
    vi.stubGlobal('navigator',{onLine:false})
    await expect(openVerifiedWorkspaceCloud('store-a',['cashier'])).rejects.toThrow()
    vi.stubGlobal('navigator',{onLine:true})
    mocks.getStore.mockResolvedValueOnce({...cashier,cacheAccess:undefined})
    await expect(openVerifiedWorkspaceCloud('store-a',['cashier'])).rejects.toThrow()
    mocks.getStore.mockResolvedValueOnce({...cashier,syncStatus:'pending_link'})
    await expect(openVerifiedWorkspaceCloud('store-a',['cashier'])).rejects.toThrow()
    expect(mocks.bind).not.toHaveBeenCalled()
  })
})
