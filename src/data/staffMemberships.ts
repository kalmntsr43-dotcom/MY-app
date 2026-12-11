import { getSupabaseClient } from '../supabaseClient'
import type { Role, Store } from '../domain/types'

export interface StaffMembership {
  id: string
  userId: string
  role: Role
  status: 'active' | 'invited' | 'suspended'
  updatedAt: string
}

export function parseStaffMemberships(data: unknown, storeId: string, ownerId: string): StaffMembership[] {
  if (!Array.isArray(data)) throw new Error('استجابة عضويات المحل غير صالحة.')
  const ids = new Set<string>()
  const users = new Set<string>()
  const rows = data.map((value: unknown): StaffMembership => {
    if (!value || typeof value !== 'object') throw new Error('بيانات عضوية المحل غير صالحة.')
    const row = value as Record<string, unknown>
    const {id, user_id: userId, role, status, updated_at: updatedAt} = row
    if (typeof id !== 'string' || !id.trim() || typeof userId !== 'string' || !userId.trim() ||
        row.store_id !== storeId || ids.has(id) || users.has(userId) ||
        typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt)) ||
        (role !== 'owner' && role !== 'manager' && role !== 'cashier') ||
        (status !== 'active' && status !== 'invited' && status !== 'suspended') ||
        (role === 'owner' && (userId !== ownerId || status !== 'active'))) {
      throw new Error('توجد عضوية غير متطابقة مع المحل أو المالك؛ أوقفنا عرض الحسابات.')
    }
    ids.add(id)
    users.add(userId)
    return {id, userId, role, status, updatedAt}
  })
  if (!rows.some(row => row.userId === ownerId && row.role === 'owner' && row.status === 'active')) {
    throw new Error('لم تُثبت الاستجابة عضوية مالك المحل الحالية.')
  }
  return rows
}

/** Read only the selected tenant's memberships using existing owner RLS.
 * Never use an administrative key or infer server authorization from a local role.
 */
async function verifiedStaffOwner(store: Store) {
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
  return {client, ownerId, verifyOwner}
}

export async function readStaffMemberships(store: Store): Promise<StaffMembership[]> {
  const {client,ownerId,verifyOwner} = await verifiedStaffOwner(store)
  const {data,error} = await client.from('store_memberships')
    .select('id,store_id,user_id,role,status,updated_at')
    .eq('store_id',store.id)
    .order('created_at',{ascending:true})
  if (error) throw new Error('تعذر قراءة عضويات المحل من الخادم.')
  await verifyOwner()
  return parseStaffMemberships(data, store.id, ownerId)
}

export type StaffEditableRole = 'manager' | 'cashier'
export type StaffEditableStatus = 'active' | 'suspended'

export function isEditableStaffMembership(row: StaffMembership): boolean {
  return row.role !== 'owner' && row.status !== 'invited'
}

export async function canManageStaffMemberships(store: Store): Promise<boolean> {
  const {client,verifyOwner} = await verifiedStaffOwner(store)
  const {data,error} = await client.rpc('staff_membership_management_available',{p_store_id:store.id})
  // Older deployments have no mutation capability; stay read-only.
  if (error || data !== true) return false
  await verifyOwner()
  return true
}

export async function updateStaffMembership(store: Store, row: StaffMembership, role: StaffEditableRole, status: StaffEditableStatus): Promise<void> {
  if (!isEditableStaffMembership(row) || !row.updatedAt ||
      (role !== 'manager' && role !== 'cashier') || (status !== 'active' && status !== 'suspended')) {
    throw new Error('لا يمكن تعديل هذه العضوية.')
  }
  const {client,ownerId,verifyOwner} = await verifiedStaffOwner(store)
  if (row.userId === ownerId) throw new Error('لا يمكن تعديل عضوية المالك.')
  const {data,error} = await client.rpc('update_staff_membership',{
    p_store_id:store.id,p_membership_id:row.id,p_expected_updated_at:row.updatedAt,p_role:role,p_status:status,
  })
  if (error) throw new Error(error.code === '40001' ? 'تغيرت العضوية؛ حدّث القائمة قبل إعادة المحاولة.' : 'لم يتم تأكيد حفظ التغيير. حدّث العضويات للتحقق قبل إعادة المحاولة.')
  await verifyOwner()
  const result = data as Record<string,unknown> | null
  if (!result || result.id !== row.id || result.user_id !== row.userId || result.store_id !== store.id ||
      result.role !== role || result.status !== status ||
      typeof result.updated_at !== 'string' || !Number.isFinite(Date.parse(result.updated_at))) {
    throw new Error('لم تتطابق نتيجة التعديل؛ حدّث العضويات للتحقق من الحالة.')
  }
}
