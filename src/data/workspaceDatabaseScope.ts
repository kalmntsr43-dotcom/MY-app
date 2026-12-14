import { getActorBoundSupabaseClient, getSupabaseClient } from '../supabaseClient'

const LEGACY='daftar-al-mahall-v2'
const KEY='daftar-workspace-database-scope-v1'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SCOPED=/^daftar-al-mahall-staff-v1:[0-9a-f-]{36}:[0-9a-f]{64}$/
export interface MembershipScopeRow {store_id:unknown;role:unknown;status:unknown}
function validScope(value:unknown):value is string {
  return value===LEGACY||(typeof value==='string'&&SCOPED.test(value))
}
export function readBootWorkspaceDatabaseName(storage?:Pick<Storage,'getItem'>):string {
  try {
    const stored=storage?.getItem(KEY)
    return validScope(stored)?stored:LEGACY
  }catch{return LEGACY}
}
export const bootWorkspaceDatabaseName=(()=>{
  try{return readBootWorkspaceDatabaseName(typeof sessionStorage==='undefined'?undefined:sessionStorage)}
  catch{return LEGACY}
})()
export const isLegacyOwnerDatabase=()=>bootWorkspaceDatabaseName===LEGACY

/** Staff data is partitioned by verified account plus exact membership set,
 * including role and state. Owner-only accounts keep the existing database:
 * never migrate or delete legacy financial rows automatically. */
export async function deriveWorkspaceDatabaseName(userId:string,rows:readonly MembershipScopeRow[]):Promise<string> {
  if(!UUID.test(userId)||!Array.isArray(rows))throw new Error('هوية مساحة التخزين غير صالحة.')
  const seen=new Set<string>()
  const canonical=rows.map(row=>{
    if(!row||typeof row.store_id!=='string'||!UUID.test(row.store_id)||seen.has(row.store_id)||
      (row.role!=='owner'&&row.role!=='manager'&&row.role!=='cashier')||
      (row.status!=='active'&&row.status!=='invited'&&row.status!=='suspended'))throw new Error('عضويات مساحة التخزين غير صالحة.')
    seen.add(row.store_id)
    return [row.store_id.toLowerCase(),row.role,row.status].join(':')
  }).sort()
  if(!rows.some(row=>row.role!=='owner'))return LEGACY
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical.join('|')))
  const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
  return 'daftar-al-mahall-staff-v1:'+userId.toLowerCase()+':'+hash
}
/** Full-page reload, not mutable global database switches. Old mounted modules
 * and in-flight transactions keep their original database until document exit.
 * Do not proceed if storage is blocked or a reload fails. */
export function ensureWorkspaceDatabaseName(expected:string,storage:Pick<Storage,'getItem'|'setItem'>,reload:()=>void):boolean {
  if(!validScope(expected))throw new Error('مساحة التخزين المطلوبة غير صالحة.')
  if(bootWorkspaceDatabaseName===expected)return true
  storage.setItem(KEY,expected)
  if(storage.getItem(KEY)!==expected)throw new Error('تعذر حفظ هوية مساحة التخزين.')
  reload()
  return false
}
export async function verifyOnlineWorkspaceDatabase(userId:string,stillCurrent:()=>boolean):Promise<{ready:boolean;legacyOwner:boolean;hasMemberships:boolean}> {
  const unavailable={ready:false,legacyOwner:false,hasMemberships:false}
  if(!stillCurrent()||!navigator.onLine)return unavailable
  const client=await getActorBoundSupabaseClient(userId)
  if(!stillCurrent()||!navigator.onLine)return unavailable
  const {data,error}=await client.from('store_memberships').select('store_id,role,status').eq('user_id',userId)
  if(error)throw error
  if(!stillCurrent()||!navigator.onLine)return unavailable
  const expected=await deriveWorkspaceDatabaseName(userId,data??[])
  const {data:session,error:sessionError}=await getSupabaseClient().auth.getSession()
  if(sessionError||!stillCurrent()||!navigator.onLine||session.session?.user.id!==userId)return unavailable
  const ready=ensureWorkspaceDatabaseName(expected,sessionStorage,()=>window.location.reload())
  return {ready,legacyOwner:expected===LEGACY,hasMemberships:(data??[]).length>0}
}

/** Staff browser drafts must not share the old owner-only localStorage keys. */
export function scopedWorkspaceStorageKey(base:string,storeId:string,databaseName=bootWorkspaceDatabaseName):string{
  if(!validScope(databaseName))throw new Error('مساحة التخزين غير صالحة.')
  return base+storeId+(databaseName===LEGACY?'':':'+databaseName)
}
