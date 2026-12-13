import {useEffect,useRef,useState} from 'react'
import {activationCodeStatus,disableActivationCode,EVENT_LABELS,loadActivationManagement,type ActivationCodeRow,type SubscriptionEvent} from './subscriptionAdmin'
import {subscriptionDurationLabel} from '../../domain/subscriptionPlans'
const STATUS={available:'متاح',disabled:'معطّل',expired:'منتهي',exhausted:'مستنفد'}
export function ActivationManagementPanel({userId,revision}:{userId:string;revision:number}){
 const [codes,setCodes]=useState<ActivationCodeRow[]>([])
 const [events,setEvents]=useState<SubscriptionEvent[]>([])
 const [available,setAvailable]=useState(false)
 const [loading,setLoading]=useState(true)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [offset,setOffset]=useState(0)
 const [refresh,setRefresh]=useState(0)
 const epoch=useRef(0)
 const lock=useRef(false)
 useEffect(()=>{
  const current=++epoch.current
  setLoading(true);setError('');setCodes([]);setEvents([]);setAvailable(false)
  void loadActivationManagement(userId,offset).then(result=>{
   if(epoch.current!==current)return
   setAvailable(result.available);setCodes(result.codes);setEvents(result.events)
  }).catch((caught:unknown)=>{if(epoch.current===current)setError(caught instanceof Error?caught.message:'تعذر تحميل الأكواد.')})
   .finally(()=>{if(epoch.current===current)setLoading(false)})
  const offline=()=>{++epoch.current;setCodes([]);setEvents([]);setAvailable(false);setLoading(false);setError('أعد الاتصال ثم حدّث القائمة.')}
  window.addEventListener('offline',offline)
  return()=>{++epoch.current;window.removeEventListener('offline',offline)}
 },[userId,revision,offset,refresh])
 async function disable(row:ActivationCodeRow){
  if(lock.current||!available||!navigator.onLine||!row.active)return
  if(!window.confirm('تعطيل الكود يمنع الاستخدامات الجديدة، ولا يلغي اشتراكات سبق تفعيلها. هل تريد المتابعة؟'))return
  lock.current=true;setBusy(true);setNotice('')
  const current=epoch.current
  try{await disableActivationCode(userId,row.id);if(epoch.current===current)setNotice('تم تعطيل الكود. الاشتراكات المفعلة باقية.')}
  catch(caught){if(epoch.current===current)setNotice(caught instanceof Error?caught.message:'تعذر تأكيد التعطيل.')}
  finally{lock.current=false;setBusy(false);if(epoch.current===current)setRefresh(v=>v+1)}
 }
 return <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-ds-surface" aria-label="إدارة أكواد الاشتراك">
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">الأكواد الصادرة</h2><button type="button" disabled={loading||busy} className="ui-button ui-button-secondary" onClick={()=>{setNotice('');setRefresh(v=>v+1)}}>تحديث الأكواد والسجل</button></div>
  <p className="mt-2 text-sm">مدة كل كود وعدد استخداماته وحالته. لا يعرض النظام الكود السري بعد إصداره.</p>
  {loading&&<p role="status" className="mt-3 text-sm">جارٍ تحميل الأكواد...</p>}
  {error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
  {notice&&<p role="status" className="mt-3 text-sm">{notice}</p>}
  {!loading&&!error&&!available&&<p className="mt-3 text-sm">إدارة الأكواد لم تُفعّل على الخادم الحالي.</p>}
  {available&&<>
    {!codes.length&&<p className="mt-3 text-sm">لا توجد أكواد في هذه الصفحة.</p>}
    <div className="mt-3 overflow-x-auto"><table className="w-full text-right text-sm"><thead><tr><th className="p-2">المدة / المعرّف</th><th className="p-2">الاستخدام</th><th className="p-2">الصلاحية</th><th className="p-2">الحالة</th><th className="p-2">الإجراء</th></tr></thead>
    <tbody>{codes.map(row=><tr key={row.id} className="border-t"><td className="p-2"><strong>{subscriptionDurationLabel(row.durationDays)}</strong><span dir="ltr" className="block select-all break-all text-xs">{row.id}</span></td><td className="p-2">{row.redeemedCount}/{row.maxRedemptions}</td><td className="p-2">{row.expiresAt?new Date(row.expiresAt).toLocaleDateString('ar-YE'):'بلا تاريخ محدد'}</td><td className="p-2">{STATUS[activationCodeStatus(row)]}</td><td className="p-2">{activationCodeStatus(row)==='available'&&<button type="button" disabled={busy} className="ui-button ui-button-secondary" onClick={()=>void disable(row)}>تعطيل</button>}</td></tr>)}</tbody></table></div>
    <div className="mt-3 flex gap-2"><button type="button" disabled={offset===0||busy} className="ui-button ui-button-secondary" onClick={()=>setOffset(v=>Math.max(0,v-50))}>السابق</button><button type="button" disabled={codes.length<50||busy} className="ui-button ui-button-secondary" onClick={()=>setOffset(v=>v+50)}>التالي</button></div>
    <h3 className="mt-5 border-t pt-4 font-bold">سجل إجراءات الاشتراكات</h3><p className="text-xs">آخر 50 إجراء مسجل منذ تفعيل هذه الميزة، لا يشمل سجلات ما قبلها.</p>
    {!events.length&&<p className="mt-2 text-sm">لا توجد أحداث مسجلة.</p>}
    {events.map(row=><article key={row.id} className="mt-2 rounded-xl border p-3 text-sm"><strong>{EVENT_LABELS[row.action]}</strong><p>{new Date(row.createdAt).toLocaleString('ar-YE')}</p>{row.actorId&&<p>المنفذ: <span dir="ltr" className="break-all">{row.actorId}</span></p>}{row.targetId&&<p>الحساب: <span dir="ltr" className="break-all">{row.targetId}</span></p>}{row.codeId&&<p>معرف الكود: <span dir="ltr" className="break-all">{row.codeId}</span></p>}</article>)}
  </>}
 </section>
}
