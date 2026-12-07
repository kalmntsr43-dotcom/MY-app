import { getSupabaseClient } from '../supabaseClient'
import type { Store } from '../domain/types'

interface CloudStoreInput {
  name: string
  activity: Store['activity']
  preventNegativeStock: boolean
}

export async function ensureCloudStore(input: CloudStoreInput): Promise<{ id: string; ownerUserId: string }> {
  const client = getSupabaseClient()
  const { data: authData, error: authError } = await client.auth.getUser()
  if (authError) throw authError
  const user = authData.user
  if (!user) throw new Error('يجب تسجيل الدخول قبل إنشاء المحل.')

  const { data: membership, error: membershipError } = await client
    .from('store_memberships')
    .select('store_id, role')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle()
  if (membershipError) throw membershipError

  if (membership && membership.role !== 'owner') {
    throw new Error('هذا الحساب عضو في محل آخر. لا يمكن إنشاء محل جديد من هذا الحساب حالياً.')
  }

  if (membership?.store_id) {
    const { data, error } = await client
      .from('stores')
      .update({
        name: input.name,
        activity: input.activity,
        prevent_negative_stock: input.preventNegativeStock,
        onboarding_completed: true,
      })
      .eq('id', membership.store_id)
      .select('id')
      .single()
    if (error) throw error
    return { id: data.id, ownerUserId: user.id }
  }

  const { data, error } = await client
    .from('stores')
    .insert({
      owner_user_id: user.id,
      name: input.name,
      activity: input.activity,
      prevent_negative_stock: input.preventNegativeStock,
      onboarding_completed: true,
      currency_code: 'YER',
    })
    .select('id')
    .single()
  if (error) throw error
  return { id: data.id, ownerUserId: user.id }
}
