import { getActorBoundSupabaseClient, getSupabaseClient } from '../supabaseClient'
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
  return {client:await getActorBoundSupabaseClient(ownerId), ownerId, verifyOwner}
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

const AUTH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export interface StaffInvitation {
  id: string
  storeId: string
  storeName: string
  role: StaffEditableRole
  updatedAt: string
  expiresAt: string
}
export function parseStaffInvitations(value: unknown): StaffInvitation[] {
  if (!Array.isArray(value)) throw new Error('استجابة الدعوات غير صالحة.')
  const ids = new Set<string>()
  return value.map((item:unknown)=>{
    if (!item || typeof item!=='object') throw new Error('بيانات الدعوة غير صالحة.')
    const {id,store_id:storeId,store_name:storeName,role,updated_at:updatedAt,expires_at:expiresAt}=item as Record<string,unknown>
    if (typeof id!=='string'||!AUTH_UUID.test(id)||ids.has(id)||typeof storeId!=='string'||!AUTH_UUID.test(storeId)||
        typeof storeName!=='string'||!storeName.trim()||(role!=='manager'&&role!=='cashier')||
        typeof updatedAt!=='string'||!Number.isFinite(Date.parse(updatedAt))||
        typeof expiresAt!=='string'||!Number.isFinite(Date.parse(expiresAt))||Date.parse(expiresAt)<=Date.parse(updatedAt)) {
      throw new Error('بيانات الدعوة غير صالحة.')
    }
    ids.add(id)
    return {id,storeId,storeName,role,updatedAt,expiresAt}
  })
}
async function verifyInvitationActor(expectedUserId:string) {
  const client=getSupabaseClient()
  const {data,error}=await client.auth.getSession()
  if(error||!AUTH_UUID.test(expectedUserId)||data.session?.user.id!==expectedUserId) throw new Error('تغير حساب الدخول.')
  return getActorBoundSupabaseClient(expectedUserId)
}
export async function readMyStaffInvitations(userId:string):Promise<{available:boolean;rows:StaffInvitation[]}> {
  const client=await verifyInvitationActor(userId)
  const {data,error}=await client.rpc('list_my_staff_invitations')
  await verifyInvitationActor(userId)
  if(error?.code==='PGRST202'||error?.code==='42883') return {available:false,rows:[]}
  if(error) throw new Error('تعذر قراءة دعوات حسابك.')
  return {available:true,rows:parseStaffInvitations(data)}
}
export async function createStaffInvitation(store:Store,userId:string,role:StaffEditableRole):Promise<void> {
  const target=userId.trim().toLowerCase()
  if(!AUTH_UUID.test(target)||(role!=='manager'&&role!=='cashier')) throw new Error('أدخل معرّف حساب الموظف واختر دوره.')
  const {client,ownerId,verifyOwner}=await verifiedStaffOwner(store)
  if(target===ownerId) throw new Error('لا يمكنك دعوة حساب المالك نفسه.')
  const {data,error}=await client.rpc('create_staff_invitation',{p_store_id:store.id,p_user_id:target,p_role:role})
  if(error) throw new Error('لم تُؤكد الدعوة. تحقق من المعرّف وراجع العضويات قبل المحاولة مجدداً.')
  await verifyOwner()
  if(!data||data.store_id!==store.id||data.user_id!==target||data.role!==role||data.status!=='invited') throw new Error('لم تتطابق نتيجة الدعوة.')
}
async function sendInvitationResponse(userId:string,storeId:string,id:string,updatedAt:string,action:'accept'|'decline'|'cancel',targetUserId:string) {
  const client=await verifyInvitationActor(userId)
  const {data,error}=await client.rpc('respond_staff_invitation',{
    p_store_id:storeId,p_membership_id:id,p_expected_updated_at:updatedAt,p_action:action,
  })
  if(error) throw new Error(error.message==='staff_invitation_expired'?'انتهت صلاحية الدعوة. اطلب دعوة جديدة.':'لم يتم تأكيد الإجراء. حدّث الدعوات للتحقق قبل إعادة المحاولة.')
  await verifyInvitationActor(userId)
  if(!data||data.id!==id||data.store_id!==storeId||data.user_id!==targetUserId||data.outcome!==action) throw new Error('لم تتطابق نتيجة الدعوة.')
}
export async function respondToMyStaffInvitation(userId:string,row:StaffInvitation,action:'accept'|'decline'):Promise<void> {
  if(action!=='accept'&&action!=='decline') throw new Error('إجراء دعوة غير صالح.')
  await sendInvitationResponse(userId,row.storeId,row.id,row.updatedAt,action,userId)
}
export async function cancelStaffInvitation(store:Store,row:StaffMembership):Promise<void> {
  if(row.status!=='invited'||row.role==='owner') throw new Error('لا يمكن إلغاء هذه العضوية.')
  const {ownerId,verifyOwner}=await verifiedStaffOwner(store)
  await sendInvitationResponse(ownerId,store.id,row.id,row.updatedAt,'cancel',row.userId)
  await verifyOwner()
}

