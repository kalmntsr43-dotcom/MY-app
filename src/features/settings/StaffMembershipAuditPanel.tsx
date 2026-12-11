import {useEffect,useState} from 'react'
import type {Store} from '../../domain/types'
import {readStaffAuditEntries,type StaffAuditEntry} from '../../data/staffMemberships'
const LABELS={staff_membership_updated:'تعديل العضوية',staff_invitation_created:'إنشاء دعوة',staff_invitation_accept:'قبول الدعوة',staff_invitation_decline:'رفض الدعوة',staff_invitation_cancel:'إلغاء الدعوة'}
const ROLE={manager:'مدير',cashier:'كاشير'}
const STATUS={active:'نشط',suspended:'موقوف'}
export function StaffMembershipAuditPanel({store}:{store:Store}){
  const [entries,setEntries]=useState<StaffAuditEntry[]>([])
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [revision,setRevision]=useState(0)
  useEffect(()=>{
    let active=true
    setEntries([]);setLoading(true);setError('')
    void readStaffAuditEntries(store).then(rows=>{if(active)setEntries(rows)}).catch((caught:unknown)=>{if(active)setError(caught instanceof Error?caught.message:'تعذر قراءة السجل.')}).finally(()=>{if(active)setLoading(false)})
    const clear=()=>{active=false;setEntries([]);setLoading(false);setError('أعد الاتصال ثم حدّث السجل.')}
    window.addEventListener('offline',clear)
    return()=>{active=false;window.removeEventListener('offline',clear)}
  },[store.id,store.ownerUserId,revision])
  return <section className="mt-4 rounded-xl border p-4" aria-label="سجل تدقيق العضويات">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">سجل تغييرات العضويات</h3><button type="button" disabled={loading} className="ui-button ui-button-secondary" onClick={()=>setRevision(v=>v+1)}>تحديث السجل</button></div>
    <p className="mt-1 text-xs">آخر 50 إجراءً مؤكداً من الخادم، دون عرض رموز الجلسات أو كلمات المرور.</p>
    {loading&&<p role="status" className="mt-2 text-sm">جارٍ تحميل السجل...</p>}
    {error&&<p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    {!loading&&!error&&!entries.length&&<p className="mt-2 text-sm">لا توجد تغييرات مسجلة بعد.</p>}
    {!loading&&!error&&entries.map(row=><article key={row.id} className="mt-3 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><strong>{LABELS[row.action]}</strong><time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString('ar-YE')}</time></div>
      <p className="mt-1">بواسطة: <span dir="ltr" className="break-all">{row.actorUserId}</span></p>
      <p>الحساب المستهدف: <span dir="ltr" className="break-all">{row.targetUserId}</span></p>
      {row.role&&<p>الدور: {row.previousRole?ROLE[row.previousRole]+' ← ':''}{ROLE[row.role]}</p>}
      {row.status&&<p>الحالة: {row.previousStatus?STATUS[row.previousStatus]+' ← ':''}{STATUS[row.status]}</p>}
    </article>)}
  </section>
}
