import {useRef,useState} from 'react'
import {validatePortableOfflineBackup,type PortableOfflineBackup} from '../../data/portableOfflineBackup'
import {verifiedBackupOwnerScope} from '../../data/deviceRecoveryRuntime'
import {comparePortableArchiveToOwnedCloud,registerLegacyReview,discardAuthorizedImportedCopy,type LegacyReviewReceipt} from '../../data/legacyReconciliationRuntime'
import type {LegacyComparisonReport} from '../../data/legacyReconciliation'

type Target={id:string;name:string}
/** Pre-hydration file review. The archive remains a file, never a second writer. */
export default function LegacyArchiveReviewScreen(){
 const [archive,setArchive]=useState<PortableOfflineBackup|null>(null)
 const [targets,setTargets]=useState<Target[]>([])
 const [target,setTarget]=useState('')
 const [report,setReport]=useState<LegacyComparisonReport|null>(null)
 const [receipt,setReceipt]=useState<LegacyReviewReceipt|null>(null)
 const [confirmed,setConfirmed]=useState(false)
 const [discardConfirmed,setDiscardConfirmed]=useState(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const key=useRef<string|null>(null)
 function resetReview(){setReport(null);setReceipt(null);setConfirmed(false);setDiscardConfirmed(false);key.current=null}
 async function read(file:File){
  if(busy)return
  setBusy(true);setError('');setArchive(null);setTargets([]);setTarget('');resetReview()
  try{
   if(!file.size||file.size>100*1024*1024)throw new Error('اختر نسخة نقل JSON لا تتجاوز 100 ميجابايت.')
   const result=await validatePortableOfflineBackup(JSON.parse(await file.text()))
   if(!result.valid||!result.backup)throw new Error(result.message)
   const scope=await verifiedBackupOwnerScope()
   const allowed=result.backup.tables.stores.flatMap(raw=>{
    const row=raw as {id:string;name?:unknown}
    return scope.cloudStores.has(row.id)?[{id:row.id,name:typeof row.name==='string'?row.name:'محل'}]:[]
   })
   if(!allowed.length)throw new Error('لا يوجد محل في الملف مطابق لمحلاتك السحابية المملوكة. لم نستورد أو نغيّر أي بيانات.')
   setArchive(result.backup);setTargets(allowed);if(allowed.length===1)setTarget(allowed[0].id)
  }catch(caught){setError(caught instanceof Error?caught.message:'تعذر فحص الملف.')}
  finally{setBusy(false)}
 }
 async function compare(){
  if(!archive||!target||busy)return
  setBusy(true);setError('');resetReview()
  try{setReport(await comparePortableArchiveToOwnedCloud(archive,target))}
  catch(caught){setError(caught instanceof Error?caught.message:'تعذرت المقارنة.')}
  finally{setBusy(false)}
 }
 async function register(){
  if(!report||busy||report.storeId!==target||report.checksum!==archive?.checksum)return
  setBusy(true);setError('')
  try{key.current??=crypto.randomUUID();setReceipt(await registerLegacyReview(report,key.current))}
  catch(caught){setError(caught instanceof Error?caught.message:'تعذر تسجيل المراجعة.')}
  finally{setBusy(false)}
 }
 async function discardAndOpen(){
  if(!archive||!report||!confirmed||!discardConfirmed||busy||report.storeId!==target||report.checksum!==archive.checksum)return
  setBusy(true);setError('')
  try{
   await discardAuthorizedImportedCopy(archive,target)
   window.location.assign('/')
  }catch(caught){setError(caught instanceof Error?caught.message:'تعذر استبعاد النسخة المحلية.')}
  finally{setBusy(false)}
 }
 function saveReport(){
  if(!report)return
  const url=URL.createObjectURL(new Blob([JSON.stringify({report,receipt},null,2)],{type:'application/json'}))
  const link=document.createElement('a');link.href=url;link.download='daftar-legacy-review-'+report.cloudRevision+'.json';link.click()
  window.setTimeout(()=>URL.revokeObjectURL(url),1000)
 }
 return <main dir="rtl" className="mx-auto max-w-3xl space-y-4 p-6">
  <h1 className="text-2xl font-bold">مراجعة نسخة جهاز قديم</h1>
  <p className="text-sm leading-7">افحص ملف النقل قبل تنزيل المحل إلى هذا الجهاز. يبقى الملف الأصلي مستقلاً؛ لا يُستورد إلى قاعدة العمل، ولا يُنشئ صلاحية أو مؤشر مزامنة. المقارنة للمحل نفسه وبعضوية مالك نشطة فقط.</p>
  <a className="ui-button ui-button-secondary" href="/recover-device">استعادة نسخة الجهاز نفسه</a>
  <label className="block rounded-xl border p-4">ملف النقل<input className="mt-2 block w-full" type="file" accept=".json,application/json" disabled={busy} onChange={event=>{const file=event.target.files?.[0];if(file)void read(file)}}/></label>
  {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
  {archive&&<section className="space-y-3 rounded-xl border p-4">
   <p>تاريخ النسخة: {archive.exportedAt}</p>
   <p>عدد محلات الملف: {archive.tables.stores.length}. المحلات التي تملكها وتطابق الملف: {targets.length}.</p>
   <label className="block">المحل المطلوب فحصه<select className="mt-2 block min-h-11 w-full rounded-lg border p-2" value={target} disabled={busy} onChange={event=>{setTarget(event.target.value);resetReview()}}><option value="">اختر المحل</option>{targets.map(item=><option key={item.id} value={item.id}>{item.name} — {item.id}</option>)}</select></label>
   <button type="button" className="ui-button ui-button-primary" disabled={!target||busy} onClick={()=>void compare()}>فحص النسخة دون استيراد</button>
  </section>}
  {report&&<section className="space-y-3 rounded-xl border border-notice-300 bg-notice-50 p-4 text-slate-900">
   <h2 className="font-bold">تقرير الفحص — الربط ما زال متوقفاً</h2>
   <p className="text-sm">مراجعة الخادم: {report.cloudRevision}. عدد نتائج الفحص: {report.totalFindings}. تطابق المعرّفات أو المجاميع لا يثبت تطابق كامل التاريخ المالي.</p>
   <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr>{['الفئة','محلي','سحابي','معرّفات مطابقة','محلي فقط','ملتبس'].map(x=><th key={x} className="p-2">{x}</th>)}</tr></thead><tbody>{report.families.map(row=><tr key={row.label} className="border-t">{[row.label,row.local,row.cloud,row.matched,row.localOnly,row.ambiguous].map((value,i)=><td key={i} className="p-2">{value}</td>)}</tr>)}</tbody></table></div>
   <button type="button" className="ui-button ui-button-secondary" onClick={saveReport}>حفظ تقرير الاختلافات</button>
   <button type="button" className="ui-button ui-button-secondary" disabled={busy} onClick={()=>void register()}>تسجيل حالة مراجعة سحابية دون دمج</button>
   {receipt&&<p role="status" className="text-sm">حالة المراجعة: {receipt.caseId} · {receipt.stale?'المقارنة قديمة؛ أعد الفحص':'موقوفة بانتظار التسوية'}.</p>}
   <p className="text-sm font-bold">لا يوجد دمج تلقائي. إذا أردت العمل على السجلات السحابية الحالية فقط، احتفظ بالملف الأصلي للمراجعة المستقلة. لن ننقل أي سجلات تاريخية من الملف.</p>
   <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>أحتفظ بالملف الأصلي وأريد متابعة المحل السحابي دون دمج النسخة.</label>
   <button type="button" className="ui-button ui-button-primary" disabled={!confirmed||busy} onClick={()=>{window.location.assign('/')}}>فتح المحلات السحابية دون استيراد</button>
   <div className="space-y-2 rounded-xl border border-red-300 bg-white p-3 text-red-900">
    <p className="font-bold">إذا سبق أن استوردت هذا الملف إلى الجهاز</p>
    <p className="text-sm">يمكن استبعاد نسخة النقل المحلية المطابقة تماماً للملف ثم فتح النسخة السحابية. لن يُحذف محل مرتبط أو سجل محلي تغير بعد الاستيراد أو أي سجل سحابي.</p>
    <label className="flex gap-2"><input type="checkbox" checked={discardConfirmed} disabled={busy} onChange={event=>setDiscardConfirmed(event.target.checked)}/>أوافق على حذف النسخة المحلية المستوردة المطابقة لهذا الملف فقط، وأحتفظ بالملف الأصلي.</label>
    <button type="button" className="ui-button ui-button-secondary" disabled={!confirmed||!discardConfirmed||busy} onClick={()=>void discardAndOpen()}>استبعاد نسخة النقل المحلية وفتح السحابة</button>
   </div>
  </section>}
 </main>
}
