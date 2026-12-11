import { getAppAccess } from '../accessGuard'
import { getSupabaseClient } from '../supabaseClient'
import { validatePortableOfflineBackup } from './portableOfflineBackup'
import { createStoreRestoreRequestKey,downloadStoreSnapshot } from './storeSnapshot'
import { buildLegacyComparison,type LegacyComparisonReport } from './legacyReconciliation'
export async function comparePortableArchiveToOwnedCloud(value:unknown,storeId:string):Promise<LegacyComparisonReport>{
 if(!navigator.onLine)throw new Error('يلزم اتصال بالإنترنت لمقارنة النسخة السحابية')
 const validation=await validatePortableOfflineBackup(value)
 if(!validation.valid||!validation.backup)throw new Error(validation.message)
 if(!validation.backup.tables.stores.some(raw=>(raw as {id?:unknown}).id===storeId))throw new Error('اختر المحل السحابي نفسه الموجود داخل النسخة')
 const client=getSupabaseClient()
 const {data,error}=await client.auth.getUser()
 if(error||!data.user)throw new Error('يلزم تسجيل دخول موثوق')
 const userId=data.user.id
 async function authorize(){
  const access=await getAppAccess()
  const {data:membership,error:membershipError}=await client.from('store_memberships').select('store_id').eq('user_id',userId).eq('store_id',storeId).eq('role','owner').eq('status','active').maybeSingle()
  const {data:current,error:authError}=await client.auth.getUser()
  if(!access.isAllowed||membershipError||membership?.store_id!==storeId||authError||current.user?.id!==userId)throw new Error('تتطلب المقارنة عضوية مالك نشطة للمحل المحدد')
 }
 await authorize()
 const snapshot=await downloadStoreSnapshot(client,storeId,createStoreRestoreRequestKey())
 await authorize()
 return buildLegacyComparison(validation.backup,snapshot)
}
