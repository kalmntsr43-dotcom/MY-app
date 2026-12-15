import './smartActivity.css'
import { useEffect, useRef, useState } from 'react'
import { Boxes, Pill, Check, ChefHat, House, Shirt, ShoppingBasket, Smartphone, Sparkles, Store as StoreIcon, Search, ArrowLeft, ArrowRight } from 'lucide-react'
import { completeFirstRun } from '../../domain/setup'
import { getSupabaseClient } from '../../supabaseClient'
import type { Store } from '../../domain/types'
import { clearFirstRunDraft, readFirstRunDraft, saveFirstRunDraft } from './onboardingDraft'
import { activityChoices, matchesActivity } from './activityChoices'

const activityIcons = { pharmacy: Pill, restaurant: ChefHat, grocery: ShoppingBasket, electronics: Smartphone, clothing: Shirt, perfume: Sparkles, household: House, wholesale: Boxes, mixed: StoreIcon }
const placeholders: Record<Store['activity'], string> = { pharmacy: 'اسم الصيدلية', grocery: 'مثال: أسواق النور', electronics: 'مثال: عالم الجوالات', clothing: 'مثال: أناقة', perfume: 'مثال: عبير للعطور', household: 'مثال: بيت الأدوات', wholesale: 'مثال: النور للجملة', mixed: 'مثال: متجر النور', restaurant: 'مثال: مطعم المذاق' }

interface Props {
  onComplete: (store: Store) => void
}

