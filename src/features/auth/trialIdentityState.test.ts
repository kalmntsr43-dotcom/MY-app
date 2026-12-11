import {describe,it,expect} from 'vitest'
import {trialIdentityStep} from './trialIdentityState'
describe('same-account trial conversion',()=>{
 it('requires email linking before password',()=>{
  expect(trialIdentityStep({is_anonymous:true},false)).toBe('email')
  expect(trialIdentityStep({is_anonymous:true,email:'pending@example.test'},true)).toBe('email')
  expect(trialIdentityStep({is_anonymous:false,email:'pending@example.test'},true)).toBe('none')
  expect(trialIdentityStep({is_anonymous:false,email:'confirmed@example.test',email_confirmed_at:'2026-12-01T00:00:00Z'},true)).toBe('password')
 })
 it('does not offer new password to ordinary registered accounts without a pending hint',()=>{
  expect(trialIdentityStep({is_anonymous:false,email:'confirmed@example.test',email_confirmed_at:'2026-12-01T00:00:00Z'},false)).toBe('none')
 })
})