export type StaffAuditAction='staff_membership_updated'|'staff_invitation_created'|'staff_invitation_accept'|'staff_invitation_decline'|'staff_invitation_cancel'
export interface StaffAuditEntry{
  id:string
  actorUserId:string
  action:StaffAuditAction
  entityId:string
  targetUserId:string
  createdAt:string
  role?:StaffEditableRole
  previousRole?:StaffEditableRole
  status?:StaffEditableStatus
  previousStatus?:StaffEditableStatus
}
const AUDIT_ACTIONS:StaffAuditAction[]=['staff_membership_updated','staff_invitation_created','staff_invitation_accept','staff_invitation_decline','staff_invitation_cancel']
export function parseStaffAuditEntries(value:unknown,storeId:string):StaffAuditEntry[]{
  if(!Array.isArray(value))throw new Error('سجل تغييرات العضويات غير صالح.')
  const seen=new Set<string>()
  return value.map((item:unknown)=>{
    if(!item||typeof item!=='object')throw new Error('سجل تغييرات العضويات غير صالح.')
    const row=item as Record<string,unknown>
    const details=row.details as Record<string,unknown>|null
    if(row.store_id!==storeId||row.entity_type!=='store_membership'||typeof row.id!=='string'||!AUTH_UUID.test(row.id)||seen.has(row.id)||
      typeof row.actor_user_id!=='string'||!AUTH_UUID.test(row.actor_user_id)||typeof row.entity_id!=='string'||!AUTH_UUID.test(row.entity_id)||
      !AUDIT_ACTIONS.includes(row.action as StaffAuditAction)||typeof row.created_at!=='string'||!Number.isFinite(Date.parse(row.created_at))||
      !details||typeof details.user_id!=='string'||!AUTH_UUID.test(details.user_id))throw new Error('سجل عضوية غير متطابق مع المحل.')
    seen.add(row.id)
    const role=details.role==='manager'||details.role==='cashier'?details.role:undefined
    const previousRole=details.previous_role==='manager'||details.previous_role==='cashier'?details.previous_role:undefined
    const status=details.status==='active'||details.status==='suspended'?details.status:undefined
    const previousStatus=details.previous_status==='active'||details.previous_status==='suspended'?details.previous_status:undefined
    return {id:row.id,actorUserId:row.actor_user_id,action:row.action as StaffAuditAction,entityId:row.entity_id,targetUserId:details.user_id,createdAt:row.created_at,role,previousRole,status,previousStatus}
  })
}
export async function readStaffAuditEntries(store:Store):Promise<StaffAuditEntry[]>{
  const {client,verifyOwner}=await verifiedStaffOwner(store)
  const {data,error}=await client.from('audit_logs')
    .select('id,store_id,actor_user_id,action,entity_type,entity_id,details,created_at')
    .eq('store_id',store.id).eq('entity_type','store_membership').in('action',AUDIT_ACTIONS)
    .order('created_at',{ascending:false}).limit(50)
  if(error)throw new Error('تعذر قراءة سجل العضويات.')
  await verifyOwner()
  return parseStaffAuditEntries(data,store.id)
}
