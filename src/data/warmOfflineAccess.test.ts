import { describe, expect, it } from 'vitest'
import type { AccessState } from '../accessGuard'
import { OFFLINE_LEASE_MAX_MS } from './offlineLease'
import { createWarmOfflineGrant, validWarmOfflineGrant } from './warmOfflineAccess'

const now=1797000000000
const mono=100
const user='owner-a'
const active:AccessState={status:'active',accessMode:'trial',trialStartedAt:new Date(now-86400000).toISOString(),trialDays:30,remainingDays:29,subscriptionUntil:null,isAllowed:true}
describe('SEC02 live offline owner boundary',()=>{
  it('expires after eight hours even if the account has a longer trial',()=>{
    const grant=createWarmOfflineGrant(user,active,now,mono)
    expect(grant?.expiresAt).toBe(now+OFFLINE_LEASE_MAX_MS)
    expect(validWarmOfflineGrant(grant,user,now+OFFLINE_LEASE_MAX_MS-1,mono+OFFLINE_LEASE_MAX_MS-1)).toBe(true)
    expect(validWarmOfflineGrant(grant,user,now+OFFLINE_LEASE_MAX_MS,mono+OFFLINE_LEASE_MAX_MS)).toBe(false)
  })
  it('never extends past a trial or subscription deadline',()=>{
    const deadline=now+60000
    for(const state of [
      {...active,trialStartedAt:new Date(deadline-30*86400000).toISOString()},
      {...active,accessMode:'subscription' as const,subscriptionUntil:new Date(deadline).toISOString()},
    ]){
      const grant=createWarmOfflineGrant(user,state,now,mono)
      expect(grant?.expiresAt).toBe(deadline)
      expect(validWarmOfflineGrant(grant,user,deadline,mono+60000)).toBe(false)
    }
  })
  it('rejects blocked or expired access, mismatched actor, missing grant and clock rollback',()=>{
    expect(createWarmOfflineGrant(user,{...active,status:'blocked',accessMode:'blocked',isAllowed:false},now,mono)).toBeNull()
    expect(createWarmOfflineGrant(user,{...active,trialStartedAt:new Date(now-31*86400000).toISOString()},now,mono)).toBeNull()
    const grant=createWarmOfflineGrant(user,active,now,mono)
    expect(validWarmOfflineGrant(grant,'owner-b',now,mono)).toBe(false)
    expect(validWarmOfflineGrant(null,user,now,mono)).toBe(false)
    expect(validWarmOfflineGrant(grant,user,now-1,mono+100)).toBe(false)
    expect(validWarmOfflineGrant(grant,user,now+100,mono-1)).toBe(false)
  })
  it('uses elapsed monotonic time even when the wall clock stops advancing',()=>{
    const grant=createWarmOfflineGrant(user,active,now,mono)
    expect(validWarmOfflineGrant(grant,user,now,mono+OFFLINE_LEASE_MAX_MS)).toBe(false)
  })
})
