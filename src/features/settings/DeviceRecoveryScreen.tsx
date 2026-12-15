import {useState} from 'react'
import {validateCurrentDeviceRecoveryBackup,type SameDeviceRecoveryBackup} from '../../data/sameDeviceRecoveryBackup'
import {restoreAuthorizedDeviceRecovery} from '../../data/deviceRecoveryRuntime'
export default function DeviceRecoveryScreen(){
 const [backup,setBackup]=useState<SameDeviceRecoveryBackup|null>(null)
 const [confirmed,setConfirmed]=useState(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [restored,setRestored]=useState<number|null>(null)
 async function read(file:File){
  setBackup(null);setConfirmed(false);setError('');setRestored(null);setBusy(true)
  try{
   if(!file.size||file.size>100*1024*1024)throw new Error('اختر نسخة JSON لا تتجاوز 100 ميجابايت.')
   const result=await validateCurrentDeviceRecoveryBackup(JSON.parse(await file.text()))
   if(!result.valid||!result.backup)throw new Error(result.message)
   setBackup(result.backup)
  }catch(caught){setError(caught instanceof Error?caught.message:'تعذر قراءة النسخة.')}
  finally{setBusy(false)}
 }
 async function restore(){
  if(!backup||!confirmed||busy)return
  setBusy(true);setError('')
  try{const count=await restoreAuthorizedDeviceRecovery(backup);setRestored(count);setBackup(null);setConfirmed(false)}
  catch(caught){setError(caught instanceof Error?caught.message:'تعذرت الاستعادة.')}
  finally{setBusy(false)}
 }
 return <main dir="rtl" className="market-device mx-auto max-w-xl space-y-4 p-6">
  <img src="/market-at-dawn.svg" alt="" width="140" height="106" />
  <h1 className="text-2xl font-bold">استعادة بيانات الجهاز نفسه</h1>
  <p className="text-sm leading-7">يمكنك استعادة نسخة الجهاز نفسه قبل بدء تنزيل المحلات من السحابة. لا تقبل هذه الصفحة ملف نقل جهاز آخر أو نسخة غير مطابقة لهوية هذا المتصفح. يلزم التحقق من حساب المالك؛ ولا تُحذف السجلات الأحدث أو المختلفة.</p>
  <a className="ui-button ui-button-secondary" href="/">العودة وفتح المحل من السحابة</a>
  <a className="ui-button ui-button-secondary" href="/review-legacy">مراجعة نسخة نقل من جهاز آخر دون استيراد</a>
  <label className="block rounded-xl border p-4">ملف الاستعادة<input className="mt-2 block w-full" type="file" accept=".json,application/json" disabled={busy} onChange={event=>{const file=event.target.files?.[0];if(file)void read(file)}} /></label>
  {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
  {backup&&<section className="space-y-3 rounded-xl border border-notice-300 bg-notice-50 p-4 text-slate-800">
   <p className="font-bold">معاينة النسخة</p><p>تاريخ التصدير: {backup.exportedAt}</p><p>عدد المحلات: {backup.tables.stores.length} · عدد السجلات: {Object.values(backup.tables).reduce((n,rows)=>n+rows.length,0)}</p>
   <label className="flex gap-2"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>أؤكد استعادة نسخة الجهاز نفسه، وأفهم أن النسخة المختلفة أو الأقدم من البيانات الباقية ستُرفض.</label>
   <button type="button" className="ui-button ui-button-primary" disabled={!confirmed||busy} onClick={()=>void restore()}>{busy?'جارٍ التحقق والاستعادة...':'تأكيد الاستعادة'}</button>
  </section>}
  {restored!==null&&<section role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-900">تمت استعادة {restored} سجلاً. <a href="/" className="font-bold underline">فتح المحل والتحقق من المزامنة</a></section>}
 </main>
}
