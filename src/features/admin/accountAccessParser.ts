export interface AccountAccessRow {
  is_test_account?: boolean
  is_admin?: boolean
  user_id: string
  email: string
  status: 'active' | 'blocked'
  trial_started_at: string
  trial_days: number
  subscription_until: string | null
  remaining_days: number
  access_mode: 'trial' | 'subscription' | 'expired' | 'blocked'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
}

export function parseAccountAccessRows(value: unknown, now = Date.now()): AccountAccessRow[] {
  if (!Array.isArray(value)) {
    throw new Error('صيغة قائمة حسابات المستخدمين غير صالحة.')
  }

  const seen = new Set<string>()
  return value.map((item, index) => {
    if (!isRecord(item)) {
      throw new Error(`سجل الحساب رقم ${index + 1} غير صالح.`)
    }

    const {
      user_id: userId,
      email,
      status,
      trial_started_at: trialStartedAt,
      trial_days: trialDays,
      subscription_until: subscriptionUntil,
      remaining_days: remainingDays,
      access_mode: accessMode,
    } = item

    if (!isUuid(userId) || seen.has(userId)) {
      throw new Error(`معرّف الحساب رقم ${index + 1} غير صالح أو مكرر.`)
    }
    seen.add(userId)

    if (typeof email !== 'string' ||
      (status !== 'active' && status !== 'blocked') ||
      !isTimestamp(trialStartedAt) ||
      Date.parse(trialStartedAt) > now ||
      typeof trialDays !== 'number' || !Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365 ||
      typeof remainingDays !== 'number' || !Number.isInteger(remainingDays) || remainingDays < 0 ||
      (subscriptionUntil !== null && !isTimestamp(subscriptionUntil)) ||
      !['trial', 'subscription', 'expired', 'blocked'].includes(String(accessMode))) {
      throw new Error(`بيانات الحساب رقم ${index + 1} غير مكتملة أو غير صالحة.`)
    }

    const subscriptionEnd = typeof subscriptionUntil === 'string' ? Date.parse(subscriptionUntil) : null
    const consistent =
      (status === 'blocked') === (accessMode === 'blocked') &&
      (accessMode !== 'expired' || remainingDays === 0) &&
      (accessMode !== 'trial' || (remainingDays > 0 && (subscriptionEnd === null || subscriptionEnd <= now))) &&
      (accessMode !== 'subscription' || (subscriptionEnd !== null && subscriptionEnd > now && remainingDays > 0))

    if (!consistent) {
      throw new Error(`حالة صلاحية الحساب رقم ${index + 1} متعارضة.`)
    }

    if ((item.is_test_account !== undefined && typeof item.is_test_account !== 'boolean') || (item.is_admin !== undefined && typeof item.is_admin !== 'boolean')) throw new Error('تصنيف الحساب غير صالح.')
    return {
      ...(typeof item.is_test_account === 'boolean' ? { is_test_account: item.is_test_account } : {}),
      ...(typeof item.is_admin === 'boolean' ? { is_admin: item.is_admin } : {}),
      user_id: userId,
      email,
      status,
      trial_started_at: trialStartedAt,
      trial_days: trialDays,
      subscription_until: typeof subscriptionUntil === 'string' ? subscriptionUntil : null,
      remaining_days: remainingDays,
      access_mode: accessMode as AccountAccessRow['access_mode'],
    }
  })
}

export function isAccountExpiringSoon(account: AccountAccessRow): boolean {
  return (account.access_mode === 'trial' || account.access_mode === 'subscription') &&
    account.remaining_days > 0 && account.remaining_days <= 7
}

export function filterAccountAccessRows(accounts: AccountAccessRow[], search: string, filter: string): AccountAccessRow[] {
  const query = search.trim().toLowerCase()
  return accounts.filter(account =>
    (filter === 'all' || account.access_mode === filter || (filter === 'expiring' && isAccountExpiringSoon(account))) &&
    (!query || account.email.toLowerCase().includes(query) || account.user_id.toLowerCase().includes(query))
  )
}
