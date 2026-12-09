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

  const allowedActivities = new Set<Store['activity']>([
    'grocery', 'electronics', 'clothing', 'perfume', 'household', 'wholesale', 'mixed',
  ])
  const cleanName = input.name.trim()
  if (cleanName.length < 2 || cleanName.length > 160) {
    throw new Error('اسم المحل يجب أن يكون بين حرفين و160 حرفاً.')
  }
  if (!allowedActivities.has(input.activity)) throw new Error('نوع النشاط غير صالح.')

  const { data: memberships, error: membershipError } = await client
    .from('store_memberships')
    .select('store_id, role')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .limit(2)
  if (membershipError) throw membershipError
  if ((memberships ?? []).length > 1) {
    throw new Error('هذا الحساب مرتبط بأكثر من محل. اختر المحل من حسابك قبل إعادة الإعداد.')
  }
  const membership = memberships?.[0]

  if (membership && membership.role !== 'owner') {
    throw new Error('هذا الحساب عضو في محل آخر. لا يمكن إنشاء محل جديد من هذا الحساب حالياً.')
  }

  if (membership?.store_id) {
    const { data: existingStore, error: ownerLookupError } = await client
      .from('stores')
      .select('id, owner_user_id')
      .eq('id', membership.store_id)
      .single()
    if (ownerLookupError) throw ownerLookupError
    if (existingStore.owner_user_id !== user.id) {
      throw new Error('تعذر إثبات ملكية المحل لهذا الحساب؛ أوقفنا تحديث الإعدادات.')
    }

    const { data, error } = await client
      .from('stores')
      .update({
        name: cleanName,
        activity: input.activity,
        prevent_negative_stock: input.preventNegativeStock,
        onboarding_completed: true,
      })
      .eq('id', membership.store_id)
      .select('id, owner_user_id')
      .single()
    if (error) throw error
    if (data.owner_user_id !== user.id) {
      throw new Error('لم يتطابق مالك المحل بعد تحديث بياناته.')
    }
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

  // Verify that the trigger-created owner membership is reflected by the store owner.
  const { data: createdStore, error: verifyError } = await client
    .from('stores')
    .select('id, owner_user_id, currency_code')
    .eq('id', storeId)
    .single()
  if (verifyError) throw verifyError
  if (createdStore.id !== storeId || createdStore.owner_user_id !== user.id || createdStore.currency_code !== 'YER') {
    throw new Error('تم إنشاء المحل لكن تعذر التحقق من ربط المالك أو العملة المعتمدة.')
  }

  return { id: storeId, ownerUserId: user.id }
}
