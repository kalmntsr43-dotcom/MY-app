import {describe,it,expect} from 'vitest'
import {parseActivationCodes,activationCodeStatus,parseSubscriptionEvents} from './subscriptionAdmin'
const id='00000000-0000-4000-8000-000000001001'
const row={id,created_by:id,duration_days:30,max_redemptions:2,redeemed_count:1,created_at:'2026-12-01T00:00:00Z',expires_at:null,is_active:true,code_hash:'never expose'}
describe('subscription admin parsing',()=>{
 it('returns safe metadata and statuses without hash',()=>{
  const [code]=parseActivationCodes([row])
  expect(code.durationDays).toBe(30);expect(JSON.stringify(code)).not.toContain('never expose')
  expect(activationCodeStatus(code)).toBe('available')
  expect(activationCodeStatus({...code,active:false})).toBe('disabled')
  expect(activationCodeStatus({...code,redeemedCount:2})).toBe('exhausted')
  expect(activationCodeStatus({...code,expiresAt:'2026-12-01T00:00:00Z'},Date.parse('2026-12-02'))).toBe('expired')
 })
 it('rejects malformed or duplicate rows',()=>{
  for(const value of [[row,row],[{...row,redeemed_count:3}],[{...row,duration_days:0}],[{...row,created_at:'bad'}]])expect(()=>parseActivationCodes(value)).toThrow()
 })
 it('validates audit actions and omits arbitrary private details',()=>{
  const event={id,actor_user_id:id,target_user_id:null,activation_code_id:id,action:'code_created',created_at:row.created_at,details:{secret:'never expose'}}
  expect(JSON.stringify(parseSubscriptionEvents([event]))).not.toContain('never expose')
  expect(()=>parseSubscriptionEvents([{...event,action:'unknown'}])).toThrow()
 })
})
