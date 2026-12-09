import { useEffect, useState, type FormEvent } from 'react'
import {
  ArrowLeft, BarChart3, Eye, EyeOff, LockKeyhole, Phone,
  Package, ShieldCheck, ShoppingCart, Wallet,
} from 'lucide-react'
import { getSupabaseClient } from '../../supabaseClient'

type Mode = 'signin' | 'signup'
type Step = 'credentials' | 'verify'

function friendlyAuthError(message: string): string {
  const value = message.toLowerCase()
  if (value.includes('invalid login credentials')) return 'رقم الهاتف أو كلمة المرور غير صحيحة.'
  if (value.includes('phone') && (value.includes('disabled') || value.includes('not enabled'))) return 'تسجيل الدخول برقم الهاتف غير مفعّل في إعدادات Supabase بعد.'
  if (value.includes('sms') || value.includes('provider')) return 'تعذر إرسال الرسالة النصية. تحقق من إعداد مزود الرسائل في النظام.'
  if (value.includes('otp') || value.includes('token')) return 'رمز التأكيد غير صحيح أو انتهت صلاحيته. اطلب رمزاً جديداً.'
  if (value.includes('rate limit')) return 'طلبات كثيرة خلال وقت قصير. انتظر قليلاً ثم حاول.'
  if (value.includes('network') || value.includes('fetch')) return 'تعذر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.'
  return 'تعذر إكمال العملية. تحقق من رقم الهاتف وحاول مرة أخرى.'
}

function normalizePhone(value: string): string {
  return value.replace(/[\s()-]/g, '')
}

const benefits = [
  { icon: ShoppingCart, title: 'بيع أسرع', detail: 'عمليات يومية مباشرة' },
  { icon: Package, title: 'مخزون أوضح', detail: 'الأصناف والكميات والنواقص' },
  { icon: Wallet, title: 'حسابات مرتبة', detail: 'الديون والصندوق والمصروفات' },
  { icon: BarChart3, title: 'تقارير مفهومة', detail: 'صورة أوضح عن أداء المحل' },
]

