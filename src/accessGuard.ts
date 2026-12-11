import { getActorBoundSupabaseClient, getSupabaseClient } from './supabaseClient'

export interface AccessState {
  status: 'active' | 'blocked'
  accessMode: 'trial' | 'subscription' | 'expired' | 'blocked'
  trialStartedAt: string
  trialDays: number
  remainingDays: number
  subscriptionUntil: string | null
  isAllowed: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseAccessState(value: unknown): AccessState {
  const record = Array.isArray(value) ? value[0] : value
  if (!isRecord(record)) {
    throw new Error('لم تُرجع قاعدة البيانات حالة اشتراك الحساب.')
  }
  const status = record.status
  const accessMode = record.access_mode
  const trialStartedAt = record.trial_started_at
  const trialDays = Number(record.trial_days)
  const remainingDays = Number(record.remaining_days)
  const subscriptionUntil = record.subscription_until
  if (status !== 'active' && status !== 'blocked') {
    throw new Error('حالة اشتراك الحساب غير معروفة.')
  }
  if (!['trial', 'subscription', 'expired', 'blocked'].includes(String(accessMode))) {
    throw new Error('نوع صلاحية الحساب غير معروف.')
  }
  if (typeof trialStartedAt !== 'string' || !Number.isFinite(Date.parse(trialStartedAt))) {
    throw new Error('تاريخ بدء التجربة في الحساب غير صالح.')
  }
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365 || !Number.isInteger(remainingDays) || remainingDays < 0) {
    throw new Error('مدة التجربة المتبقية في الحساب غير صالحة.')
  }
  if (subscriptionUntil !== null && subscriptionUntil !== undefined && (typeof subscriptionUntil !== 'string' || !Number.isFinite(Date.parse(subscriptionUntil)))) {
    throw new Error('تاريخ الاشتراك في الحساب غير صالح.')
  }
  if (typeof record.is_allowed !== 'boolean') {
    throw new Error('تعذر التحقق من صلاحية الحساب.')
  }
  const now = Date.now()
  const trialStartMs = Date.parse(trialStartedAt)
  const subscriptionUntilMs = typeof subscriptionUntil === 'string' ? Date.parse(subscriptionUntil) : null
  if (trialStartMs > now) {
    throw new Error('تاريخ بدء التجربة لا يمكن أن يكون في المستقبل.')
  }
  if (
    (status === 'blocked') !== (accessMode === 'blocked') ||
    (record.is_allowed !== (status === 'active' && ['trial', 'subscription'].includes(String(accessMode)))) ||
    (accessMode === 'expired' && (record.is_allowed || remainingDays !== 0)) ||
    (accessMode === 'trial' && (remainingDays === 0 || (subscriptionUntilMs !== null && subscriptionUntilMs > now))) ||
    (accessMode === 'subscription' && (subscriptionUntilMs === null || subscriptionUntilMs <= now || remainingDays === 0))
  ) {
    throw new Error('بيانات صلاحية الحساب متعارضة. أعد المحاولة أو تواصل مع الدعم.')
  }
  return {
    status,
    accessMode: accessMode as AccessState['accessMode'],
    trialStartedAt,
    trialDays,
    remainingDays,
    subscriptionUntil: typeof subscriptionUntil === 'string' ? subscriptionUntil : null,
    isAllowed: record.is_allowed,
  }
}

export async function getAppAccess(expectedUserId?: string): Promise<AccessState> {
  const client = expectedUserId ? await getActorBoundSupabaseClient(expectedUserId) : getSupabaseClient()
  const { data, error } = await client.rpc('get_my_account_access')
  if (error) throw error
  return parseAccessState(data)
}

export async function redeemActivationCode(code: string, expectedUserId?: string): Promise<AccessState> {
  const normalizedCode = code.trim()
  if (!normalizedCode) throw new Error('أدخل كود التفعيل أولاً.')
  const client = expectedUserId ? await getActorBoundSupabaseClient(expectedUserId) : getSupabaseClient()
  const { error } = await client.rpc('redeem_activation_code', {
    p_code: normalizedCode,
  })
  if (error) throw error
  const { data, error: accessError } = await client.rpc('get_my_account_access')
  if (accessError) throw accessError
  return parseAccessState(data)
}

/** Only known server errors are exposed; never echo code text or arbitrary payloads. */
export function activationFailureMessage(error:unknown):string|null{
 if(!isRecord(error))return null
 if(error.code==='23505')return 'سبق استخدام هذا الكود على هذا الحساب. حدّث حالة الاشتراك للتأكد من المدة.'
 if(error.code==='22023')return 'كود التفعيل غير صحيح أو منتهي أو استُنفدت مرات استخدامه.'
 if(error.code==='42501')return 'لا يمكن تفعيل الحساب حاليًا. تحقق من حالته أو تواصل مع الإدارة.'
 return null
}
