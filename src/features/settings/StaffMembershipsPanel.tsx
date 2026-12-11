import { useEffect, useState } from 'react'
import type { Store } from '../../domain/types'
import { readStaffMemberships, type StaffMembership } from '../../data/staffMemberships'

const ROLE = {owner:'مالك',manager:'مدير',cashier:'كاشير'}
const STATUS = {active:'نشط',invited:'مدعو',suspended:'موقوف'}

export function StaffMembershipsPanel({store}: {store: Store}) {
  const [rows,setRows] = useState<StaffMembership[]>([])
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState('')
  const [revision,setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setRows([])
    setLoading(true)
    setError('')
    void readStaffMemberships(store).then(value => {
      if (active) setRows(value)
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذر تحميل الحسابات.')
    }).finally(() => {
      if (active) setLoading(false)
    })
    const clear = () => { active = false; setRows([]); setLoading(false); setError('اتصل بالإنترنت ثم حدّث العضويات.') }
    window.addEventListener('offline',clear)
    return () => { active = false; window.removeEventListener('offline',clear) }
  },[store.id, store.ownerUserId, store.role, revision])
  return (
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]" aria-label="عضويات حسابات المحل">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">حسابات الدخول للمحل</h2>
        <button type="button" disabled={loading} className="ui-button ui-button-secondary" onClick={()=>setRevision(v=>v+1)}>تحديث العضويات</button>
      </div>
      <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">هذه الحسابات منفصلة عن دفتر أجور الموظفين. تعرض العضويات الموجودة في هذا المحل فقط من الخادم. إضافة الحسابات وتغيير أدوارها أو إيقافها غير متاحة بعد.</p>
      {loading && <p role="status" className="mt-3 text-sm">جارٍ التحقق من عضويات المحل...</p>}
      {error && <p role="alert" className="mt-3 text-sm font-bold text-red-700">{error}</p>}
      {!loading && !error && <div className="mt-3 overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead><tr className="border-b"><th className="p-2">الحساب</th><th className="p-2">الدور</th><th className="p-2">الحالة</th></tr></thead>
          <tbody>{rows.map(row=><tr key={row.id} className="border-b">
            <td className="p-2"><span className="block font-semibold">{row.userId===store.ownerUserId?'حسابك':'حساب موظف'}</span><span dir="ltr" className="block break-all text-xs text-slate-500">{row.userId}</span></td>
            <td className="p-2">{ROLE[row.role]}</td><td className="p-2">{STATUS[row.status]}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
  )
}
