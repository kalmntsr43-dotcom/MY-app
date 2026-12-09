import { useState, type FormEvent } from 'react'
import {
  ArrowLeft, BarChart3, Eye, EyeOff, LockKeyhole, Mail,
  Package, ShieldCheck, ShoppingCart, Wallet,
} from 'lucide-react'
import { getSupabaseClient } from '../../supabaseClient'

type Mode = 'signin' | 'signup'

function friendlyAuthError(message: string): string {
  const value = message.toLowerCase()
  if (value.includes('invalid login credentials')) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
  if (value.includes('email not confirmed')) return 'أكد بريدك الإلكتروني أولاً ثم سجّل الدخول.'
  if (value.includes('user already registered')) return 'هذا البريد مسجل مسبقاً. اختر تسجيل الدخول.'
  if (value.includes('password should be at least')) return 'كلمة المرور قصيرة؛ استخدم 8 أحرف على الأقل.'
  if (value.includes('anonymous') && (value.includes('disabled') || value.includes('not enabled'))) return 'الدخول المجاني المباشر غير مفعّل في إعدادات النظام بعد. فعّل تسجيل الدخول المجهول في Supabase ثم أعد المحاولة.'
  if (value.includes('rate limit')) return 'محاولات كثيرة خلال وقت قصير. انتظر قليلاً ثم حاول.'
  if (value.includes('network') || value.includes('fetch')) return 'تعذر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.'
  return 'تعذر إكمال العملية. تحقق من البيانات وحاول مرة أخرى.'
}

