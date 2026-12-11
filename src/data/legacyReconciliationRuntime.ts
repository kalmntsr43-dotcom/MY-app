import { getAppAccess } from '../accessGuard'
import { getSupabaseClient } from '../supabaseClient'
import { validatePortableOfflineBackup, discardExactImportedPortableStore } from './portableOfflineBackup'
import { verifiedBackupOwnerScope } from './deviceRecoveryRuntime'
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

export interface LegacyReviewReceipt {caseId:string;storeId:string;archiveChecksum:string;snapshotRevision:number;currentRevision:number;stale:boolean;createdAt:string;expiresAt:string;disposition:'hold';allowsImport:false}
export async function registerLegacyReview(report:LegacyComparisonReport,requestKey:string):Promise<LegacyReviewReceipt>{
 if(!navigator.onLine)throw new Error('يلزم الاتصال لتسجيل طلب المراجعة.')
 const {data,error}=await getSupabaseClient().rpc('register_legacy_review_case',{
  p_store_id:report.storeId,p_request_key:requestKey,p_archive_checksum:report.checksum,
  p_source_exported_at:report.archiveExportedAt,p_snapshot_revision:report.cloudRevision,
 })
 if(error)throw new Error('تعذر تسجيل المراجعة؛ قد تكون تغيّرت مراجعة السحابة. أعد المقارنة قبل المحاولة. '+error.message)
 const receipt=data as Partial<LegacyReviewReceipt>|null
 if(!receipt||typeof receipt.caseId!=='string'||receipt.storeId!==report.storeId||receipt.archiveChecksum!==report.checksum||
   receipt.snapshotRevision!==report.cloudRevision||receipt.disposition!=='hold'||receipt.allowsImport!==false||
   !Number.isSafeInteger(receipt.currentRevision)||typeof receipt.stale!=='boolean'||
   typeof receipt.createdAt!=='string'||typeof receipt.expiresAt!=='string')throw new Error('إيصال المراجعة غير صالح.')
 return receipt as LegacyReviewReceipt
}

export async function discardAuthorizedImportedCopy(value:unknown,storeId:string):Promise<number>{
 if(!navigator.onLine)throw new Error('اتصل بالإنترنت للتحقق من ملكية المحل السحابي أولاً.')
 const scope=await verifiedBackupOwnerScope()
 if(!scope.cloudStores.has(storeId))throw new Error('يتطلب فتح السحابة عضوية مالك نشطة للمحل نفسه.')
 return discardExactImportedPortableStore(value,storeId)
}
