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

  // First-store creation goes through a narrowly scoped RPC. This avoids
  // depending on an INSERT ... RETURNING policy interaction with the
  // AFTER INSERT membership trigger while keeping RLS enabled.
  const { data: storeId, error: createError } = await client.rpc(
    'create_store_for_current_user',
    {
      p_name: input.name,
      p_activity: input.activity,
      p_prevent_negative_stock: input.preventNegativeStock,
    },
  )

  if (createError) throw createError
  if (typeof storeId !== 'string' || !storeId) {
    throw new Error('لم تُرجع قاعدة البيانات معرّف المحل بعد إنشائه.')
  }

  return { id: storeId, ownerUserId: user.id }
}
