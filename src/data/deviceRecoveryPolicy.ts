import type { SameDeviceRecoveryBackup } from './sameDeviceRecoveryBackup'
/** Full-device replacement may span stores: every store must be attributable
 * to the verified owner and every linked store must be authorized by Supabase. */
export function assertRecoveryOwnerScope(backup:SameDeviceRecoveryBackup,userId:string,ownedCloudStores:ReadonlySet<string>):void{
 const stores=backup.tables.stores
 if(!userId||!Array.isArray(stores)||!stores.length)throw new Error('لا توجد محلات قابلة للاستعادة ضمن هذا الحساب.')
 for(const raw of stores){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('تعذر تحديد محل النسخة.')
  const store=raw as Record<string,unknown>
  if(typeof store.id!=='string'||store.ownerUserId!==userId||
    (store.syncStatus!=='linked'&&store.syncStatus!=='pending_link')||
    (store.syncStatus==='linked'&&!ownedCloudStores.has(store.id))){
    throw new Error('النسخة تحتوي على محل غير منسوب إلى هذا المالك أو غير مصرح به سحابياً. بقيت البيانات دون تغيير.')
  }
 }
}
