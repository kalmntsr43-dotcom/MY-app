import { LatestRead } from '../../components/latestRead'
import { useEffect, useRef, useState } from 'react'
import { StaffMembershipAuditPanel } from './StaffMembershipAuditPanel'
import type { Store } from '../../domain/types'
import { cancelStaffInvitation, createStaffInvitation, canManageStaffMemberships, isEditableStaffMembership, readStaffMemberships, updateStaffMembership, type StaffMembership, type StaffEditableRole, type StaffEditableStatus } from '../../data/staffMemberships'

const ROLE = {owner:'مالك',manager:'مدير',cashier:'كاشير'}
const STATUS = {active:'نشط',invited:'مدعو',suspended:'موقوف'}

export function StaffMembershipsPanel({store}: {store: Store}) {
  return <StoreMemberships key={JSON.stringify([store.id, store.ownerUserId, store.role, store.syncStatus, store.cacheAccess?.userId, store.cacheAccess?.role])} store={store} />
}

function StoreMemberships({store}: {store: Store}) {
  const [rows,setRows] = useState<StaffMembership[]>([])
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [revision,setRevision] = useState(0)
  const [canManage,setCanManage] = useState(false)
  const [selected,setSelected] = useState<StaffMembership|null>(null)
  const [role,setRole] = useState<StaffEditableRole>('cashier')
  const [status,setStatus] = useState<StaffEditableStatus>('active')
  const [saving,setSaving] = useState(false)
  const [inviteUserId,setInviteUserId] = useState('')
  const [inviteRole,setInviteRole] = useState<StaffEditableRole>('cashier')
  const saveLock = useRef(false)
  const [epoch] = useState(() => new LatestRead())
  function refresh() {
    epoch.invalidate()
    setRows([])
    setSelected(null)
    setCanManage(false)
    setLoading(true)
    setError('')
    setRevision(v=>v+1)
  }
  useEffect(() => {
    epoch.invalidate()
    const active = epoch.captureCurrent()
    void (async()=>{
      const value = await readStaffMemberships(store)
      if (!active()) return
      const capability = await canManageStaffMemberships(store)
      if (active()) { setRows(value); setCanManage(capability) }
    })().catch((caught: unknown) => {
      if (active()) setError(caught instanceof Error ? caught.message : 'تعذر تحميل الحسابات.')
    }).finally(() => {
      if (active()) setLoading(false)
    })
    const clear = () => { epoch.invalidate(); setRows([]); setSelected(null); setCanManage(false); setLoading(false); setError('اتصل بالإنترنت ثم حدّث العضويات.') }
    window.addEventListener('offline',clear)
    return () => { epoch.invalidate(); window.removeEventListener('offline',clear) }
  },[store, revision, epoch])

  function edit(row:StaffMembership) {
    if (!canManage || saving || !isEditableStaffMembership(row)) return
    setSelected(row)
    setRole(row.role === 'manager' ? 'manager':'cashier')
    setStatus(row.status === 'suspended' ? 'suspended':'active')
    setNotice('')
  }
  async function save() {
    if (!selected || !canManage || saveLock.current || !navigator.onLine) return
    if (selected.role === role && selected.status === status) return
    saveLock.current = true
    setSaving(true)
    const stillCurrent = epoch.captureCurrent()
    try {
      await updateStaffMembership(store,selected,role,status)
      if (stillCurrent()) {
        setNotice('تم حفظ تغيير العضوية. قد يحتاج الموظف إلى إعادة تسجيل الدخول.')
        setSelected(null)
        refresh()
      }
    } catch(caught:unknown) {
      if (stillCurrent()) {
        setNotice(caught instanceof Error ? caught.message:'تعذر تأكيد التغيير. حدّث العضويات.')
        setSelected(null)
        refresh()
      }
    } finally {
      saveLock.current = false
      setSaving(false)
    }
  }
  async function manageInvitation(action:'create'|'cancel',row?:StaffMembership) {
    if (!canManage || saveLock.current || !navigator.onLine) return
    if (action==='cancel' && (!row || !window.confirm('إلغاء الدعوة غير المقبولة؟'))) return
    saveLock.current=true
    setSaving(true)
    setNotice('')
    const stillCurrent=epoch.captureCurrent()
    try {
      if(action==='create') await createStaffInvitation(store,inviteUserId,inviteRole)
      else if(row) await cancelStaffInvitation(store,row)
      if(stillCurrent()) {
        setNotice(action==='create'?'تم إرسال الدعوة إلى حساب الموظف. يلزم قبولها من حسابه.':'تم إلغاء الدعوة.')
        setInviteUserId('')
        refresh()
      }
    } catch(caught:unknown) {
      if(stillCurrent()) setNotice(caught instanceof Error?caught.message:'تعذر تأكيد إجراء الدعوة.')
    } finally {
      saveLock.current=false
      setSaving(false)
    }
  }
  return (
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-ds-surface" aria-label="عضويات حسابات المحل">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">حسابات الدخول للمحل</h2>
        <button type="button" disabled={loading||saving} className="ui-button ui-button-secondary" onClick={()=>{setNotice('');refresh()}}>تحديث العضويات</button>
      </div>
      <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">هذه الحسابات منفصلة عن دفتر أجور الموظفين. العضوية مرتبطة بهذا المحل فقط. دعوة الموظف تتطلب حساب دخول مسجلاً مسبقاً وقبولاً من حسابه؛ لا تغيّر شروط الاشتراك.</p>
      {!loading && !error && !canManage && <p className="mt-2 text-sm">إدارة الأدوار والحالات غير متاحة على الخادم الحالي؛ القائمة للعرض فقط.</p>}
      {loading && <p role="status" className="mt-3 text-sm">جارٍ التحقق من عضويات المحل...</p>}
      {error && <p role="alert" className="mt-3 text-sm font-bold text-red-700">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm font-bold">{notice}</p>}
      {!loading && !error && <div className="mt-3 overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead><tr className="border-b"><th className="p-2">الحساب</th><th className="p-2">الدور</th><th className="p-2">الحالة</th>{canManage && <th className="p-2">الإدارة</th>}</tr></thead>
          <tbody>{rows.map(row=><tr key={row.id} className="border-b">
            <td className="p-2"><span className="block font-semibold">{row.userId===store.ownerUserId?'حسابك':'حساب موظف'}</span><span dir="ltr" className="block break-all text-xs text-slate-500">{row.userId}</span></td>
            <td className="p-2">{ROLE[row.role]}</td><td className="p-2">{STATUS[row.status]}</td>
            {canManage && <td className="p-2">{isEditableStaffMembership(row) ? <button type="button" className="ui-button ui-button-secondary" disabled={saving} onClick={()=>edit(row)}>تعديل</button> : row.status==='invited' && row.role!=='owner' ? <button type="button" className="ui-button ui-button-secondary" disabled={saving} onClick={()=>void manageInvitation('cancel',row)}>إلغاء الدعوة</button> : '—'}</td>}
          </tr>)}</tbody>
        </table>
      </div>}
      {canManage && !loading && !error && <div className="mt-4 rounded-xl border p-4">
        <h3 className="font-bold">دعوة موظف بحسابه الحالي</h3>
        <p className="mt-1 text-sm">اطلب من الموظف معرّف حسابه من قسم دعوات المحلات. تنتهي الدعوة بعد سبعة أيام؛ لا ترسل كلمة المرور.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-bold">معرّف حساب الموظف<input dir="ltr" disabled={saving} className="mt-1 block min-h-12 w-full rounded-xl border px-3" value={inviteUserId} onChange={e=>setInviteUserId(e.target.value)} /></label>
          <label className="text-sm font-bold">الدور<select disabled={saving} className="mt-1 block min-h-12 w-full rounded-xl border px-3" value={inviteRole} onChange={e=>setInviteRole(e.target.value==='manager'?'manager':'cashier')}><option value="cashier">كاشير</option><option value="manager">مدير</option></select></label>
        </div>
        <button type="button" className="ui-button ui-button-primary mt-3" disabled={saving||!inviteUserId.trim()} onClick={()=>void manageInvitation('create')}>إرسال الدعوة</button>
      </div>}
      {canManage && !loading && !error && <StaffMembershipAuditPanel key={store.id+':'+revision} store={store} />}
      {selected && canManage && !loading && !error && <div className="mt-4 rounded-xl border p-4">
        <h3 className="font-bold">تعديل عضوية الموظف</h3>
        <p dir="ltr" className="mt-1 break-all text-xs">{selected.userId}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-bold">الدور<select disabled={saving} className="mt-1 block min-h-12 w-full rounded-xl border px-3" value={role} onChange={e=>setRole(e.target.value==='manager'?'manager':'cashier')}><option value="cashier">كاشير</option><option value="manager">مدير</option></select></label>
          <label className="text-sm font-bold">الحالة<select disabled={saving} className="mt-1 block min-h-12 w-full rounded-xl border px-3" value={status} onChange={e=>setStatus(e.target.value==='suspended'?'suspended':'active')}><option value="active">نشط</option><option value="suspended">موقوف</option></select></label>
        </div>
        <p className="mt-2 text-sm">إيقاف العضوية يمنع الدخول إلى بيانات هذا المحل ولا يحذف السجلات المالية أو حساب الموظف.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="ui-button ui-button-primary" disabled={saving||(selected.role===role&&selected.status===status)} onClick={()=>void save()}>{saving?'جارٍ الحفظ...':'تأكيد التغيير'}</button>
          <button type="button" className="ui-button ui-button-secondary" disabled={saving} onClick={()=>setSelected(null)}>إلغاء</button>
        </div>
      </div>}
    </section>
  )
}
