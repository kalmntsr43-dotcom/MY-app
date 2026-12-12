import { useEffect, useRef, useState } from 'react'
import { getActorBoundSupabaseClient, getSupabaseClient } from '../../supabaseClient'
import { SUBSCRIPTION_PLANS, parseActivationDuration, subscriptionDurationLabel } from '../../domain/subscriptionPlans'
import { ActivationManagementPanel } from './ActivationManagementPanel'
import { PlatformStoresPanel } from './PlatformStoresPanel'
import { loadPlatformAccounts } from './platformDirectory'
import { PlatformOverviewPanel } from './PlatformOverviewPanel'
import { isAccountExpiringSoon, type AccountAccessRow } from './accountAccessParser'

type AccountRow = AccountAccessRow
export function AdminScreen({userId}:{userId:string}) {
  async function adminClient(){
    const client=await getActorBoundSupabaseClient(userId)
    const {data,error}=await client.rpc('is_current_user_app_admin')
    if(error||data!==true)throw new Error('هذه العملية متاحة لمسؤول النظام فقط.')
    return client
  }
  async function assertCurrentAdmin(){
    const {data,error}=await getSupabaseClient().auth.getSession()
    if(error||data.session?.user.id!==userId)throw new Error('تغير حساب الإدارة.')
    await adminClient()
  }
  const [listError, setListError] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [accounts, setAccounts] = useState<AccountRow[]>([])
  const [accountsTotal,setAccountsTotal]=useState(0)
  const reloadSequence=useRef(0)
  const [accountOffset,setAccountOffset]=useState(0)
  const [durationDays, setDurationDays] = useState('365')
  const [maxRedemptions, setMaxRedemptions] = useState('1')
  const [expiresOn, setExpiresOn] = useState('')
  const [generatedCode, setGeneratedCode] = useState('')
  const [generatedDuration,setGeneratedDuration]=useState<number|null>(null)
  const [managementRevision,setManagementRevision]=useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function reload() {
    const sequence=++reloadSequence.current
    setLoading(true)
    setListError('')
    try {
      const result=await loadPlatformAccounts(userId,25,accountOffset,search,filter)
      if(sequence===reloadSequence.current){setAccounts(result.items);setAccountsTotal(result.total)}
    } catch (caught) {
      if(sequence===reloadSequence.current){setAccounts([]);setAccountsTotal(0);setListError(caught instanceof Error ? caught.message : 'تعذر تحميل حسابات التطبيق')}
    } finally {
      if(sequence===reloadSequence.current)setLoading(false)
    }
  }

  useEffect(() => { const timer=window.setTimeout(()=>void reload(),search?250:0); return()=>{window.clearTimeout(timer);reloadSequence.current+=1} }, [userId,search,filter,accountOffset,managementRevision])

  async function createCode() {
    setError('')
    setNotice('')
    setGeneratedCode('')
    setGeneratedDuration(null)
    let days:number
    try {days=parseActivationDuration(durationDays)} catch(caught){setError(caught instanceof Error?caught.message:'مدة غير صالحة');return}
    const uses = Number(maxRedemptions)
    if (!Number.isInteger(uses) || uses < 1 || uses > 1000) {
      setError('عدد مرات الاستخدام يجب أن يكون بين 1 و1000.')
      return
    }
    const expiryTimestamp = expiresOn ? Date.parse(`${expiresOn}T23:59:59`) : null
    if (expiryTimestamp !== null && (!Number.isFinite(expiryTimestamp) || expiryTimestamp <= Date.now())) {
      setError('تاريخ انتهاء الكود يجب أن يكون في المستقبل.')
      return
    }
    const expiresAt = expiryTimestamp === null ? null : new Date(expiryTimestamp).toISOString()
    setBusy(true)
    try {
      const client=await adminClient()
      const { data, error: rpcError } = await client.rpc('create_activation_code', {
        p_duration_days: days,
        p_max_redemptions: uses,
        p_expires_at: expiresAt,
      })
      if (rpcError) throw rpcError
      if (typeof data !== 'string' || !data) throw new Error('لم يرجع الخادم كود التفعيل.')
      await assertCurrentAdmin()
      setGeneratedCode(data)
      setGeneratedDuration(days)
      setManagementRevision(v=>v+1)
      setNotice('تم إنشاء الكود. انسخه الآن واحفظه؛ لن يظهر كاملاً مرة أخرى.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إنشاء كود التفعيل')
    } finally {
      setBusy(false)
    }
  }

  async function changeAccountStatus(account: AccountRow) {
    if (busy || loading) return
    if (account.user_id === userId || (account.is_admin && account.status !== 'blocked')) {
      setNotice('')
      setError('حساب الإدارة الحالي محمي من تغيير حالة الإيقاف من هذه الشاشة.')
      return
    }
    const nextStatus = account.status === 'blocked' ? 'active' : 'blocked'
    if (!window.confirm(`${nextStatus === 'blocked' ? 'إيقاف' : 'رفع إيقاف'} الحساب ${account.email || account.user_id}؟`)) return
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const client=await adminClient()
      const { error: rpcError } = await client.rpc('set_account_access_status', {
        p_user_id: account.user_id,
        p_status: nextStatus,
      })
      if (rpcError) throw rpcError
      await assertCurrentAdmin()
      setNotice(nextStatus === 'blocked' ? 'تم إيقاف الحساب.' : 'تم رفع الإيقاف عن الحساب. تبقى صلاحية الدخول مرتبطة بالتجربة أو الاشتراك.')
      setManagementRevision(v=>v+1)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحديث حالة الحساب')
    } finally {
      setBusy(false)
    }
  }

  async function copyCode() {
    try {
      await assertCurrentAdmin()
      await navigator.clipboard.writeText(generatedCode)
      setNotice('تم نسخ كود التفعيل.')
    } catch {
      setNotice('انسخ الكود يدوياً من الحقل.')
    }
  }


  return (
    <main className="page-admin mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <header className="flex flex-col gap-4 rounded-[1.6rem] border border-slate-200/80 bg-white p-5 shadow-[0_12px_32px_rgba(16,36,58,0.045)] sm:flex-row sm:items-end sm:justify-between sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div>
          <p className="text-xs font-extrabold tracking-wide text-[#0B6B65] dark:text-teal-300">إدارة الاشتراكات والصلاحيات</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-[#16324F] dark:text-slate-100 sm:text-[1.75rem]">إدارة حسابات التطبيق</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">متابعة حالة الحسابات وإصدار أكواد الاشتراك من لوحة تحكم واضحة.</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-bold text-slate-600 shadow-sm dark:border-slate-700 dark:bg-[#0b2035] dark:text-slate-300">
          {loading || listError ? 'عدد الحسابات غير متاح حالياً' : `${accounts.length.toLocaleString('en-US')} حساب في الصفحة`}
        </div>
      </header>

      <PlatformOverviewPanel userId={userId} revision={managementRevision} />
      <PlatformStoresPanel userId={userId} revision={managementRevision} />
      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div className="mb-4">
          <h2 className="font-extrabold text-[#16324F] dark:text-slate-100">إنشاء كود تفعيل</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">حدد مدة الاشتراك وعدد مرات استخدام الكود. يظهر الكود كاملاً مرة واحدة فقط.</p>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3" aria-label="باقات الاشتراك">
          {SUBSCRIPTION_PLANS.map(plan=><button key={plan.id} type="button" aria-pressed={durationDays===String(plan.days)} disabled={busy} onClick={()=>setDurationDays(String(plan.days))} className="ui-button ui-button-secondary flex-col"><strong>{plan.label}</strong><span>{plan.days} يومًا</span></button>)}
        </div>
        <p className="mt-2 text-xs">اختر الشهري أو السنوي، أو مدة مخصصة. التفعيل بواسطة الكود وليس خصماً مالياً تلقائياً.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <label className="text-sm font-semibold text-slate-700">مدة الاشتراك بالأيام
            <input type="number" min="1" max="3650" value={durationDays} onChange={(event) => setDurationDays(event.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" />
          </label>
          <label className="text-sm font-semibold text-slate-700">عدد مرات الاستخدام
            <input type="number" min="1" max="1000" value={maxRedemptions} onChange={(event) => setMaxRedemptions(event.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
          </label>
          <label className="text-sm font-semibold text-slate-700">انتهاء صلاحية الكود (اختياري)
            <input type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
          </label>
          <button type="button" disabled={busy} onClick={() => void createCode()} className="min-h-12 self-end rounded-xl bg-[#0B6B65] px-5 font-extrabold text-white shadow-sm transition duration-200 hover:-translate-y-0.5 hover:bg-[#095a55] disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'جارٍ التنفيذ...' : 'إنشاء كود'}</button>
        </div>
        {generatedCode && (
          <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-300/20 dark:bg-emerald-300/[0.06]">
            <p className="text-sm font-extrabold text-emerald-900 dark:text-emerald-200">كود التفعيل الجديد{generatedDuration!==null?' · '+subscriptionDurationLabel(generatedDuration):''}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input readOnly value={generatedCode} dir="ltr" className="min-h-12 min-w-0 flex-1 rounded-xl border border-emerald-300 bg-white px-3 font-mono font-bold tracking-wider text-slate-900" />
              <button type="button" onClick={() => void copyCode()} className="min-h-12 rounded-xl border border-emerald-400 px-4 font-bold text-emerald-900">نسخ الكود</button>
            </div>
            <p className="mt-2 text-xs text-emerald-800">يُخزّن الخادم بصمة مشفّرة للكود، ويظهر النص الكامل مرة واحدة فقط عند الإنشاء.</p>
          </div>
        )}
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_10px_28px_rgba(16,36,58,0.04)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-extrabold text-[#16324F] dark:text-slate-100">حسابات المستخدمين</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">حالة التجربة والاشتراك وإمكانية الدخول لكل حساب.</p>
          </div>
          <button type="button" onClick={() => void reload()} disabled={loading || busy} className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-200">تحديث القائمة</button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold">بحث بالبريد أو معرف الحساب
            <input type="search" value={search} onChange={event => {setSearch(event.target.value);setAccountOffset(0)}} className="mt-1 min-h-12 w-full rounded-xl border px-3" />
          </label>
          <label className="text-sm font-semibold">حالة الاشتراك
            <select value={filter} onChange={event => {setFilter(event.target.value);setAccountOffset(0)}} className="mt-1 min-h-12 w-full rounded-xl border px-3">
              <option value="all">جميع الحسابات</option>
              <option value="trial">تجربة مجانية</option>
              <option value="subscription">اشتراك فعّال</option>
              <option value="blocked">موقوف</option>
              <option value="expired">منتهي</option>
              <option value="expiring">ينتهي خلال 7 أيام</option>
            </select>
          </label>
        </div>
        {!loading && !listError && <p className="mt-2 text-xs" aria-live="polite">{accounts.length} من {accountsTotal} حساب مطابق · 25 حسابًا في الصفحة</p>}
        {loading ? <p className="rounded-2xl bg-slate-50 py-10 text-center text-sm text-slate-500 dark:bg-white/[0.03] dark:text-slate-400">جارٍ تحميل الحسابات...</p> : listError ? (
          <p role="alert" className="mt-4 rounded-xl border border-red-300 p-4 text-sm text-red-700 dark:text-red-200">{listError}</p>
        ) : accounts.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">لا توجد حسابات مطابقة للبحث أو التصفية.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {accounts.map((account) => (
              <article key={account.user_id} className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 transition duration-200 hover:border-teal-200 hover:bg-white dark:border-slate-700 dark:bg-white/[0.025] dark:hover:border-teal-800">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-all font-bold text-[#16324F] dark:text-slate-100">{account.email || 'بدون بريد ظاهر'}</p>
                    {account.is_test_account && <p className="mt-1 text-xs font-semibold text-slate-600 dark:text-slate-300">حساب تجريبي · مستبعد من إحصائيات العملاء</p>}
                    <p className="mt-1 break-all font-mono text-xs text-slate-500 dark:text-slate-400">{account.user_id}</p>
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                      {account.access_mode === 'trial' ? `تجربة مجانية · متبقي ${account.remaining_days} يوماً`
                        : account.access_mode === 'subscription' ? `اشتراك فعّال حتى ${new Date(account.subscription_until ?? '').toLocaleDateString('ar-YE')} · متبقي ${account.remaining_days} يوماً`
                          : account.access_mode === 'blocked' ? 'حساب موقوف'
                            : 'انتهت التجربة أو الاشتراك'}
                    </p>
                    {isAccountExpiringSoon(account) && <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">قريب الانتهاء — متبقي {account.remaining_days} أيام</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={account.status === 'blocked' ? 'rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-800' : 'rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800'}>{account.status === 'blocked' ? 'موقوف' : account.access_mode === 'expired' ? 'غير موقوف · منتهي' : 'نشط'}</span>
                    <button type="button" disabled={busy || loading || account.user_id===userId || (account.is_admin && account.status !== 'blocked')} onClick={() => void changeAccountStatus(account)} className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-200">{account.user_id === userId || (account.is_admin && account.status !== 'blocked') ? 'حساب إدارة · محمي' : account.status === 'blocked' ? 'رفع الإيقاف' : 'إيقاف الحساب'}</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
        {!loading&&!listError&&<div className="mt-4 flex items-center justify-between gap-3"><button type="button" disabled={accountOffset===0||busy} className="ui-button ui-button-secondary" onClick={()=>setAccountOffset(v=>Math.max(0,v-25))}>السابق</button><span className="text-xs text-slate-500">صفحة {Math.floor(accountOffset/25)+1} · {Math.min(accountOffset+accounts.length,accountsTotal)} من {accountsTotal}</span><button type="button" disabled={busy||accountOffset+accounts.length>=accountsTotal} className="ui-button ui-button-secondary" onClick={()=>setAccountOffset(v=>v+25)}>التالي</button></div>}
      </section>

      <ActivationManagementPanel userId={userId} revision={managementRevision} />
      {error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 dark:border-red-300/20 dark:bg-red-300/[0.06] dark:text-red-200">{error}</p>}
      {notice && <p role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 dark:border-emerald-300/20 dark:bg-emerald-300/[0.06] dark:text-emerald-200">{notice}</p>}
    </main>
  )
}