const benefits = [
  { icon: ShoppingCart, title: 'بيع أسرع', detail: 'عمليات يومية مباشرة' },
  { icon: Package, title: 'مخزون أوضح', detail: 'الأصناف والكميات والنواقص' },
  { icon: Wallet, title: 'حسابات مرتبة', detail: 'الديون والصندوق والمصروفات' },
  { icon: BarChart3, title: 'تقارير مفهومة', detail: 'صورة أوضح عن أداء المحل' },
]

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [guestBusy, setGuestBusy] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function startFreeTrial() {
    setError('')
    setNotice('')
    setGuestBusy(true)
    try {
      const { error: authError } = await getSupabaseClient().auth.signInAnonymously()
      if (authError) throw authError
    } catch (caught) {
      setError(friendlyAuthError(caught instanceof Error ? caught.message : 'anonymous sign-in failed'))
    } finally {
      setGuestBusy(false)
    }
  }

  async function sendPasswordReset() {
    setError('')
    setNotice('')
    const normalizedEmail = email.trim().toLowerCase()
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(normalizedEmail)) {
      setError('أدخل بريدك الإلكتروني الصحيح أولاً لإرسال رابط استعادة كلمة المرور.')
      return
    }
    setResetBusy(true)
    try {
      const { error: resetError } = await getSupabaseClient().auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: window.location.origin,
      })
      if (resetError) throw resetError
      setNotice('إذا كان البريد مسجلاً، فسيصلك رابط استعادة كلمة المرور. افتح الرابط من نفس الجهاز لإكمال العملية.')
    } catch (caught) {
      setError(friendlyAuthError(caught instanceof Error ? caught.message : 'password reset failed'))
    } finally {
      setResetBusy(false)
    }
  }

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
    <main dir="rtl" className="auth-page">
      <section className="auth-layout">
        <div className="auth-form-panel">
          <div className="auth-form-card">
            <div className="auth-mobile-brand">
              <span className="auth-brand-mark">د</span>
              <span>
                <span className="auth-brand-title block">دفتر المحل الذكي</span>
                <span className="auth-brand-subtitle block">إدارة محلك بوضوح وثقة</span>
              </span>
            </div>

            <div>
              <p className="auth-kicker">{mode === 'signin' ? 'مرحباً بعودتك' : 'بداية أكثر تنظيماً لمتجرك'}</p>
              <h1 className="auth-title">{mode === 'signin' ? 'تسجيل الدخول' : 'إنشاء حساب المالك'}</h1>
              <p className="auth-description">
                {mode === 'signin'
                  ? 'أدخل بيانات حسابك للمتابعة إلى مساحة عمل محلك.'
                  : 'أنشئ حسابك وابدأ تجربة مجانية لمدة 30 يوماً تلقائياً، دون انتظار موافقة إدارية.'}
              </p>
            </div>

            {mode === 'signin' && (
              <section className="auth-trial-card">
                <div>
                  <p className="auth-trial-title">جرّب التطبيق مجاناً الآن</p>
                  <p className="auth-trial-copy">دخول مباشر دون بريد إلكتروني أو كلمة مرور أو تأكيد حساب. التجربة مجانية لمدة 30 يوماً.</p>
                </div>
                <button type="button" onClick={() => void startFreeTrial()} disabled={guestBusy} className="auth-trial-button">
                  {guestBusy ? 'جارٍ فتح التجربة...' : 'دخول مجاني مباشر'} {!guestBusy && <ArrowLeft size={15} />}
                </button>
              </section>
            )}

            <form onSubmit={submit}>
              <label className="auth-field">
                <span className="auth-field-label">البريد الإلكتروني</span>
                <span className="auth-input-wrap">
                  <Mail size={18} className="auth-input-icon" />
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                    className="auth-input"
                    dir="ltr"
                  />
                </span>
              </label>

              <label className="auth-field">
                <span className="auth-field-label">كلمة المرور</span>
                <span className="auth-input-wrap">
                  <LockKeyhole size={18} className="auth-input-icon" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="8 أحرف على الأقل"
                    className="auth-input"
                    dir="ltr"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="auth-password-toggle"
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
                {mode === 'signup' && <span className="mt-2 block text-xs text-slate-500">استخدم 8 أحرف على الأقل.</span>}
                {mode === 'signin' && (
                  <button type="button" onClick={() => void sendPasswordReset()} disabled={resetBusy} className="mt-2 text-sm font-bold text-[#0f2a47] underline underline-offset-4 disabled:opacity-50">
                    {resetBusy ? 'جارٍ إرسال رابط الاستعادة...' : 'نسيت كلمة المرور؟ أرسل رابط الاستعادة'}
                  </button>
                )}
              </label>

              {error && <p role="alert" className="auth-message auth-message-error">{error}</p>}
              {notice && <p role="status" className="auth-message auth-message-success">{notice}</p>}

              <button type="submit" disabled={busy} className="auth-primary-button">
                {busy ? 'جارٍ التنفيذ...' : mode === 'signin' ? 'دخول إلى حسابي' : 'إنشاء الحساب وبدء التجربة'}
                {!busy && <ArrowLeft size={18} />}
              </button>
            </form>

            <div className="auth-form-footer">
              {mode === 'signup' ? (
                <p>
                  لديك حساب بالفعل؟
                  <button type="button" onClick={() => changeMode('signin')} className="auth-text-link mr-2">سجّل الدخول</button>
                </p>
              ) : (
                <p>دفتر المحل الذكي · إدارة يومية أسهل</p>
              )}
            </div>
          </div>
        </div>

        <aside className="auth-story-panel">
          <div className="auth-brand">
            <span className="auth-brand-mark">د</span>
            <span>
              <span className="auth-brand-title block">دفتر المحل الذكي</span>
              <span className="auth-brand-subtitle block">إدارة محلك بوضوح وثقة</span>
            </span>
          </div>

          <div className="auth-story-content">
            <p className="auth-eyebrow">إدارة يومية أبسط لصاحب المحل</p>
            <h2 className="auth-story-title">كل تفاصيل محلك،<span>في صورة واحدة.</span></h2>
            <p className="auth-story-copy">
              سجّل مبيعاتك، تابع مخزونك، راجع الديون والمصروفات، واعرف وضع محلك دون تعقيد أو دفاتر متفرقة.
            </p>

            <div className="auth-preview" aria-label="عرض توضيحي لأقسام التطبيق">
              <div className="auth-preview-head">
                <span>مساحة عمل المحل</span>
                <span className="auth-preview-dots"><i /><i /><i /></span>
              </div>
              <div className="auth-preview-grid">
                {benefits.slice(0, 2).map(({ icon: Icon, title, detail }) => (
                  <div className="auth-preview-tile" key={title}>
                    <span className="auth-preview-icon"><Icon size={17} /></span>
                    <span><span className="auth-preview-label block">{title}</span><span className="auth-preview-hint block">{detail}</span></span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="auth-story-foot">
            <ShieldCheck size={15} />
            <span>تجربة منظمة وواضحة لإدارة نشاطك التجاري</span>
          </div>
        </aside>
      </section>
    </main>
  )
}
