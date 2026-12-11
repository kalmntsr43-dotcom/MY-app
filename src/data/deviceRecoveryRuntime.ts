import { getAppAccess } from '../accessGuard'
import { getSupabaseClient } from '../supabaseClient'
import { restoreCurrentDeviceRecoveryBackup,validateCurrentDeviceRecoveryBackup } from './sameDeviceRecoveryBackup'
import { assertRecoveryOwnerScope } from './deviceRecoveryPolicy'
export async function restoreAuthorizedDeviceRecovery(value:unknown):Promise<number>{
 if(!navigator.onLine)throw new Error('اتصل بالإنترنت للتحقق من ملكية المحلات قبل استعادة الجهاز.')
 const validation=await validateCurrentDeviceRecoveryBackup(value)
 if(!validation.valid||!validation.backup)throw new Error(validation.message)
 const client=getSupabaseClient()
 const {data,error}=await client.auth.getUser()
 if(error||!data.user)throw new Error('يلزم تسجيل دخول موثوق لاستعادة البيانات.')
 const userId=data.user.id
 const access=await getAppAccess()
 if(!access.isAllowed)throw new Error('الحساب غير مصرح له باستعادة البيانات.')
 const {data:memberships,error:membershipError}=await client.from('store_memberships').select('store_id').eq('user_id',userId).eq('role','owner').eq('status','active')
 const {data:current,error:currentError}=await client.auth.getUser()
 if(membershipError||currentError||current.user?.id!==userId)throw new Error('تعذر التحقق من ملكية المحلات.')
 assertRecoveryOwnerScope(validation.backup,userId,new Set((memberships??[]).map(m=>m.store_id)))
 // The existing atomic replacement guard refuses divergent surviving rows
 // and newer cursors even if a file passed the owner and identity checks.
 return restoreCurrentDeviceRecoveryBackup(validation.backup)
}
