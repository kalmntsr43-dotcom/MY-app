import {useCallback,useState} from 'react'
import {useOnlineRead} from '../../components/useOnlineRead'
import type {Store} from '../../domain/types'
import {readStaffAuditEntries,type StaffAuditEntry} from '../../data/staffMemberships'
const LABELS={staff_membership_updated:'تعديل العضوية',staff_invitation_created:'إنشاء دعوة',staff_invitation_accept:'قبول الدعوة',staff_invitation_decline:'رفض الدعوة',staff_invitation_cancel:'إلغاء الدعوة'}
const ROLE={manager:'مدير',cashier:'كاشير'}
const STATUS={active:'نشط',suspended:'موقوف'}
const EMPTY_AUDIT: StaffAuditEntry[]=[]
export function StaffMembershipAuditPanel({store}:{store:Store}){
  const [revision,setRevision]=useState(0)
  const load=useCallback(()=>readStaffAuditEntries(store),[store])
  const key=JSON.stringify([store.id,store.ownerUserId,store.role,store.syncStatus,store.cacheAccess?.userId,store.cacheAccess?.role,revision])
  const {data:entries,loading,error}=useOnlineRead(key,EMPTY_AUDIT,load,'تعذر قراءة السجل.','أعد الاتصال ثم حدّث السجل.',true)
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
