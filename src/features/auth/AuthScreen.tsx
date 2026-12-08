import { useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  BarChart3,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  Package,
  ShieldCheck,
  ShoppingCart,
  Wallet,
} from 'lucide-react'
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

const benefits = [
  { icon: ShoppingCart, title: 'بيع أسرع', detail: 'واجهة مباشرة للعمليات اليومية' },
  { icon: Package, title: 'مخزون أوضح', detail: 'تابع الأصناف والكميات والنواقص' },
  { icon: Wallet, title: 'حسابات مرتبة', detail: 'الديون والصندوق والمصروفات' },
  { icon: BarChart3, title: 'صورة أشمل', detail: 'تقارير تساعدك على فهم أداء محلك' },
]

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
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
          setNotice('تم إنشاء حسابك وبدأ احتساب التجربة المجانية لمدة 30 يوماً تلقائياً من وقت التسجيل. لا تحتاج موافقة إدارية أو كود تفعيل للبدء. إذا طُلب تأكيد البريد، أكّد بريدك مرة واحدة ثم سجّل الدخول.')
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

  function changeMode(nextMode: Mode) {
    setMode(nextMode)
    setError('')
    setNotice('')
    setPassword('')
    setShowPassword(false)
  }

  return (
    <main dir="rtl" className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#f3f6f9] px-3 py-6 sm:px-6 sm:py-10">
      <div aria-hidden="true" className="pointer-events-none absolute -right-32 -top-40 h-96 w-96 rounded-full bg-[#e8590c]/[0.07] blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-48 -left-32 h-[30rem] w-[30rem] rounded-full bg-[#0f2a47]/[0.07] blur-3xl" />

      <section className="relative grid w-full max-w-6xl overflow-hidden rounded-[28px] border border-slate-200/80 bg-white shadow-[0_24px_80px_rgba(15,42,71,0.12)] sm:rounded-[34px] lg:min-h-[690px] lg:grid-cols-2">
        <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#0f2a47] p-10 text-white lg:flex xl:p-12">
          <div aria-hidden="true" className="pointer-events-none absolute -left-28 -top-20 h-80 w-80 rounded-full border-[48px] border-white/[0.045]" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-36 -right-24 h-96 w-96 rounded-full border-[54px] border-[#e8590c]/[0.12]" />

          <div className="relative">
            <div className="flex items-center gap-3">
              <div className="grid size-12 place-items-center rounded-2xl bg-[#e8590c] text-2xl font-black text-white shadow-lg shadow-black/20">د</div>
              <div>
                <p className="text-base font-black">دفتر المحل الذكي</p>
                <p className="mt-0.5 text-xs font-medium text-slate-300">إدارة محلك بوضوح وثقة</p>
              </div>
            </div>

            <div className="mt-16 max-w-md">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1.5 text-xs font-bold text-orange-200">
                <span className="size-1.5 rounded-full bg-[#e8590c]" />
                كل أعمال محلك في مكان واحد
              </span>
              <h2 className="mt-6 text-4xl font-black leading-[1.45] xl:text-[2.7rem]">
                يومك التجاري،<br />
                <span className="text-orange-300">أصبح أوضح.</span>
              </h2>
              <p className="mt-5 max-w-sm text-sm leading-8 text-slate-300">
                سجّل مبيعاتك، تابع مخزونك، راجع ديونك، واعرف ما يحدث في محلك من شاشة واحدة سهلة.
              </p>
            </div>
          </div>

          <div className="relative grid grid-cols-2 gap-3">
            {benefits.map(({ icon: Icon, title, detail }) => (
              <div key={title} className="flex min-h-[92px] items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.055] p-3.5 backdrop-blur-sm">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 text-orange-200">
                  <Icon size={18} strokeWidth={2.2} />
                </span>
                <span className="min-w-0">
                  <strong className="block text-sm font-extrabold">{title}</strong>
                  <span className="mt-1 block text-[11px] leading-5 text-slate-300">{detail}</span>
                </span>
              </div>
            ))}
          </div>

          <div className="relative mt-7 flex items-center gap-2 text-xs text-slate-400">
            <ShieldCheck size={16} className="text-orange-300" />
            <span>مساحة عمل مخصصة لإدارة نشاطك التجاري</span>
          </div>
        </aside>

        <div className="flex min-w-0 flex-col justify-center px-5 py-7 sm:px-10 sm:py-10 lg:px-12 xl:px-16">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="grid size-11 place-items-center rounded-2xl bg-[#0f2a47] text-xl font-black text-orange-300">د</div>
            <div>
              <p className="text-sm font-black text-[#0f2a47]">دفتر المحل الذكي</p>
              <p className="mt-0.5 text-xs text-slate-500">إدارة محلك بوضوح وثقة</p>
            </div>
          </div>

          <div className="mx-auto w-full max-w-md">
            <div className="mb-7">
              <p className="text-sm font-bold text-[#e8590c]">{mode === 'signin' ? 'مرحباً بعودتك' : 'خطوة جديدة لتنظيم محلك'}</p>
              <h1 className="mt-2 text-[1.85rem] font-black tracking-tight text-[#0f2238] sm:text-3xl">
                {mode === 'signin' ? 'تسجيل الدخول' : 'إنشاء حساب المالك'}
              </h1>
              <p className="mt-3 text-sm leading-7 text-slate-500">
                {mode === 'signin'
                  ? 'أدخل بيانات حسابك للمتابعة إلى مساحة عمل محلك.'
                  : 'أنشئ حسابك وابدأ تجربة مجانية لمدة 30 يوماً تلقائياً، دون انتظار موافقة إدارية.'}
              </p>
            </div>

            {mode === 'signin' && (
              <section className="mb-5 rounded-2xl border border-orange-200 bg-gradient-to-l from-orange-50 to-white p-4 shadow-sm sm:p-5">
                <div className="flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e8590c] text-white">
                    <ShoppingCart size={19} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-black text-[#0f2a47]">أول مرة تستخدم دفتر المحل؟</h2>
                      <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-extrabold text-emerald-800">30 يوماً مجاناً</span>
                    </div>
                    <p className="mt-1 text-xs leading-6 text-slate-600">أنشئ حسابك وابدأ فوراً دون انتظار موافقة إدارية أو إدخال كود تفعيل. جرّب البيع والمخزون والديون والتقارير لمدة 30 يوماً.</p>
                    <button type="button" onClick={() => changeMode('signup')} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#e8590c] px-4 text-sm font-black text-white shadow-sm transition hover:bg-[#cf4e0b] focus-visible:outline focus-visible:outline-4 focus-visible:outline-orange-200 sm:w-auto">
                      ابدأ التجربة المجانية
                      <ArrowLeft size={17} />
                    </button>
                  </div>
                </div>
                <p className="mt-3 border-t border-orange-100 pt-2 text-[11px] leading-5 text-slate-500">التجربة تبدأ تلقائياً عند إنشاء الحساب، وترتبط بحسابك لا بجهازك. لا تحتاج موافقة الإدارة أو كود تفعيل للبدء.</p>
              </section>
            )}

            <div className="mb-6 grid grid-cols-2 rounded-2xl bg-slate-100 p-1.5" role="tablist" aria-label="نوع الحساب">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signin'}
                onClick={() => changeMode('signin')}
                className={`min-h-11 rounded-xl px-3 text-sm font-extrabold transition ${mode === 'signin' ? 'bg-white text-[#0f2a47] shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                تسجيل الدخول
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => changeMode('signup')}
                className={`min-h-11 rounded-xl px-3 text-sm font-extrabold transition ${mode === 'signup' ? 'bg-white text-[#0f2a47] shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                حساب جديد
              </button>
            </div>

            <form onSubmit={submit} className="space-y-5">
              <label className="block">
                <span className="mb-2.5 block text-sm font-bold text-slate-700">البريد الإلكتروني</span>
                <span className="relative block">
                  <Mail size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                    className="min-h-[54px] w-full rounded-2xl border border-slate-200 bg-slate-50/70 py-3 pl-4 pr-12 text-left text-[15px] text-slate-900 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-[#e8590c] focus:bg-white focus:ring-4 focus:ring-orange-500/10"
                    dir="ltr"
                  />
                </span>
              </label>

              <label className="block">
                <span className="mb-2.5 block text-sm font-bold text-slate-700">كلمة المرور</span>
                <span className="relative block">
                  <LockKeyhole size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="8 أحرف على الأقل"
                    className="min-h-[54px] w-full rounded-2xl border border-slate-200 bg-slate-50/70 py-3 pl-12 pr-12 text-[15px] text-slate-900 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-[#e8590c] focus:bg-white focus:ring-4 focus:ring-orange-500/10"
                    dir="ltr"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute left-3 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-[#0f2a47]"
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
                {mode === 'signup' && <span className="mt-2 block text-xs text-slate-400">استخدم 8 أحرف على الأقل.</span>}
              </label>

              {error && <p role="alert" className="rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-semibold leading-6 text-red-700">{error}</p>}
              {notice && <p role="status" className="rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-semibold leading-6 text-emerald-800">{notice}</p>}

              <button
                type="submit"
                disabled={busy}
                className="group flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl bg-[#e8590c] px-5 text-base font-black text-white shadow-[0_10px_24px_rgba(232,89,12,0.20)] transition hover:-translate-y-0.5 hover:bg-[#d34f0a] hover:shadow-[0_14px_28px_rgba(232,89,12,0.25)] focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-orange-200 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? 'جارٍ التنفيذ...' : mode === 'signin' ? 'دخول إلى حسابي' : 'إنشاء الحساب وبدء التجربة'}
                {!busy && <ArrowLeft size={19} className="transition group-hover:-translate-x-1" />}
              </button>
            </form>

            <div className="mt-7 border-t border-slate-100 pt-5 text-center">
              <p className="text-xs leading-6 text-slate-500">
                {mode === 'signin' ? 'ليس لديك حساب بعد؟' : 'لديك حساب بالفعل؟'}
                <button
                  type="button"
                  onClick={() => changeMode(mode === 'signin' ? 'signup' : 'signin')}
                  className="mr-2 font-extrabold text-[#0f2a47] underline decoration-[#e8590c]/50 decoration-2 underline-offset-4 hover:text-[#e8590c]"
                >
                  {mode === 'signin' ? 'ابدأ تجربتك المجانية' : 'سجّل الدخول'}
                </button>
              </p>
              <p className="mt-4 text-[11px] text-slate-400">دفتر المحل الذكي · إدارة يومية أسهل</p>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
