import { beforeEach, describe, expect, it, vi } from 'vitest'

const supabaseMocks = vi.hoisted(() => ({
  getSupabaseClient: vi.fn(),
  getActorBoundSupabaseClient: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('./supabaseClient', () => ({
  getSupabaseClient: supabaseMocks.getSupabaseClient,
  getActorBoundSupabaseClient: supabaseMocks.getActorBoundSupabaseClient,
}))

import { activationFailureMessage, getAppAccess, redeemActivationCode } from './accessGuard'

const NOW = '2026-12-08T12:00:00.000Z'

function installRpc(data: unknown, error: unknown = null) {
  supabaseMocks.rpc.mockResolvedValue({ data, error })
  supabaseMocks.getSupabaseClient.mockReturnValue({ rpc: supabaseMocks.rpc })
}

describe('account-bound access gate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    installRpc([{
      status: 'active',
      access_mode: 'trial',
      trial_started_at: NOW,
      trial_days: 30,
      remaining_days: 30,
      subscription_until: null,
      is_allowed: true,
    }])
  })

  it('reads the 30-day trial from the authenticated account RPC', async () => {
    await expect(getAppAccess()).resolves.toMatchObject({
      status: 'active',
      accessMode: 'trial',
      trialDays: 30,
      remainingDays: 30,
      isAllowed: true,
    })
    expect(supabaseMocks.rpc).toHaveBeenCalledWith('get_my_account_access')
  })

  it('recognizes an active paid subscription', async () => {
    installRpc([{
      status: 'active',
      access_mode: 'subscription',
      trial_started_at: NOW,
      trial_days: 30,
      remaining_days: 365,
      subscription_until: '2027-12-08T12:00:00.000Z',
      is_allowed: true,
    }])
    await expect(getAppAccess()).resolves.toMatchObject({
      accessMode: 'subscription',
      isAllowed: true,
    })
  })

  it('blocks an expired account without deleting its local data', async () => {
    installRpc([{
      status: 'active',
      access_mode: 'expired',
      trial_started_at: '2026-10-01T12:00:00.000Z',
      trial_days: 30,
      remaining_days: 0,
      subscription_until: null,
      is_allowed: false,
    }])
    await expect(getAppAccess()).resolves.toMatchObject({
      accessMode: 'expired',
      remainingDays: 0,
      isAllowed: false,
    })
  })

  it('honors a server-side account block', async () => {
    installRpc([{
      status: 'blocked',
      access_mode: 'blocked',
      trial_started_at: NOW,
      trial_days: 30,
      remaining_days: 30,
      subscription_until: null,
      is_allowed: false,
    }])
    await expect(getAppAccess()).resolves.toMatchObject({
      status: 'blocked',
      accessMode: 'blocked',
      isAllowed: false,
    })
  })

  it('fails closed when the server does not return a valid entitlement', async () => {
    installRpc([])
    await expect(getAppAccess()).rejects.toThrow('لم تُرجع قاعدة البيانات حالة اشتراك الحساب.')
  })

  it('rejects an invalid subscription date returned by the server', async () => {
    installRpc([{
      status: 'active', access_mode: 'subscription', trial_started_at: NOW,
      trial_days: 30, remaining_days: 5, subscription_until: 'not-a-date', is_allowed: true,
    }])
    await expect(getAppAccess()).rejects.toThrow('تاريخ الاشتراك في الحساب غير صالح.')
  })

  it('fails closed when access mode contradicts the account status', async () => {
    installRpc([{
      status: 'blocked', access_mode: 'trial', trial_started_at: NOW,
      trial_days: 30, remaining_days: 5, subscription_until: null, is_allowed: true,
    }])
    await expect(getAppAccess()).rejects.toThrow('بيانات صلاحية الحساب متعارضة.')
  })

  it('rejects a trial start timestamp in the future', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString()
    installRpc([{
      status: 'active', access_mode: 'trial', trial_started_at: future,
      trial_days: 30, remaining_days: 30, subscription_until: null, is_allowed: true,
    }])
    await expect(getAppAccess()).rejects.toThrow('تاريخ بدء التجربة لا يمكن أن يكون في المستقبل.')
  })

  it('rejects subscription mode without a future subscription end', async () => {
    installRpc([{
      status: 'active', access_mode: 'subscription', trial_started_at: NOW,
      trial_days: 30, remaining_days: 30, subscription_until: null, is_allowed: true,
    }])
    await expect(getAppAccess()).rejects.toThrow('بيانات صلاحية الحساب متعارضة.')
  })

  it('rejects an expired mode with remaining access days', async () => {
    installRpc([{
      status: 'active', access_mode: 'expired', trial_started_at: '2026-10-01T12:00:00.000Z',
      trial_days: 30, remaining_days: 1, subscription_until: null, is_allowed: false,
    }])
    await expect(getAppAccess()).rejects.toThrow('بيانات صلاحية الحساب متعارضة.')
  })

  it('rejects trial durations outside the server contract', async () => {
    installRpc([{
      status: 'active', access_mode: 'trial', trial_started_at: NOW,
      trial_days: 999, remaining_days: 5, subscription_until: null, is_allowed: true,
    }])
    await expect(getAppAccess()).rejects.toThrow('مدة التجربة المتبقية في الحساب غير صالحة.')
  })

  it('redeems an activation code through the server and refreshes the entitlement', async () => {
    supabaseMocks.rpc
      .mockResolvedValueOnce({ data: '2027-12-08T12:00:00.000Z', error: null })
      .mockResolvedValueOnce({
        data: [{
          status: 'active',
          access_mode: 'subscription',
          trial_started_at: NOW,
          trial_days: 30,
          remaining_days: 365,
          subscription_until: '2027-12-08T12:00:00.000Z',
          is_allowed: true,
        }],
        error: null,
      })
    await expect(redeemActivationCode('  ABCD1234  ')).resolves.toMatchObject({
      accessMode: 'subscription',
      isAllowed: true,
    })
    expect(supabaseMocks.rpc).toHaveBeenNthCalledWith(1, 'redeem_activation_code', {
      p_code: 'ABCD1234',
    })
    expect(supabaseMocks.rpc).toHaveBeenNthCalledWith(2, 'get_my_account_access')
  })

  it('rejects an empty activation code before calling the server', async () => {
    await expect(redeemActivationCode('   ')).rejects.toThrow('أدخل كود التفعيل أولاً.')
    expect(supabaseMocks.rpc).not.toHaveBeenCalled()
  })
})


