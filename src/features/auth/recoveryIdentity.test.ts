import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const auth = vi.hoisted(()=>({getSession:vi.fn(),getUser:vi.fn()}))
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({auth})}))
import { updateVerifiedRecoveryPassword } from '../../supabaseClient'
const original='recovery-account', other='other-account'
const session=(id:string,token:string)=>({data:{session:{user:{id},access_token:token}},error:null})
const fetchMock=vi.fn()
beforeEach(()=>{
  vi.resetAllMocks()
  vi.stubEnv('VITE_SUPABASE_URL','https://example.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY','test-public-key')
  vi.stubGlobal('navigator',{onLine:true})
  vi.stubGlobal('fetch',fetchMock)
  auth.getSession.mockResolvedValue(session(original,'original-token'))
  auth.getUser.mockResolvedValue({data:{user:{id:original}},error:null})
  fetchMock.mockResolvedValue({ok:true,json:async()=>({id:original})})
})
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()})
describe('SEC02 recovery actor boundary',()=>{
  it('sends the captured verified token rather than the mutable singleton token',async()=>{
    await updateVerifiedRecoveryPassword(original,'new-password',()=>true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url,init]=fetchMock.mock.calls[0]
    expect(url).toBe('https://example.supabase.co/auth/v1/user')
    expect(init.headers.Authorization).toBe('Bearer original-token')
    expect(JSON.parse(init.body)).toEqual({password:'new-password'})
  })
  it('never writes when another account is present before verification',async()=>{
    auth.getSession.mockResolvedValue(session(other,'other-token'))
    await expect(updateVerifiedRecoveryPassword(original,'new-password',()=>true)).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('never writes after the recovery generation changes during verification',async()=>{
    let active=true
    auth.getUser.mockImplementation(async()=>{active=false;return {data:{user:{id:original}},error:null}})
    await expect(updateVerifiedRecoveryPassword(original,'new-password',()=>active)).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('does not confirm the result to a different account after a delayed write',async()=>{
    let active=true
    fetchMock.mockImplementation(async()=>{active=false;return {ok:true,json:async()=>({id:original})}})
    await expect(updateVerifiedRecoveryPassword(original,'new-password',()=>active)).rejects.toThrow()
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer original-token')
  })
  it('rejects a returned identity that differs from the original account',async()=>{
    fetchMock.mockResolvedValue({ok:true,json:async()=>({id:other})})
    await expect(updateVerifiedRecoveryPassword(original,'new-password',()=>true)).rejects.toThrow()
  })
})
