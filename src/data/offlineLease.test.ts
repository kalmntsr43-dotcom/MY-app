import { describe, expect, it } from 'vitest'
import { OFFLINE_LEASE_MAX_MS, verifyOfflineLease, type OfflineLease } from './offlineLease'
const userId='10000000-0000-4000-8000-000000000001'
const deviceId='20000000-0000-4000-8000-000000000001'
const storeId='30000000-0000-4000-8000-000000000001'
const now=1797000000000
const aud='https://example.supabase.co'
const expected={aud,userId,deviceId,now}
const enc=(value:Uint8Array)=>btoa(String.fromCharCode(...value)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
async function makeLease(patch:Partial<OfflineLease>={}) {
  const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
  const data:OfflineLease={v:1,aud,userId,deviceId,storeIds:[storeId],issuedAt:now-1000,expiresAt:now+1000,...patch}
  const payload=enc(new TextEncoder().encode(JSON.stringify(data)))
  const sig=enc(new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,new TextEncoder().encode(payload))))
  return {data,token:payload+'.'+sig,key:await crypto.subtle.exportKey('jwk',keys.publicKey)}
}
describe('offline owner lease cryptographic boundary',()=>{
  it('accepts a correctly signed lease for the same project, account and device',async()=>{
    const {token,key,data}=await makeLease()
    await expect(verifyOfflineLease(token,key,expected)).resolves.toEqual(data)
  })
  it('rejects a modified signed payload, wrong key or malformed signature',async()=>{
    const {token,key,data}=await makeLease()
    const payload=enc(new TextEncoder().encode(JSON.stringify({...data,expiresAt:now+99999})))
    await expect(verifyOfflineLease(payload+'.'+token.split('.')[1],key,expected)).rejects.toThrow()
    await expect(verifyOfflineLease(token,(await makeLease()).key,expected)).rejects.toThrow()
    await expect(verifyOfflineLease(payload+'.a',key,expected)).rejects.toThrow()
  })
  it('rejects another account, device or project even when the signature is valid',async()=>{
    const {token,key}=await makeLease()
    for(const patch of [{userId:deviceId},{deviceId:userId},{aud:'https://other.supabase.co'}])
      await expect(verifyOfflineLease(token,key,{...expected,...patch})).rejects.toThrow()
  })
  it('rejects expiry, clock rollback, excessive duration, duplicates or empty scopes',async()=>{
    for(const patch of [{expiresAt:now},{issuedAt:now+1},{expiresAt:now+OFFLINE_LEASE_MAX_MS},{storeIds:[]},{storeIds:[storeId,storeId]}]){
      const {token,key}=await makeLease(patch)
      await expect(verifyOfflineLease(token,key,expected)).rejects.toThrow()
    }
  })
})
