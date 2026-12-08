import { useEffect, useState } from 'react'
import { getSupabaseClient } from '../../supabaseClient'

interface AccountRow {
  user_id: string
  email: string
  status: 'active' | 'blocked'
  trial_started_at: string
  trial_days: number
  subscription_until: string | null
  remaining_days: number
  access_mode: 'trial' | 'subscription' | 'expired' | 'blocked'
}

export function AdminScreen() {
  const [accounts, setAccounts] = useState<AccountRow[]>([])
  const [durationDays, setDurationDays] = useState('365')
  const [maxRedemptions, setMaxRedemptions] = useState('1')
  const [expiresOn, setExpiresOn] = useState('')
  const [generatedCode, setGeneratedCode] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function reload() {
    setLoading(true)
    setError('')
    try {
      const { data, error: rpcError } = await getSupabaseClient().rpc('admin_list_account_access')
      if (rpcError) throw rpcError
      setAccounts(Array.isArray(data) ? data as AccountRow[] : [])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل حسابات التطبيق')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void reload() }, [])

  async function createCode() {
    setError('')
    setNotice('')
    setGeneratedCode('')
    const days = Number(durationDays)
    const uses = Number(maxRedemptions)
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      setError('مدة الكود يجب أن تكون بين يوم واحد و3650 يوماً.')
      return
    }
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
      const { data, error: rpcError } = await getSupabaseClient().rpc('create_activation_code', {
        p_duration_days: days,
        p_max_redemptions: uses,
        p_expires_at: expiresAt,
      })
      if (rpcError) throw rpcError
      if (typeof data !== 'string' || !data) throw new Error('لم يرجع الخادم كود التفعيل.')
      setGeneratedCode(data)
      setNotice('تم إنشاء الكود. انسخه الآن واحفظه؛ لن يظهر كاملاً مرة أخرى.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إنشاء كود التفعيل')
    } finally {
      setBusy(false)
    }
  }

  async function changeAccountStatus(account: AccountRow) {
    const nextStatus = account.status === 'blocked' ? 'active' : 'blocked'
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const { error: rpcError } = await getSupabaseClient().rpc('set_account_access_status', {
        p_user_id: account.user_id,
        p_status: nextStatus,
      })
      if (rpcError) throw rpcError
      setNotice(nextStatus === 'blocked' ? 'تم إيقاف الحساب.' : 'تم إعادة تفعيل الحساب.')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحديث حالة الحساب')
    } finally {
      setBusy(false)
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(generatedCode)
      setNotice('تم نسخ كود التفعيل.')
    } catch {
      setNotice('انسخ الكود يدوياً من الحقل.')
    }
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-black text-[#0f2a47]">إدارة حسابات التطبيق</h1>
      <p className="mt-2 text-sm leading-6 text-slate-500">إدارة صلاحية الحسابات وإنشاء أكواد الاشتراك. جميع العمليات الحساسة تتحقق من صلاحية المسؤول داخل قاعدة البيانات.</p>

      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold text-slate-900">إنشاء كود تفعيل</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <label className="text-sm font-semibold text-slate-700">مدة الاشتراك بالأيام
            <input type="number" min="1" max="3650" value={durationDays} onChange={(event) => setDurationDays(event.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
          </label>
          <label className="text-sm font-semibold text-slate-700">عدد مرات الاستخدام
            <input type="number" min="1" max="1000" value={maxRedemptions} onChange={(event) => setMaxRedemptions(event.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
          </label>
          <label className="text-sm font-semibold text-slate-700">انتهاء صلاحية الكود (اختياري)
            <input type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
          </label>
          <button type="button" disabled={busy} onClick={() => void createCode()} className="min-h-12 self-end rounded-xl bg-[#e8590c] px-5 font-bold text-white disabled:opacity-50">{busy ? 'جارٍ التنفيذ...' : 'إنشاء كود'}</button>
        </div>
        {generatedCode && (
          <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
            <p className="text-sm font-bold text-emerald-900">كود التفعيل الجديد</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input readOnly value={generatedCode} dir="ltr" className="min-h-12 min-w-0 flex-1 rounded-xl border border-emerald-300 bg-white px-3 font-mono font-bold tracking-wider" />
              <button type="button" onClick={() => void copyCode()} className="min-h-12 rounded-xl border border-emerald-400 px-4 font-bold text-emerald-900">نسخ الكود</button>
            </div>
            <p className="mt-2 text-xs text-emerald-800">يُخزّن الخادم بصمة مشفّرة للكود، ويظهر النص الكامل مرة واحدة فقط عند الإنشاء.</p>
          </div>
        )}
      </section>

      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold text-slate-900">حسابات المستخدمين ({accounts.length})</h2>
          <button type="button" onClick={() => void reload()} disabled={loading} className="min-h-10 rounded-xl border border-slate-300 px-4 text-sm font-bold disabled:opacity-50">تحديث القائمة</button>
        </div>
        {loading ? <p className="py-8 text-center text-sm text-slate-500">جارٍ تحميل الحسابات...</p> : accounts.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">لا توجد حسابات مسجلة بعد.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {accounts.map((account) => (
              <article key={account.user_id} className="rounded-2xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-all font-bold text-slate-900">{account.email || 'بدون بريد ظاهر'}</p>
                    <p className="mt-1 break-all font-mono text-xs text-slate-500">{account.user_id}</p>
                    <p className="mt-2 text-sm text-slate-600">
                      {account.access_mode === 'trial' ? `تجربة مجانية · متبقي ${account.remaining_days} يوماً`
                        : account.access_mode === 'subscription' ? `اشتراك فعّال حتى ${new Date(account.subscription_until ?? '').toLocaleDateString('ar-YE')}`
                          : account.access_mode === 'blocked' ? 'حساب موقوف'
                            : 'انتهت التجربة أو الاشتراك'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={account.status === 'blocked' ? 'rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-800' : 'rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800'}>{account.status === 'blocked' ? 'موقوف' : 'نشط'}</span>
                    <button type="button" disabled={busy} onClick={() => void changeAccountStatus(account)} className="min-h-10 rounded-xl border border-slate-300 px-3 text-xs font-bold disabled:opacity-50">{account.status === 'blocked' ? 'إعادة التفعيل' : 'إيقاف الحساب'}</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
      {notice && <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{notice}</p>}
    </main>
  )
}
