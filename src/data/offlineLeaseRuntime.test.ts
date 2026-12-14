import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks=vi.hoisted(()=>({device:vi.fn(),verify:vi.fn(),bound:vi.fn(),invoke:vi.fn()}))
vi.mock('./deviceIdentity',()=>({getStableDeviceId:mocks.device}))
vi.mock('./offlineLease',()=>({verifyOfflineLease:mocks.verify}))
vi.mock('../supabaseClient',()=>({getActorBoundSupabaseClient:mocks.bound}))
import {clearOfflineLease,issueOfflineLease,readOfflineLease} from './offlineLeaseRuntime'
const key='daftar-offline-owner-lease-v1'
const store=new Map<string,string>()
const network={onLine:false}
const now=1797000000000
const raw=(token:string)=>JSON.stringify({token,lastSeenAt:now})
const lease={userId:'owner-a',expiresAt:now+60000}
function deferred<T>() {
 let resolve!:(value:T)=>void
 const promise=new Promise<T>(yes=>{resolve=yes})
 return {promise,resolve}
}
beforeEach(()=>{
 vi.resetAllMocks()
 vi.stubEnv('VITE_OFFLINE_LEASE_PUBLIC_JWK',JSON.stringify({kty:'EC',crv:'P-256'}))
 vi.stubEnv('VITE_SUPABASE_URL','https://example.supabase.co')
 vi.stubGlobal('navigator',network)
 vi.stubGlobal('localStorage',{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v),removeItem:(k:string)=>store.delete(k)})
 vi.spyOn(Date,'now').mockReturnValue(now)
 network.onLine=false
 clearOfflineLease()
 store.set(key,raw('old'))
 mocks.device.mockResolvedValue('device')
 mocks.verify.mockResolvedValue(lease)
 mocks.bound.mockResolvedValue({functions:{invoke:mocks.invoke}})
 mocks.invoke.mockResolvedValue({data:{token:'new'},error:null})
})
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();store.clear()})
describe('SEC02-004 offline authorization request lifetime',()=>{
 it('does not recreate a cleared lease after delayed signature verification',async()=>{
  const pending=deferred<typeof lease>()
  mocks.verify.mockReturnValue(pending.promise)
  const read=readOfflineLease('owner-a')
  await vi.waitFor(()=>expect(mocks.verify).toHaveBeenCalled())
  clearOfflineLease()
  pending.resolve(lease)
  expect(await read).toBeNull()
  expect(store.has(key)).toBe(false)
 })
 it('does not overwrite a replacement stored during verification',async()=>{
  const pending=deferred<typeof lease>()
  mocks.verify.mockReturnValue(pending.promise)
  const read=readOfflineLease('owner-a')
  await vi.waitFor(()=>expect(mocks.verify).toHaveBeenCalled())
  store.set(key,raw('replacement'))
  pending.resolve(lease)
  expect(await read).toBeNull()
  expect(store.get(key)).toBe(raw('replacement'))
 })
 it('does not clear a replacement on a stale invalid read',async()=>{
  const pending=deferred<typeof lease>()
  mocks.verify.mockReturnValue(pending.promise.then(()=>{throw Error('invalid signature')}))
  const read=readOfflineLease('owner-a')
  await vi.waitFor(()=>expect(mocks.verify).toHaveBeenCalled())
  store.set(key,raw('replacement'))
  pending.resolve(lease)
  expect(await read).toBeNull()
  expect(store.get(key)).toBe(raw('replacement'))
 })
 it('issues only through the verified actor and discards a revoked pending issuance',async()=>{
  network.onLine=true
  const pending=deferred<typeof lease>()
  mocks.verify.mockReturnValue(pending.promise)
  const issue=issueOfflineLease('owner-a',()=>true)
  await vi.waitFor(()=>expect(mocks.verify).toHaveBeenCalled())
  expect(mocks.bound).toHaveBeenCalledWith('owner-a')
  clearOfflineLease()
  pending.resolve(lease)
  await issue
  expect(store.has(key)).toBe(false)
 })
 it('rejects a read completing after expiry or reconnection',async()=>{
  for(const reconnect of [false,true]){
   network.onLine=false
   vi.mocked(Date.now).mockReturnValue(now)
   store.set(key,raw('old'))
   mocks.verify.mockClear()
   const pending=deferred<typeof lease>()
   mocks.verify.mockReturnValue(pending.promise)
   const read=readOfflineLease('owner-a')
   await vi.waitFor(()=>expect(mocks.verify).toHaveBeenCalled())
   if(reconnect)network.onLine=true
   else vi.mocked(Date.now).mockReturnValue(lease.expiresAt)
   pending.resolve(lease)
   expect(await read).toBeNull()
  }
 })
 it('preserves the normal valid read and issue paths',async()=>{
  expect(await readOfflineLease('owner-a')).toEqual(lease)
  network.onLine=true
  await issueOfflineLease('owner-a',()=>true)
  expect(store.get(key)).toBe(raw('new'))
 })
})
