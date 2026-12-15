import './auth.css'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CalendarCheck, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react'
import { getSupabaseClient, startGoogleSignIn } from '../../supabaseClient'
import { oauthCallbackFailed } from './googleAuth'

type Mode = 'signin' | 'signup' | 'reset'

function friendlyAuthError(message: string): string {
  const value = message.toLowerCase()
  if (value.includes('invalid login credentials')) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
  if (value.includes('email not confirmed')) return 'أكد بريدك الإلكتروني أولاً ثم سجّل الدخول.'
  if (value.includes('user already registered')) return 'هذا البريد مسجل مسبقاً. اختر تسجيل الدخول.'
  if (value.includes('password should be at least')) return 'كلمة المرور قصيرة؛ استخدم 8 أحرف على الأقل.'
  if (value.includes('anonymous') && (value.includes('disabled') || value.includes('not enabled'))) return 'الدخول المجاني المباشر غير مفعّل في إعدادات النظام بعد. اختر إنشاء حساب بالبريد لبدء التجربة.'
  if (value.includes('rate limit')) return 'محاولات كثيرة خلال وقت قصير. انتظر قليلاً ثم حاول.'
  if (value.includes('network') || value.includes('fetch')) return 'تعذر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.'
  return 'تعذر إكمال العملية. تحقق من البيانات وحاول مرة أخرى.'
}

function MarketArt() {
  return <img className="auth-brand-art" src="/market-at-dawn.svg" width="560" height="424" fetchPriority="high" alt="" />
}