export function FirstRunWizard({ onComplete }: Props) {
  const [initialDraft] = useState(() => {
    try { return readFirstRunDraft(window.localStorage) } catch { return null }
  })
  const [identity] = useState(() => ({ storeId: initialDraft?.storeId ?? crypto.randomUUID(), idempotencyKey: initialDraft?.idempotencyKey ?? crypto.randomUUID() }))
  const [storeName, setStoreName] = useState(initialDraft?.storeName ?? '')
  const [activity, setActivity] = useState<Store['activity']>(initialDraft?.activity ?? 'grocery')
  const [activityChosen, setActivityChosen] = useState(initialDraft?.activityChosen ?? false)
  const [step, setStep] = useState<1 | 2 | 3>(initialDraft?.activityChosen ? 2 : 1)
  const [search, setSearch] = useState('')
  const [draftSaved, setDraftSaved] = useState(Boolean(initialDraft))
  const savingLock = useRef(false)
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const [openingCash, setOpeningCash] = useState(initialDraft?.openingCash ?? '0')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)

  function persistDraft(changes: Partial<{storeName: string; activity: Store['activity']; activityChosen: boolean; openingCash: string}> = {}): boolean {
    const draft = { ...identity, storeName, activity, activityChosen, openingCash, ...changes }
    // A partially typed invalid amount must never overwrite the last valid draft.
    if (!/^[0-9٠-٩۰-۹]+$/.test(draft.openingCash.trim())) {
      setDraftSaved(false)
      return false
    }
    try {
      saveFirstRunDraft(draft, window.localStorage)
      setDraftSaved(true)
      return true
    } catch {
      setDraftSaved(false)
      return false
    }
  }

  useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])


  function moveTo(next: 1 | 2 | 3) {
    if (savingLock.current) return
    setError('')
    setNotice('')
    setStep(next)
    requestAnimationFrame(() => stepHeading.current?.focus())
  }
  const validDetails = storeName.trim().length >= 2 && /^[0-9٠-٩۰-۹]+$/.test(openingCash.trim())
  const currentChoice = activityChoices.find(choice => choice.value === activity)!
  const filteredChoices = activityChoices.filter(choice => matchesActivity(choice, search))
  const nameLabel = activity === 'pharmacy' ? 'اسم الصيدلية' : activity === 'restaurant' ? 'اسم المطعم' : 'اسم المحل'

  async function save() {
    if (savingLock.current || !activityChosen || step !== 3) return
    setError('')
    setNotice('')
    const cleanName = storeName.trim()
    if (cleanName.length < 2) {
      setError('يرجى كتابة اسم المحل بشكل صحيح.')
      return
    }
    if (!/^[0-9٠-٩۰-۹]+$/.test(openingCash.trim())) {
      setError('رصيد الصندوق يجب أن يكون رقمًا صحيحًا موجبًا أو صفرًا.')
      return
    }

    savingLock.current = true
    setSaving(true)
    try {
      const { data: sessionResult, error: sessionError } = await getSupabaseClient().auth.getSession()
      if (sessionError) throw sessionError
      const ownerUserId = sessionResult.session?.user.id
      if (!ownerUserId) throw new Error('يلزم وجود جلسة دخول محفوظة لربط المحل بهذا الحساب لاحقاً.')
      persistDraft()
      const store = await completeFirstRun({
        storeId: identity.storeId,
        ownerUserId,
        storeName: cleanName,
        activity,
        openingCash: openingCash.trim(),
        inventory: [],
        customerDebts: [],
        supplierDebts: [],
        preventNegativeStock: true,
        idempotencyKey: identity.idempotencyKey,
      })
      try { clearFirstRunDraft(window.localStorage) } catch { /* The completed setup remains valid. */ }
      setNotice('حُفظ المحل على هذا الجهاز. حالته: بانتظار الربط السحابي عند توفر الاتصال.')
      onComplete(store)
    } catch (caught) {
      const draftSaved = persistDraft()
      if (draftSaved && !navigator.onLine) {
        setNotice('انقطع الاتصال أثناء الحفظ. احتفظنا ببيانات الإعداد على هذا الجهاز؛ أعد المحاولة عند عودة الإنترنت.')
      }
      const errorObject = caught && typeof caught === 'object'
        ? caught as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
        : null
      const message = caught instanceof Error
        ? caught.message
        : errorObject
          ? [errorObject.message, errorObject.details, errorObject.hint, errorObject.code]
              .filter((part): part is string => typeof part === 'string' && part.length > 0)
              .join(' — ')
          : typeof caught === 'string' ? caught : ''
      setError(message || 'تعذر حفظ بيانات المحل. تحقق من الاتصال ثم أعد المحاولة.')
    } finally {
      savingLock.current = false
      setSaving(false)
    }
  }

  return (
    <main dir="rtl" className="page-onboarding smart-activity">
      <div className="smart-shell">
        <header className="smart-brand">
          <img src="/connected-pulse.svg" alt="" width="52" height="52" />
          <div><p>دفتر المحل الذكي</p><span>تجهيز المحل · الخطوة {step} من 3</span></div>
          <img className="smart-shop-art" src="/market-at-dawn.svg" alt="" width="110" height="83" />
        </header>
        <div className="smart-content">
          <nav className="smart-progress" aria-label="مراحل تجهيز المحل">
            {(['النشاط','بيانات المحل','المراجعة'] as const).map((label, index) =>
              <span key={label} aria-current={step === index + 1 ? 'step' : undefined} data-complete={step >= index + 1}>{label}</span>
            )}
          </nav>
          <h1 className="sr-only">{activityChosen && activity === 'restaurant' ? 'لنجهّز مطعمك في خطوات بسيطة' : 'لنجهّز محلك في خطوات بسيطة'}</h1>
          <p className="smart-status" role="status"><span className={isOnline ? 'smart-online' : 'smart-offline'} />{isOnline ? 'سيُحفظ محلياً ثم ينتظر الربط' : 'غير متصل — الحفظ محلي فقط'}</p>
          <h2 tabIndex={-1} ref={stepHeading} className="smart-step-title">{step === 1 ? 'ما نوع نشاطك التجاري؟' : step === 2 ? 'بيانات محلك' : 'راجع معلوماتك قبل الحفظ'}</h2>
          {step === 1 && <>
            <p className="smart-muted">اختر النشاط الأقرب لمحلك. يمكنك بيع بضائع متنوعة في التجارة العامة.</p>
            <label className="smart-search"><Search size={19} aria-hidden="true" /><input type="search" aria-label="ابحث عن نشاط تجاري" placeholder="ابحث عن نشاط تجاري..." value={search} onChange={event=>setSearch(event.target.value)} /></label>
            <fieldset className="smart-activities">
              <legend className="sr-only">اختر نوع النشاط التجاري</legend>
              {(['التجارة العامة','أنشطة متخصصة','أنشطة متنوعة وأخرى'] as const).map(group=>{
                const options = filteredChoices.filter(choice=>choice.group===group)
                if (!options.length) return null
                return <div className="smart-group" key={group}>
                  <p className="smart-group-title">{group}</p>
                  {options.map(({value,label,hint})=>{
                    const Icon=activityIcons[value]
                    const selected=activityChosen && activity===value
                    return <button key={value} type="button" aria-pressed={selected} className="onboarding-activity" onClick={()=>{setActivity(value);setActivityChosen(true);persistDraft({activity:value,activityChosen:true})}}>
                      <span className="onboarding-activity-icon" aria-hidden="true"><Icon size={22} /></span>
                      <span className="smart-choice-copy"><span className="onboarding-activity-title">{label}</span><span className="onboarding-activity-hint">{hint}</span></span>
                      <span className="smart-selection" aria-hidden="true">{selected && <Check className="onboarding-activity-check" size={19} />}</span>
                    </button>
                  })}
                </div>
              })}
              {!filteredChoices.length && <p className="smart-empty">لم نجد نشاطاً مطابقاً. جرّب كلمة أخرى أو امسح البحث.</p>}
            </fieldset>
            <div className="smart-next" data-picked={activityChosen}>
            <p className="smart-muted" aria-live="polite">{activityChosen ? 'النشاط المختار: '+currentChoice.label : 'لم تختر النشاط بعد.'}</p>
            {activityChosen && <p className="smart-note">{currentChoice.detail}</p>}
            <button type="button" className="smart-primary" disabled={!activityChosen} onClick={()=>moveTo(2)}>متابعة إلى بيانات المحل <ArrowLeft size={18} /></button>
            </div>
          </>}
          {step === 2 && <>
            <div className="smart-picked"><strong>{currentChoice.label}</strong><button type="button" className="smart-link" onClick={()=>moveTo(1)}>تغيير النشاط</button></div>
            <label className="smart-field"><span>{nameLabel}</span><input placeholder={placeholders[activity]} value={storeName} maxLength={160} disabled={saving} onChange={event=>{setStoreName(event.target.value);persistDraft({storeName:event.target.value})}} /></label>
            <label className="smart-field"><span>رصيد الصندوق عند البداية (ر.ي)</span><input inputMode="numeric" placeholder="0" value={openingCash} disabled={saving} onChange={event=>{setOpeningCash(event.target.value);persistDraft({openingCash:event.target.value})}} aria-invalid={!/^[0-9٠-٩۰-۹]+$/.test(openingCash.trim())} /><small>إذا لم يكن لديك رصيد افتتاحي، اترك القيمة 0. هذا رصيد الصندوق وليس ربحاً. ويمكنك تعديل الرصيد لاحقاً من حسابات الصندوق.</small></label>
            <div className="smart-actions"><button type="button" className="smart-back" onClick={()=>moveTo(1)}><ArrowRight size={18}/> رجوع</button><button type="button" className="smart-primary" disabled={!validDetails || !activityChosen} onClick={()=>moveTo(3)}>مراجعة البيانات <ArrowLeft size={18}/></button></div>
          </>}
          {step === 3 && <>
            <dl className="smart-summary">
              <div><dt>النشاط التجاري</dt><dd>{currentChoice.label}</dd></div>
              <div><dt>{nameLabel}</dt><dd>{storeName.trim()}</dd></div>
              <div><dt>رصيد الصندوق الافتتاحي</dt><dd>{openingCash.trim()} ر.ي</dd></div>
            </dl>
            <p className="smart-note">{currentChoice.detail}</p>
            <p className="smart-muted">راجع الرصيد قبل الحفظ. سيُحفظ المحل على هذا الجهاز، ويظل الربط السحابي بانتظار الاتصال وفق النظام الحالي.</p>
            {notice && <p className="smart-note" role="status" aria-live="polite">{notice}</p>}
            {error && <p className="smart-error" role="alert">{error}</p>}
            <div className="smart-actions"><button type="button" className="smart-back" disabled={saving} onClick={()=>moveTo(2)}><ArrowRight size={18}/> رجوع</button><button type="button" disabled={saving || !validDetails || !activityChosen} className="smart-primary ui-button ui-button-primary" onClick={save}>{saving ? 'جارٍ حفظ المحل...' : 'حفظ المحل والدخول'}</button></div>
          </>}
          <p className="smart-draft" role="status">{draftSaved ? 'تم حفظ مسودة الإعداد على هذا الجهاز' : 'المسودة الحالية غير محفوظة — تحقق من البيانات أو التخزين المحلي'}</p>
        </div>
      </div>
    </main>
  )
}