it('rejects denied trial mode rather than trusting a contradictory entitlement',async()=>{
  installRpc([{status:'active',access_mode:'trial',trial_started_at:NOW,trial_days:30,remaining_days:30,subscription_until:null,is_allowed:false}])
  await expect(getAppAccess()).rejects.toThrow('بيانات صلاحية الحساب متعارضة.')
})
it('binds activation and its receipt to the same captured actor client',async()=>{
  const rpc=vi.fn().mockResolvedValueOnce({data:'2027-12-08T12:00:00Z',error:null}).mockResolvedValueOnce({data:[{status:'active',access_mode:'subscription',trial_started_at:NOW,trial_days:30,remaining_days:365,subscription_until:'2027-12-08T12:00:00Z',is_allowed:true}],error:null})
  supabaseMocks.getActorBoundSupabaseClient.mockResolvedValue({rpc})
  await expect(redeemActivationCode('CODE','account-a')).resolves.toMatchObject({isAllowed:true})
  expect(supabaseMocks.getActorBoundSupabaseClient).toHaveBeenCalledWith('account-a')
  expect(rpc).toHaveBeenNthCalledWith(2,'get_my_account_access')
})


it('provides safe actionable activation failures without echoing code or server payload',()=>{
 expect(activationFailureMessage({code:'23505',message:'secret code'})).toContain('سبق استخدام')
 expect(activationFailureMessage({code:'22023',message:'secret code'})).not.toContain('secret code')
 expect(activationFailureMessage({code:'42501'})).toContain('الإدارة')
 expect(activationFailureMessage({code:'other',message:'secret'})).toBeNull()
})
