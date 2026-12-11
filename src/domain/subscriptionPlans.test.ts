import {describe,it,expect} from 'vitest'
import {SUBSCRIPTION_PLANS,parseActivationDuration,subscriptionDurationLabel} from './subscriptionPlans'
describe('monthly and annual activation durations',()=>{
 it('preserves existing day-based contract',()=>{
  expect(SUBSCRIPTION_PLANS.map(p=>p.days)).toEqual([30,365])
  expect(parseActivationDuration('30')).toBe(30)
  expect(parseActivationDuration('365')).toBe(365)
  expect(parseActivationDuration('90')).toBe(90)
  expect(subscriptionDurationLabel(30)).toContain('شهري')
  expect(subscriptionDurationLabel(365)).toContain('سنوي')
 })
 it('rejects invalid or ambiguous durations',()=>{
  for(const v of ['','0','-1','30.5','1e2','3651'])expect(()=>parseActivationDuration(v)).toThrow()
 })
})
