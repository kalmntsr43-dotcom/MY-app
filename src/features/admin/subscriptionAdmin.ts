import { getActorBoundSupabaseClient,getSupabaseClient } from '../../supabaseClient'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuid=(v:unknown):v is string=>typeof v==='string'&&UUID.test(v)
const date=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const int=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max
function record(v:unknown):Record<string,unknown>{
 if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('بيانات الإدارة غير صالحة.')
 return v as Record<string,unknown>
}
export interface ActivationCodeRow{
 id:string;durationDays:number;maxRedemptions:number;redeemedCount:number;expiresAt:string|null;createdAt:string;createdBy:string;active:boolean
}
export function parseActivationCodes(value:unknown):ActivationCodeRow[]{
 if(!Array.isArray(value))throw new Error('قائمة الأكواد غير صالحة.')
 const seen=new Set<string>()
 return value.map(item=>{
  const r=record(item)
  if(!uuid(r.id)||seen.has(r.id)||!uuid(r.created_by)||!int(r.duration_days,1,3650)||!int(r.max_redemptions,1,1000)||!int(r.redeemed_count,0,r.max_redemptions)||!date(r.created_at)||(r.expires_at!==null&&!date(r.expires_at))||typeof r.is_active!=='boolean')throw new Error('سجل كود غير صالح.')
  seen.add(r.id)
  return {id:r.id,durationDays:r.duration_days,maxRedemptions:r.max_redemptions,redeemedCount:r.redeemed_count,expiresAt:r.expires_at as string|null,createdAt:r.created_at,createdBy:r.created_by,active:r.is_active}
 })
}
export function activationCodeStatus(row:ActivationCodeRow,now=Date.now()):'disabled'|'expired'|'exhausted'|'available'{
 if(!row.active)return 'disabled'
 if(row.expiresAt!==null&&Date.parse(row.expiresAt)<=now)return 'expired'
 if(row.redeemedCount>=row.maxRedemptions)return 'exhausted'
 return 'available'
}
export const EVENT_LABELS={code_created:'إصدار كود',code_disabled:'تعطيل كود',code_redeemed:'تفعيل اشتراك',account_status_changed:'تغيير حالة حساب'} as const
export interface SubscriptionEvent{id:string;actorId:string|null;targetId:string|null;codeId:string|null;action:keyof typeof EVENT_LABELS;createdAt:string}
export function parseSubscriptionEvents(value:unknown):SubscriptionEvent[]{
 if(!Array.isArray(value))throw new Error('سجل الإدارة غير صالح.')
 const seen=new Set<string>()
 return value.map(item=>{
  const r=record(item)
  if(!uuid(r.id)||seen.has(r.id)||!date(r.created_at)||typeof r.action!=='string'||!Object.prototype.hasOwnProperty.call(EVENT_LABELS,r.action)||[r.actor_user_id,r.target_user_id,r.activation_code_id].some(v=>v!==null&&!uuid(v)))throw new Error('حدث إدارة غير صالح.')
  seen.add(r.id)
  return {id:r.id,actorId:r.actor_user_id as string|null,targetId:r.target_user_id as string|null,codeId:r.activation_code_id as string|null,action:r.action as keyof typeof EVENT_LABELS,createdAt:r.created_at}
 })
}
async function admin(userId:string){
 const client=await getActorBoundSupabaseClient(userId)
 const {data,error}=await client.rpc('is_current_user_app_admin')
 if(error||data!==true)throw new Error('هذه العملية متاحة لمسؤول النظام فقط.')
 return client
}
async function verify(userId:string){
 const {data,error}=await getSupabaseClient().auth.getSession()
 if(error||data.session?.user.id!==userId)throw new Error('تغير حساب الإدارة.')
 await admin(userId)
}
export async function loadActivationManagement(userId:string,offset:number){
 const client=await admin(userId)
 const [codes,events]=await Promise.all([client.rpc('admin_list_activation_codes',{p_limit:50,p_offset:offset}),client.rpc('admin_list_subscription_events',{p_limit:50})])
 await verify(userId)
 if(codes.error?.code==='PGRST202'||events.error?.code==='PGRST202')return {available:false,codes:[],events:[]}
 if(codes.error||events.error)throw new Error('تعذر تحميل إدارة الأكواد والسجل.')
 return {available:true,codes:parseActivationCodes(codes.data),events:parseSubscriptionEvents(events.data)}
}
export async function disableActivationCode(userId:string,codeId:string){
 if(!uuid(codeId))throw new Error('معرّف الكود غير صالح.')
 const client=await admin(userId)
 const {data,error}=await client.rpc('admin_disable_activation_code',{p_code_id:codeId})
 if(error||data!==true)throw new Error('لم يتم تأكيد تعطيل الكود؛ حدّث القائمة قبل إعادة المحاولة.')
 await verify(userId)
}
