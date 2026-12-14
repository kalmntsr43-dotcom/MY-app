import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
const mocks=vi.hoisted(()=>({bound:vi.fn(),from:vi.fn(),select:vi.fn(),eq:vi.fn(),getSession:vi.fn()}))
vi.mock('../supabaseClient',()=>({
 getActorBoundSupabaseClient:mocks.bound,
 getSupabaseClient:()=>({auth:{getSession:mocks.getSession}}),
}))
import {verifyOnlineWorkspaceDatabase} from './workspaceDatabaseScope'
const alice='00000000-0000-4000-8000-000000000101'
const bob='00000000-0000-4000-8000-000000000102'
const store='10000000-0000-4000-8000-000000000101'
const net={onLine:true}
const save=vi.fn(),reload=vi.fn()
const unavailable={ready:false,legacyOwner:false,hasMemberships:false}
let stored:string|null=null
beforeEach(()=>{
 vi.resetAllMocks()
 net.onLine=true
 stored=null
 vi.stubGlobal('navigator',net)
 vi.stubGlobal('sessionStorage',{getItem:()=>stored,setItem:(key:string,value:string)=>{stored=value;save(key,value)}})
 vi.stubGlobal('window',{location:{reload}})
 mocks.bound.mockResolvedValue({from:mocks.from})
 mocks.from.mockReturnValue({select:mocks.select})
 mocks.select.mockReturnValue({eq:mocks.eq})
 mocks.eq.mockResolvedValue({data:[{store_id:store,role:'owner',status:'active'}],error:null})
 mocks.getSession.mockResolvedValue({data:{session:{user:{id:alice}}},error:null})
})
afterEach(()=>vi.unstubAllGlobals())
describe('SEC02-005 membership scope identity boundary',()=>{
 it('reads memberships with the original actor token and verifies the current session',async()=>{
  expect(await verifyOnlineWorkspaceDatabase(alice,()=>true)).toEqual({ready:true,legacyOwner:true,hasMemberships:true})
  expect(mocks.bound).toHaveBeenCalledWith(alice)
  expect(mocks.eq).toHaveBeenCalledWith('user_id',alice)
  expect(mocks.getSession).toHaveBeenCalledTimes(1)
  expect(reload).not.toHaveBeenCalled()
 })
 it('never requests memberships when the actor changes before the bound client resolves',async()=>{
  let active=true
  mocks.bound.mockImplementation(async()=>{active=false;return {from:mocks.from}})
  expect(await verifyOnlineWorkspaceDatabase(alice,()=>active)).toEqual(unavailable)
  expect(mocks.from).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
 })
 it('does not open or switch databases after a session identity change',async()=>{
  mocks.eq.mockResolvedValue({data:[{store_id:store,role:'cashier',status:'active'}],error:null})
  mocks.getSession.mockResolvedValue({data:{session:{user:{id:bob}}},error:null})
  expect(await verifyOnlineWorkspaceDatabase(alice,()=>true)).toEqual(unavailable)
  expect(save).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
 })
 it('does not install a membership scope after disconnect during a read',async()=>{
  mocks.eq.mockImplementation(async()=>{net.onLine=false;return {data:[],error:null}})
  expect(await verifyOnlineWorkspaceDatabase(alice,()=>true)).toEqual(unavailable)
  expect(mocks.getSession).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
 })
 it('rejects a stale request before starting any network operation',async()=>{
  expect(await verifyOnlineWorkspaceDatabase(alice,()=>false)).toEqual(unavailable)
  expect(mocks.bound).not.toHaveBeenCalled()
 })
})
