import { useState, type FormEvent } from 'react'
import { getSupabaseClient } from '../../supabaseClient'

type Mode = 'signin' | 'signup'

function friendlyAuthError(message: string): string {
  const value = message.toLowerCase()
  if (value.includes('invalid login credentials')) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
  if (value.includes('email not confirmed')) return 'أكد بريدك الإلكتروني أولاً ثم سجّل الدخول.'
  if (value.includes('user already registered')) return 'هذا البريد مسجل مسبقاً. اختر تسجيل الدخول.'
  if (value.includes('password should be at least')) return 'كلمة المرور قصيرة؛ استخدم 8 أحرف على الأقل.'
  if (value.includes('rate limit')) return 'محاولات كثيرة خلال وقت قصير. انتظر قليلاً ثم حاول.'
  if (value.includes('network') || value.includes('fetch')) return 'تعذر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.'
  return 'تعذر إكمال العملية. تحقق من البيانات وحاول مرة أخرى.'
}

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')

    const normalizedEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('أدخل بريدًا إلكترونيًا صحيحًا.')
      return
    }
    if (password.length < 8) {
      setError('كلمة المرور يجب ألا تقل عن 8 أحرف.')
      return
    }

    setBusy(true)
    try {
      const auth = getSupabaseClient().auth
      if (mode === 'signup') {
        const { data, error: authError } = await auth.signUp({
          email: normalizedEmail,
          password,
          options: { emailRedirectTo: window.location.origin },
        })
        if (authError) throw authError
        if (!data.session) {
          setNotice('تم إنشاء الحساب. إذا كان تأكيد البريد مفعّلاً، افتح بريدك واضغط رابط التأكيد ثم سجّل الدخول. تبدأ التجربة من وقت إنشاء الحساب ومدتها 30 يوماً.')
        } else {
          setNotice('تم إنشاء الحساب وتسجيل الدخول. بدأت تجربتك المجانية لمدة 30 يوماً.')
        }
      } else {
        const { error: authError } = await auth.signInWithPassword({
          email: normalizedEmail,
          password,
        })
        if (authError) throw authError
      }
    } catch (caught) {
      setError(friendlyAuthError(caught instanceof Error ? caught.message : 'unknown'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-4">
      <section className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <header className="bg-[#0f2a47] px-6 py-7 text-white">
          <div className="text-sm font-bold text-orange-300">دفتر المحل الذكي</div>
          <h1 className="mt-2 text-2xl font-black">{mode === 'signin' ? 'تسجيل الدخول' : 'إنشاء حساب المالك'}</h1>
          <p className="mt-2 text-sm leading-6 text-slate-200">
            {mode === 'signin' ? 'ادخل إلى حسابك لمتابعة إدارة محلك.' : 'أنشئ حسابك لتحصل على تجربة مجانية لمدة 30 يوماً مرتبطة بحسابك. بيانات محلك تبقى محفوظة بعد انتهاء التجربة.'}
          </p>
        </header>

        <form onSubmit={submit} className="space-y-4 p-6">
          <label className="block">
            <span className="mb-2 block text-sm font-bold text-slate-700">البريد الإلكتروني</span>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com"
              className="min-h-12 w-full rounded-xl border border-slate-300 px-4 text-left outline-none focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100"
              dir="ltr"
            />
          </label>

          <label className="block">
            <span className="mb-2 block text-sm font-bold text-slate-700">كلمة المرور</span>
            <input
              type="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              required
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="8 أحرف على الأقل"
              className="min-h-12 w-full rounded-xl border border-slate-300 px-4 outline-none focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100"
            />
          </label>

          {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
          {notice && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold leading-6 text-emerald-800">{notice}</p>}

          <button
            type="submit"
            disabled={busy}
            className="min-h-12 w-full rounded-xl bg-[#e8590c] px-5 font-extrabold text-white transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? 'جارٍ التنفيذ...' : mode === 'signin' ? 'دخول إلى الحساب' : 'إنشاء الحساب'}
          </button>

          <div className="text-center text-sm text-slate-600">
            {mode === 'signin' ? 'ليس لديك حساب؟' : 'لديك حساب بالفعل؟'}
            <button
              type="button"
              onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(''); setNotice('') }}
              className="mr-2 font-extrabold text-[#0f2a47] underline underline-offset-4"
            >
              {mode === 'signin' ? 'إنشاء حساب جديد' : 'تسجيل الدخول'}
            </button>
          </div>
        </form>
      </section>
    </main>
  )
}
