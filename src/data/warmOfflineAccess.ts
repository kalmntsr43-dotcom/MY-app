import type { AccessState } from '../accessGuard'
import { OFFLINE_LEASE_MAX_MS } from './offlineLease'

/** A live, server-verified owner session may retain its already-open local workspace
 * for at most the signed cold-start lease duration and never past its entitlement.
 * This grant is memory-only; it is not a substitute for a signed cold-start lease.
 */
export interface WarmOfflineGrant {
  userId:string
  issuedAt:number
  expiresAt:number
  issuedMonotonic:number
  expiresMonotonic:number
}

export function createWarmOfflineGrant(userId:string,state:AccessState,now:number,monotonic:number):WarmOfflineGrant|null {
  if(!userId||state.status!=='active'||state.isAllowed!==true||!Number.isSafeInteger(now)||!Number.isFinite(monotonic)||monotonic<0)return null
  const deadline=state.accessMode==='subscription'&&state.subscriptionUntil?Date.parse(state.subscriptionUntil):
    state.accessMode==='trial'&&Number.isSafeInteger(state.trialDays)&&state.trialDays>=0&&state.trialDays<=365?
      Date.parse(state.trialStartedAt)+state.trialDays*86400000:NaN
  if(!Number.isSafeInteger(deadline)||deadline<=now)return null
  const expiresAt=Math.min(deadline,now+OFFLINE_LEASE_MAX_MS)
  return {userId,issuedAt:now,expiresAt,issuedMonotonic:monotonic,expiresMonotonic:monotonic+expiresAt-now}
}

export function validWarmOfflineGrant(grant:WarmOfflineGrant|null,userId:string,now:number,monotonic:number):boolean {
  return Boolean(grant&&grant.userId===userId&&Number.isSafeInteger(now)&&Number.isFinite(monotonic)&&
    now>=grant.issuedAt&&now<grant.expiresAt&&monotonic>=grant.issuedMonotonic&&monotonic<grant.expiresMonotonic)
}
