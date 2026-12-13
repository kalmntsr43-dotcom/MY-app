import { useEffect, useRef, useState } from 'react'
import { readMyStaffInvitations, respondToMyStaffInvitation, type StaffInvitation } from '../../data/staffMemberships'

export type InvitationGate = 'checking'|'clear'|'pending'|'error'
export function StaffInvitationsPanel({userId,onChanged,onGate}: {userId:string;onChanged:()=>void;onGate?:(gate:InvitationGate)=>void}) {
  const [rows,setRows]=useState<StaffInvitation[]>([])
  const [loading,setLoading]=useState(true)
  const [available,setAvailable]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [revision,setRevision]=useState(0)
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  const epoch=useRef(0)
  useEffect(()=>{
    const current=++epoch.current
    setRows([]);setLoading(true);setAvailable(false);setError('')
    onGate?.('checking')
    void readMyStaffInvitations(userId).then(value=>{
      if(epoch.current!==current)return
      setRows(value.rows);setAvailable(value.available);onGate?.(value.rows.length?'pending':'clear')
    }).catch((caught:unknown)=>{
      if(epoch.current!==current)return
      setError(caught instanceof Error?caught.message:'تعذر قراءة الدعوات.');onGate?.('error')
    }).finally(()=>{if(epoch.current===current)setLoading(false)})
    const offline=()=>{++epoch.current;setRows([]);setAvailable(false);setLoading(false);setError('أعد الاتصال للتحقق من الدعوات.');onGate?.('error')}
    window.addEventListener('offline',offline)
    return()=>{++epoch.current;window.removeEventListener('offline',offline)}
  },[userId,revision,onGate])
  async function respond(row:StaffInvitation,action:'accept'|'decline'){
    if(!available||lock.current||!navigator.onLine)return
    lock.current=true;setBusy(true);setNotice('')
    const current=epoch.current
    try {
      await respondToMyStaffInvitation(userId,row,action)
      if(epoch.current===current){setNotice(action==='accept'?'تم قبول العضوية.':'تم رفض الدعوة.');onChanged();setRevision(v=>v+1)}
    }catch(caught:unknown){
      if(epoch.current===current){setNotice(caught instanceof Error?caught.message:'تعذر تأكيد الإجراء.');setRevision(v=>v+1)}
    }finally{lock.current=false;setBusy(false)}
  }
  return <section className="mx-auto mt-4 max-w-3xl rounded-2xl border border-slate-200 bg-white p-4 text-right dark:border-slate-700 dark:bg-ds-surface" aria-label="دعوات الانضمام" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">دعوات الانضمام</h2><button type="button" disabled={loading||busy} className="ui-button ui-button-secondary" onClick={()=>{setNotice('');setRevision(v=>v+1)}}>تحديث الدعوات</button></div>
    <p className="mt-2 text-sm">معرّف حسابك لمشاركته مع مالك المحل:</p>
    <p dir="ltr" className="mt-1 select-all break-all rounded-lg border p-2 text-sm">{userId}</p>
    <p className="mt-1 text-xs">لا تشارك كلمة المرور أو رموز الدخول. قبول الدعوة لا يغيّر اشتراك الحساب.</p>
    {loading&&<p role="status" className="mt-3 text-sm">جارٍ التحقق من الدعوات...</p>}
    {error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    {notice&&<p role="status" className="mt-3 text-sm">{notice}</p>}
    {!loading&&!error&&!available&&<p className="mt-3 text-sm">خدمة الدعوات غير مفعّلة على الخادم الحالي.</p>}
    {!loading&&available&&!rows.length&&<p className="mt-3 text-sm">لا توجد دعوات معلقة.</p>}
    {available&&rows.map(row=><div key={row.id} className="mt-3 rounded-xl border p-3">
      <p className="font-bold">{row.storeName}</p><p className="text-sm">الدور: {row.role==='manager'?'مدير':'كاشير'} · انتهاء الدعوة: {new Date(row.expiresAt).toLocaleString('ar-YE')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="ui-button ui-button-primary" disabled={busy||Date.parse(row.expiresAt)<=Date.now()} onClick={()=>void respond(row,'accept')}>قبول الدعوة</button>
        <button type="button" className="ui-button ui-button-secondary" disabled={busy} onClick={()=>void respond(row,'decline')}>رفض الدعوة</button>
      </div>
    </div>)}
  </section>
}
