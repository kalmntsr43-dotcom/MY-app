import { getSupabaseClient } from '../supabaseClient'
import type { Role, Store } from '../domain/types'

export interface StaffMembership {
  id: string
  userId: string
  role: Role
  status: 'active' | 'invited' | 'suspended'
}

export function parseStaffMemberships(data: unknown, storeId: string, ownerId: string): StaffMembership[] {
  if (!Array.isArray(data)) throw new Error('استجابة عضويات المحل غير صالحة.')
  const ids = new Set<string>()
  const users = new Set<string>()
  const rows = data.map((value: unknown): StaffMembership => {
    if (!value || typeof value !== 'object') throw new Error('بيانات عضوية المحل غير صالحة.')
    const row = value as Record<string, unknown>
    const {id, user_id: userId, role, status} = row
    if (typeof id !== 'string' || !id.trim() || typeof userId !== 'string' || !userId.trim() ||
        row.store_id !== storeId || ids.has(id) || users.has(userId) ||
        (role !== 'owner' && role !== 'manager' && role !== 'cashier') ||
        (status !== 'active' && status !== 'invited' && status !== 'suspended') ||
        (role === 'owner' && (userId !== ownerId || status !== 'active'))) {
      throw new Error('توجد عضوية غير متطابقة مع المحل أو المالك؛ أوقفنا عرض الحسابات.')
    }
    ids.add(id)
    users.add(userId)
    return {id, userId, role, status}
  })
  if (!rows.some(row => row.userId === ownerId && row.role === 'owner' && row.status === 'active')) {
    throw new Error('لم تُثبت الاستجابة عضوية مالك المحل الحالية.')
  }
  return rows
}

/** Read only the selected tenant's memberships using existing owner RLS.
 * Never use an administrative key or infer server authorization from a local role.
 */
export async function readStaffMemberships(store: Store): Promise<StaffMembership[]> {
  const ownerId = store.ownerUserId
  if (store.syncStatus !== 'linked' || store.role !== 'owner' || !ownerId ||
      (store.cacheAccess && (store.cacheAccess.userId !== ownerId || store.cacheAccess.role !== 'owner'))) {
    throw new Error('عرض حسابات الموظفين متاح لمالك المحل المرتبط فقط.')
  }
  const client = getSupabaseClient()
  async function verifyOwner() {
    const {data: session, error: sessionError} = await client.auth.getSession()
    if (sessionError || session.session?.user.id !== ownerId) throw new Error('تغير حساب الدخول.')
    const {data: role, error: roleError} = await client.rpc('current_store_role',{p_store_id: store.id})
    if (roleError || role !== 'owner') throw new Error('لم يعد الحساب مالكاً مخولاً للمحل.')
    const {data: confirmed, error: confirmedError} = await client.auth.getSession()
    if (confirmedError || confirmed.session?.user.id !== ownerId) throw new Error('تغير حساب الدخول.')
  }
  await verifyOwner()
  const {data,error} = await client.from('store_memberships')
    .select('id,store_id,user_id,role,status')
    .eq('store_id',store.id)
    .order('created_at',{ascending:true})
  if (error) throw new Error('تعذر قراءة عضويات المحل من الخادم.')
  await verifyOwner()
  return parseStaffMemberships(data, store.id, ownerId)
}
