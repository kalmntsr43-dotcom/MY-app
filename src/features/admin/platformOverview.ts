import {getActorBoundSupabaseClient,getSupabaseClient} from '../../supabaseClient'
const KEYS={stores:['total','new_30_days','onboarded','trial','subscription','expired','blocked','unknown'],accounts:['total','new_30_days','trial','subscription','expired','blocked'],codes:['issued','available','disabled','monthly_issued','annual_issued'],redemptions:['total','monthly','annual','custom']} as const
type Counts<K extends keyof typeof KEYS>=Record<typeof KEYS[K][number],number>
export interface PlatformOverview{asOf:string;stores:Counts<'stores'>;accounts:Counts<'accounts'>;codes:Counts<'codes'>;redemptions:Counts<'redemptions'>;activities:{activity:string;total:number}[];database:{version:string;sizeBytes:number;activeConnections:number;transactionsRolledBack:number;deadlocks:number;cacheHitPercent:number|null}}
function obj(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('ملخص المنصة غير صالح.');return v as Record<string,unknown>}
function count(v:unknown):number{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw new Error('عدد غير صالح في ملخص المنصة.');return v}
function group<K extends keyof typeof KEYS>(v:unknown,k:K):Counts<K>{const source=obj(v);return Object.fromEntries(KEYS[k].map(key=>[key,count(source[key])])) as Counts<K>}
export function parsePlatformOverview(value:unknown):PlatformOverview{
 const r=obj(value)
 if(typeof r.as_of!=='string'||!Number.isFinite(Date.parse(r.as_of))||!Array.isArray(r.activities))throw new Error('وقت الملخص أو أنشطة المحلات غير صالح.')
 const stores=group(r.stores,'stores'),accounts=group(r.accounts,'accounts'),codes=group(r.codes,'codes'),redemptions=group(r.redemptions,'redemptions')
 const db=obj(r.database)
 if(typeof db.version!=='string'||!db.version.trim())throw new Error('إصدار قاعدة البيانات غير صالح.')
 const cacheHitPercent=db.cache_hit_percent===null?null:db.cache_hit_percent
 if(cacheHitPercent!==null&&(typeof cacheHitPercent!=='number'||!Number.isFinite(cacheHitPercent)||cacheHitPercent<0||cacheHitPercent>100))throw new Error('نسبة الذاكرة المؤقتة غير صالحة.')
 const database={version:db.version,sizeBytes:count(db.size_bytes),activeConnections:count(db.active_connections),transactionsRolledBack:count(db.transactions_rolled_back),deadlocks:count(db.deadlocks),cacheHitPercent:cacheHitPercent as number|null}
 const seen=new Set<string>()
 const activities=r.activities.map(x=>{const a=obj(x);if(typeof a.activity!=='string'||!a.activity.trim()||seen.has(a.activity))throw new Error('نشاط مكرر أو غير صالح.');seen.add(a.activity);return {activity:a.activity,total:count(a.total)}})
 if(stores.total!==stores.trial+stores.subscription+stores.expired+stores.blocked+stores.unknown||accounts.total!==accounts.trial+accounts.subscription+accounts.expired+accounts.blocked||stores.total!==activities.reduce((n,a)=>n+a.total,0)||stores.onboarded>stores.total||stores.new_30_days>stores.total||accounts.new_30_days>accounts.total||codes.available+codes.disabled>codes.issued||codes.monthly_issued+codes.annual_issued>codes.issued||redemptions.total!==redemptions.monthly+redemptions.annual+redemptions.custom)throw new Error('ملخص المنصة غير متطابق.')
 return {asOf:r.as_of,stores,accounts,codes,redemptions,activities,database}
}
export async function loadPlatformOverview(userId:string):Promise<PlatformOverview|null>{
 const client=await getActorBoundSupabaseClient(userId)
 const {data,error}=await client.rpc('admin_platform_overview')
 const {data:session,error:sessionError}=await getSupabaseClient().auth.getSession()
 if(sessionError||session.session?.user.id!==userId)throw new Error('تغير حساب الإدارة.')
 const {data:admin,error:adminError}=await client.rpc('is_current_user_app_admin')
 if(adminError||admin!==true)throw new Error('انتهت صلاحية الإدارة.')
 if(error?.code==='PGRST202')return null
 if(error)throw new Error('تعذر تحميل ملخص المنصة.')
 return parsePlatformOverview(data)
}
