import {describe,it,expect} from 'vitest'
import {googleEnabled,checkedOAuthUrl,oauthCallbackFailed} from './googleAuth'
describe('Google OAuth contract',()=>{
 it('only enables a provider explicitly advertised by Auth',()=>{
  expect(googleEnabled({external:{google:true}})).toBe(true)
  for(const input of [null,{}, {external:{google:'true'}},{external:{google:false}}])expect(googleEnabled(input)).toBe(false)
 })
 it('uses only the project Auth authorize URL with Google provider',()=>{
  const project='https://example.supabase.co'
  expect(checkedOAuthUrl(project+'/auth/v1/authorize?provider=google',project)).toContain('provider=google')
  for(const url of ['https://evil.example/auth/v1/authorize?provider=google',project+'/wrong?provider=google',project+'/auth/v1/authorize?provider=github'])expect(()=>checkedOAuthUrl(url,project)).toThrow()
 })
 it('detects callback failures without inspecting or displaying raw descriptions',()=>{
  expect(oauthCallbackFailed('?error=access_denied','')).toBe(true)
  expect(oauthCallbackFailed('','#error_code=unexpected_failure')).toBe(true)
  expect(oauthCallbackFailed('','#access_token=example')).toBe(false)
 })
})