function BalancedBrandMark() {
  return <img src="/connected-pulse.svg" className="auth-pulse-mark" width="92" height="92" alt="" aria-hidden="true" />
}

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [guestBusy, setGuestBusy] = useState(false)
  const [googleBusy,setGoogleBusy]=useState(false)
  const googleLock=useRef(false)
  const [callbackFailed] = useState(() => oauthCallbackFailed(window.location.search, window.location.hash))
  const [error, setError] = useState(() => callbackFailed ? 'لم يكتمل تسجيل الدخول. جرّب مجددًا أو تابع بالبريد الإلكتروني.' : '')
  const [notice, setNotice] = useState('')

  useEffect(()=>{
    if(callbackFailed){
      // Do not display raw callback errors or retain callback credentials in the URL.
      window.history.replaceState(null,'',window.location.pathname)
    }
  },[callbackFailed])

  async function continueWithGoogle(){
    if(busy||guestBusy||googleLock.current)return
    googleLock.current=true;setGoogleBusy(true);setError('');setNotice('')
    try{await startGoogleSignIn()}
    catch(caught){setError(caught instanceof Error?caught.message:'تعذر بدء الدخول عبر Google.');googleLock.current=false;setGoogleBusy(false)}
  }

  async function startFreeTrial() {
    if (busy || guestBusy || googleLock.current) return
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || guestBusy || googleLock.current) return
    setError('')
    setNotice('')

    const normalizedEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('أدخل بريدًا إلكترونيًا صحيحًا.')
      return
    }
    if (mode === 'signup' && password.length < 8) {
      setError('كلمة المرور يجب ألا تقل عن 8 أحرف.')
      return
    }

    setBusy(true)
    try {
      const auth = getSupabaseClient().auth
      if (mode === 'reset') {
        const { error: authError } = await auth.resetPasswordForEmail(normalizedEmail, { redirectTo: window.location.origin })
        if (authError) throw authError
        setNotice('إذا كان البريد مرتبطاً بحساب، فستصلك رسالة لإعادة تعيين كلمة المرور.')
      } else if (mode === 'signup') {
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
    if (busy || guestBusy || googleLock.current) return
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
            <header className="auth-heading">
              <h1 className="auth-title">{mode === 'reset' ? 'استعادة كلمة المرور' : mode === 'signin' ? 'تسجيل الدخول' : 'إنشاء حساب المالك'}</h1>
              <button type="button" disabled={busy || guestBusy || googleBusy}
                onClick={() => changeMode(mode === 'signin' ? 'signup' : 'signin')}
                className="auth-text-link auth-switch">
                {mode === 'signin' ? 'إنشاء حساب' : <><ArrowRight size={16} aria-hidden="true" /> سجّل الدخول</>}
              </button>
              {mode !== 'signin' && <p className="auth-description">
                {mode === 'reset' ? 'أدخل بريدك المسجّل لنرسل إليك رابط تغيير كلمة المرور.' : 'ابدأ تجربتك المجانية لمدة 30 يوماً فور إنشاء الحساب.'}
              </p>}
            </header>

            <form onSubmit={submit}>
              <label className="auth-field">
                <span className="auth-field-label">البريد الإلكتروني</span>
                <span className="auth-input-wrap">
                  <Mail size={18} aria-hidden="true" className="auth-input-icon" />
                  <input
                    type="email"
                    aria-invalid={error === 'أدخل بريدًا إلكترونيًا صحيحًا.'}
                    aria-describedby={error === 'أدخل بريدًا إلكترونيًا صحيحًا.' ? 'auth-form-error' : undefined}
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => { setEmail(event.target.value); if (error === 'أدخل بريدًا إلكترونيًا صحيحًا.') setError('') }}
                    placeholder="name@example.com"
                    className="auth-input"
                    dir="ltr"
                  />
                </span>
              </label>

              {mode !== 'reset' && <label className="auth-field">
                <span className="auth-field-label">كلمة المرور</span>
                <span className="auth-input-wrap">
                  <LockKeyhole size={18} aria-hidden="true" className="auth-input-icon" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    aria-invalid={error === 'كلمة المرور يجب ألا تقل عن 8 أحرف.'}
                    aria-describedby={error === 'كلمة المرور يجب ألا تقل عن 8 أحرف.' ? 'auth-form-error' : undefined}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                    minLength={mode === 'signup' ? 8 : undefined}
                    value={password}
                    onChange={(event) => { setPassword(event.target.value); if (error === 'كلمة المرور يجب ألا تقل عن 8 أحرف.') setError('') }}
                    placeholder={mode === 'signup' ? '8 أحرف على الأقل' : 'كلمة المرور'}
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
                {mode === 'signup' && <span className="auth-password-hint">استخدم 8 أحرف على الأقل.</span>}
              </label>}
              {mode === 'signin' && <button type="button" disabled={busy || guestBusy || googleBusy} onClick={() => changeMode('reset')} className="auth-text-link auth-forgot">نسيت كلمة المرور؟</button>}

              {error && <p id="auth-form-error" role="alert" className="auth-message auth-message-error">{error}</p>}
              {notice && <p role="status" className="auth-message auth-message-success">{notice}</p>}

              <button type="submit" disabled={busy || guestBusy || googleBusy} aria-busy={busy} className="auth-primary-button">
                {busy ? 'جارٍ التنفيذ...' : mode === 'reset' ? 'إرسال رابط الاستعادة' : mode === 'signin' ? 'دخول إلى حسابي' : 'إنشاء الحساب وبدء التجربة'}
                {!busy && <ArrowLeft size={18} />}
              </button>
            </form>

            {mode !== 'reset' && <div className="auth-alternate-methods">
              <div className="auth-divider flex items-center gap-3 text-xs"><span className="h-px flex-1"/><span>أو</span><span className="h-px flex-1"/></div>
              <button type="button" disabled={busy||guestBusy||googleBusy} onClick={()=>void continueWithGoogle()} aria-busy={googleBusy} className="auth-google-button">
                <svg viewBox="0 0 48 48" width="21" height="21" aria-hidden="true"><path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.2h6.7c3.9-3.6 6-8.9 6-15.1Z"/><path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.7-5.2a12.2 12.2 0 0 1-18.2-6.4H5.7v5.4A20.1 20.1 0 0 0 24 44Z"/><path fill="#FBBC05" d="M12.6 27.5a12 12 0 0 1 0-7V15H5.7a20 20 0 0 0 0 18l6.9-5.5Z"/><path fill="#EA4335" d="M24 12c3 0 5.7 1 7.8 3l5.9-5.8A20 20 0 0 0 5.7 15l6.9 5.5A12 12 0 0 1 24 12Z"/></svg>
                {googleBusy?'جارٍ فتح Google...':mode==='signup'?'إنشاء حساب عبر Google':'تسجيل الدخول عبر Google'}
              </button>
              <p className="auth-google-hint">لديك تجربة حالية؟ ثبّت حسابها من داخل المحل قبل استخدام Google.</p>

            </div>}


            {mode === 'signin' && (
              <section className="auth-trial-card">
                <div className="auth-trial-head">
                  <CalendarCheck size={19} aria-hidden="true" />
                  <h2 className="auth-trial-title">تجربة مجانية لمدة 30 يوماً</h2>
                </div>
                <p className="auth-trial-copy">ابدأ دون بريد أو كلمة مرور. ثبّت حسابك بالبريد المؤكد قبل تسجيل الخروج لتتمكّن من العودة.</p>
                <button type="button" onClick={() => void startFreeTrial()} disabled={guestBusy || busy || googleBusy} aria-busy={guestBusy} className="auth-trial-button">
                  {guestBusy ? 'جارٍ فتح التجربة...' : 'دخول مجاني مباشر'} {!guestBusy && <ArrowLeft size={15} />}
                </button>
              </section>
            )}

            <p className="auth-recovery"><a className="auth-text-link" href="/recover-device">لدي نسخة استعادة للجهاز نفسه</a></p>
          </div>
        </div>

        <aside className="auth-story-panel">
          <div className="auth-brand">
            <BalancedBrandMark />
            <div>
              <strong>دفتر المحل الذكي</strong>
              <span>نبض تجارتك، كل يوم</span>
            </div>
          </div>
          <MarketArt />
          <div className="auth-story-content">
            <h2>من أوّل بيعة<br />إلى إقفال اليوم.</h2>
            <p>مبيعاتك ومخزونك وحساباتك في دفتر واحد.</p>
          </div>
        </aside>
      </section>
    </main>
  )
}
