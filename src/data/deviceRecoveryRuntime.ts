import { getAppAccess } from '../accessGuard'
import { getSupabaseClient } from '../supabaseClient'
import { createCurrentDeviceRecoveryBackup,restoreCurrentDeviceRecoveryBackup,validateCurrentDeviceRecoveryBackup } from './sameDeviceRecoveryBackup'
import { createPortableFromRecoverySnapshot } from './portableOfflineBackup'
import { assertRecoveryOwnerScope } from './deviceRecoveryPolicy'
export async function restoreAuthorizedDeviceRecovery(value:unknown):Promise<number>{
 if(!navigator.onLine)throw new Error('اتصل بالإنترنت للتحقق من ملكية المحلات قبل استعادة الجهاز.')
 const validation=await validateCurrentDeviceRecoveryBackup(value)
 if(!validation.valid||!validation.backup)throw new Error(validation.message)
 const scope=await verifiedBackupOwnerScope()
 assertRecoveryOwnerScope(validation.backup,scope.userId,scope.cloudStores)
 return restoreCurrentDeviceRecoveryBackup(validation.backup)
}

export async function verifiedBackupOwnerScope(){
 if(!navigator.onLine)throw new Error('اتصل بالإنترنت للتحقق من ملكية المحلات قبل إدارة النسخ الكاملة.')
 const client=getSupabaseClient()
 const {data,error}=await client.auth.getUser()
 if(error||!data.user)throw new Error('يلزم تسجيل دخول موثوق لاستعادة البيانات.')
 const userId=data.user.id
 const access=await getAppAccess()
 if(!access.isAllowed)throw new Error('الحساب غير مصرح له باستعادة البيانات.')
 const {data:memberships,error:membershipError}=await client.from('store_memberships').select('store_id').eq('user_id',userId).eq('role','owner').eq('status','active')
 const {data:current,error:currentError}=await client.auth.getUser()
 if(membershipError||currentError||current.user?.id!==userId)throw new Error('تعذر التحقق من ملكية المحلات.')
 return {userId,cloudStores:new Set((memberships??[]).map(m=>m.store_id))}
}

export async function createAuthorizedRecoveryBackup(){
 const scope=await verifiedBackupOwnerScope()
 const backup=await createCurrentDeviceRecoveryBackup()
 assertRecoveryOwnerScope(backup,scope.userId,scope.cloudStores)
 const confirmed=await verifiedBackupOwnerScope()
 if(confirmed.userId!==scope.userId)throw new Error('تغيّر الحساب أثناء تجهيز النسخة.')
 assertRecoveryOwnerScope(backup,confirmed.userId,confirmed.cloudStores)
 return backup
}
export async function createAuthorizedPortableBackup(){
 const scope=await verifiedBackupOwnerScope()
 // Portable files omit owner identity. Use the exact authorized snapshot,
 // not a second read of the database that might race another tab.
 const source=await createCurrentDeviceRecoveryBackup()
 assertRecoveryOwnerScope(source,scope.userId,scope.cloudStores)
 const portable=await createPortableFromRecoverySnapshot(source)
 const confirmed=await verifiedBackupOwnerScope()
 if(confirmed.userId!==scope.userId)throw new Error('تغيّر الحساب أثناء تجهيز النسخة.')
 assertRecoveryOwnerScope(source,confirmed.userId,confirmed.cloudStores)
 const sourceIds=new Set(source.tables.stores.map(row=>(row as {id:string}).id))
 if(portable.tables.stores.length!==sourceIds.size||portable.tables.stores.some(row=>!sourceIds.has((row as {id:string}).id)||!confirmed.cloudStores.has((row as {id:string}).id)))throw new Error('تغيّرت المحلات أثناء تجهيز النسخة. لم نصدر الملف.')
 return portable
}