export function AuthScreen() {
  useEffect(() => { sessionStorage.removeItem('phone-password-recovery') }, [])
  const [mode, setMode] = useState<Mode>('signin')
  const [step, setStep] = useState<Step>('credentials')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [recoveryFlow, setRecoveryFlow] = useState(false)
  const [legacyEmailMode, setLegacyEmailMode] = useState(false)
  const [legacyEmail, setLegacyEmail] = useState('')

  async function sendVerificationCode() {
    setError('')
    setNotice('')
    const normalizedPhone = normalizePhone(phone)
    if (!/^\+[1-9]\d{7,14}$/.test(normalizedPhone)) {
      setError('أدخل رقم الهاتف بالصيغة الدولية، مثال: +9677XXXXXXXX.')
      return
    }
    setBusy(true)
    try {
      const { error: otpError } = await getSupabaseClient().auth.signInWithOtp({
        phone: normalizedPhone,
        options: { shouldCreateUser: true },
      })
      if (otpError) throw otpError
      setPhone(normalizedPhone)
      setStep('verify')
      setNotice('أرسلنا رمز التأكيد برسالة نصية إلى رقمك. أدخل الرمز للمتابعة.')
    } catch (caught) {
      setError(friendlyAuthError(caught instanceof Error ? caught.message : 'sms send failed'))
    } finally {
      setBusy(false)
    }
  }

  async function sendPasswordRecoveryCode() {
    setError('')
    setNotice('')
    const normalizedPhone = normalizePhone(phone)
    if (!/^\+[1-9]\d{7,14}$/.test(normalizedPhone)) {
      setError('أدخل رقم الهاتف بالصيغة الدولية أولاً، مثال: +9677XXXXXXXX.')
      return
    }
    setBusy(true)
    try {
      const { error: otpError } = await getSupabaseClient().auth.signInWithOtp({
        phone: normalizedPhone,
        options: { shouldCreateUser: false },
      })
      if (otpError) throw otpError
      sessionStorage.setItem('phone-password-recovery', '1')
      setPhone(normalizedPhone)
      setRecoveryFlow(true)
      setStep('verify')
      setNotice('أرسلنا رمز استعادة كلمة المرور إلى هاتفك. أدخل الرمز للمتابعة.')
    } catch (caught) {
      setError(friendlyAuthError(caught instanceof Error ? caught.message : 'sms recovery failed'))
    } finally {
      setBusy(false)
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (!/^\d{4,8}$/.test(code.trim())) {
      setError('أدخل رمز التأكيد الذي وصلك برسالة نصية.')
      return
    }
    setBusy(true)
    try {
      const { error: verifyError } = await getSupabaseClient().auth.verifyOtp({
        phone: normalizePhone(phone),
        token: code.trim(),
        type: 'sms',
      })
      if (verifyError) throw verifyError
      // App detects the newly verified phone account and asks the user to create its password.
    } catch (caught) {
      setError(friendlyAuthError(caught instanceof Error ? caught.message : 'otp verification failed'))
      setBusy(false)
    }
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    const normalizedPhone = normalizePhone(phone)
    if (legacyEmailMode) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(legacyEmail.trim())) {
        setError('أدخل البريد الإلكتروني الذي كنت تستخدمه في حسابك السابق.')
        return
      }
    } else if (!/^\+[1-9]\d{7,14}$/.test(normalizedPhone)) {
      setError('أدخل رقم الهاتف بالصيغة الدولية، مثال: +9677XXXXXXXX.')
      return
    }
    if (password.length < 8) {
      setError('كلمة المرور يجب ألا تقل عن 8 أحرف.')
      return
    }
    setBusy(true)
    try {
      const credentials = legacyEmailMode
        ? { email: legacyEmail.trim().toLowerCase(), password }
        : { phone: normalizedPhone, password }
      const { data, error: authError } = await getSupabaseClient().auth.signInWithPassword(credentials)
      if (authError) throw authError
      if (data.user && data.user.user_metadata?.phone_password_ready !== true) {
        const { error: metadataError } = await getSupabaseClient().auth.updateUser({
          data: { phone_password_ready: true },
        })
        if (metadataError) throw metadataError
      }
    } catch (caught) {
      setError(friendlyAuthError(caught instanceof Error ? caught.message : 'phone sign in failed'))
      setBusy(false)
    }
  }

  function changeMode(nextMode: Mode) {
    sessionStorage.removeItem('phone-password-recovery')
    setRecoveryFlow(false)
    setMode(nextMode)
    setStep('credentials')
    setCode('')
    setPassword('')
    setError('')
    setNotice('')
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
              <p className="auth-kicker">{step === 'verify' ? 'تأكيد رقم الهاتف' : mode === 'signin' ? 'مرحباً بعودتك' : 'بداية أكثر تنظيماً لمتجرك'}</p>
              <h1 className="auth-title">{step === 'verify' ? 'أدخل رمز التأكيد' : mode === 'signin' ? 'تسجيل الدخول' : 'إنشاء حساب جديد'}</h1>
              <p className="auth-description">
                {step === 'verify'
                  ? `أدخل الرمز الذي أرسلناه برسالة نصية إلى ${phone}.`
                  : mode === 'signin'
                    ? legacyEmailMode ? 'أدخل البريد الإلكتروني وكلمة المرور لحسابك السابق.' : 'اكتب رقم هاتفك وكلمة المرور للدخول إلى محلك.'
                    : 'اكتب رقم هاتفك. سنرسل لك رمز تأكيد برسالة نصية، وبعد تأكيده تنشئ كلمة المرور.'}
              </p>
            </div>

            {step === 'verify' ? (
              <form onSubmit={verifyCode} className="space-y-4">
                <label className="auth-field">
                  <span className="auth-field-label">رمز التأكيد المرسل إلى هاتفك</span>
                  <input inputMode="numeric" autoComplete="one-time-code" dir="ltr" required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="أدخل الرمز" className="auth-input text-center text-xl tracking-[0.35em]" />
                </label>
                {error && <p role="alert" className="auth-message auth-message-error">{error}</p>}
                {notice && <p role="status" className="auth-message auth-message-success">{notice}</p>}
                <button type="submit" disabled={busy || code.trim().length < 4} className="auth-primary-button">
                  {busy ? 'جارٍ التحقق...' : 'تأكيد الرمز والمتابعة'} {!busy && <ArrowLeft size={18} />}
                </button>
                <button type="button" disabled={busy} onClick={() => { sessionStorage.removeItem('phone-password-recovery'); setRecoveryFlow(false); setStep('credentials'); setCode(''); setError(''); setNotice(''); }} className="auth-text-link">تغيير رقم الهاتف</button>
                <button type="button" disabled={busy} onClick={() => void (recoveryFlow ? sendPasswordRecoveryCode() : sendVerificationCode())} className="auth-text-link mr-4">إعادة إرسال الرمز</button>
              </form>
            ) : (
              <form onSubmit={mode === 'signup' ? (event) => { event.preventDefault(); void sendVerificationCode() } : signIn}>
                {mode === 'signin' && legacyEmailMode ? (
                  <label className="auth-field">
                    <span className="auth-field-label">البريد الإلكتروني للحساب السابق</span>
                    <input type="email" inputMode="email" autoComplete="username" required value={legacyEmail} onChange={(event) => setLegacyEmail(event.target.value)} placeholder="name@example.com" className="auth-input" dir="ltr" />
                  </label>
                ) :                 <label className="auth-field">
                  <span className="auth-field-label">رقم الهاتف</span>
                  <span className="auth-input-wrap">
                    <Phone size={18} className="auth-input-icon" />
                    <input type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+9677XXXXXXXX" className="auth-input" dir="ltr" />
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">اكتب الرقم بالصيغة الدولية مع مفتاح الدولة.</span>
                </label>
                )}

                {mode === 'signin' && (
                  <label className="auth-field">
                    <span className="auth-field-label">كلمة المرور</span>
                    <span className="auth-input-wrap">
                      <LockKeyhole size={18} className="auth-input-icon" />
                      <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" required minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="كلمة المرور" className="auth-input" dir="ltr" />
                      <button type="button" onClick={() => setShowPassword((value) => !value)} className="auth-password-toggle" aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </span>
                  </label>
                )}

                {error && <p role="alert" className="auth-message auth-message-error">{error}</p>}
                {notice && <p role="status" className="auth-message auth-message-success">{notice}</p>}

                <button type="submit" disabled={busy} className="auth-primary-button">
                  {busy ? (mode === 'signup' ? 'جارٍ إرسال رمز التأكيد...' : 'جارٍ تسجيل الدخول...') : mode === 'signin' ? 'دخول إلى حسابي' : 'إرسال رمز التأكيد إلى هاتفي'}
                  {!busy && <ArrowLeft size={18} />}
                </button>
                {mode === 'signin' && !legacyEmailMode && (
                  <button type="button" disabled={busy} onClick={() => void sendPasswordRecoveryCode()} className="auth-text-link mt-3 w-full text-center">
                    نسيت كلمة المرور؟ استعدها برمز SMS
                  </button>
                )}
                {mode === 'signin' && (
                  <button type="button" disabled={busy} onClick={() => { setLegacyEmailMode((value) => !value); setError(''); setNotice(''); }} className="auth-text-link mt-2 w-full text-center">
                    {legacyEmailMode ? 'العودة للدخول برقم الهاتف' : 'لدي حساب سابق بالبريد الإلكتروني'}
                  </button>
                )}
              </form>
            )}

            <div className="auth-form-footer">
              {mode === 'signup' ? (
                <p>لديك حساب بالفعل؟<button type="button" onClick={() => changeMode('signin')} className="auth-text-link mr-2">سجّل الدخول</button></p>
              ) : legacyEmailMode ? (
                <p>هذا الخيار مخصص للحسابات القديمة المسجلة بالبريد فقط.</p>
              ) : (
                <p>ليس لديك حساب؟<button type="button" onClick={() => changeMode('signup')} className="auth-text-link mr-2">أنشئ حساباً برقم الهاتف</button></p>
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
            <p className="auth-story-copy">سجّل مبيعاتك، تابع مخزونك، راجع الديون والمصروفات، واعرف وضع محلك دون تعقيد أو دفاتر متفرقة.</p>
            <div className="auth-preview" aria-label="عرض توضيحي لأقسام التطبيق">
              <div className="auth-preview-head"><span>مساحة عمل المحل</span><span className="auth-preview-dots"><i /><i /><i /></span></div>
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
          <div className="auth-story-foot"><ShieldCheck size={15} /><span>تأكيد برقم الهاتف وحساب محمي بكلمة مرور</span></div>
        </aside>
      </section>
    </main>
  )
}
