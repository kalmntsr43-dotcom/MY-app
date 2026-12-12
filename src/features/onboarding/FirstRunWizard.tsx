import { useEffect, useState } from 'react'
import { Boxes, ChefHat, House, Shirt, ShoppingBasket, Smartphone, Sparkles, Store as StoreIcon } from 'lucide-react'
import { completeFirstRun } from '../../domain/setup'
import { getSupabaseClient } from '../../supabaseClient'
import type { Store } from '../../domain/types'
import { clearFirstRunDraft, readFirstRunDraft, saveFirstRunDraft } from './onboardingDraft'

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
  const [openingCash, setOpeningCash] = useState(initialDraft?.openingCash ?? '0')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)

  function persistDraft(): boolean {
    try {
      saveFirstRunDraft({ ...identity, storeName, activity, openingCash }, window.localStorage)
      return true
    } catch {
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

  useEffect(() => {
    try {
      saveFirstRunDraft({ ...identity, storeName, activity, openingCash }, window.localStorage)
    } catch {
      // The setup remains usable online even if this browser blocks local storage.
    }
  }, [storeName, activity, openingCash])

  async function save() {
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
      setSaving(false)
    }
  }

  return (
    <main dir="rtl" className="page-onboarding relative min-h-screen overflow-hidden bg-[#f3f6f9] px-4 py-8 sm:py-12">
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-orange-100/70 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-24 size-80 rounded-full bg-slate-200/70 blur-3xl" />
      <div className="relative mx-auto max-w-xl">
        <header className="mb-6 text-center">
          <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-[#0f2a47] text-2xl font-black text-orange-300 shadow-lg shadow-slate-900/10">د</div>
          <p className="text-sm font-bold text-[#e8590c]">دفتر المحل الذكي</p>
          <h1 className="mt-2 text-[1.7rem] font-black tracking-tight text-[#0f2a47] sm:text-3xl">{activity === 'restaurant' ? 'لنجهّز مطعمك في خطوات بسيطة' : 'لنجهّز محلك في خطوات بسيطة'}</h1>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-slate-600">{activity === 'restaurant' ? 'اختر نشاط المطعم، ثم جهّز قائمة الطعام والطلبات بعد الدخول.' : 'أدخل المعلومات الأساسية الآن، ويمكنك إكمال بقية تفاصيل المحل لاحقاً.'}</p>
          <div className="mx-auto mt-4 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600">
            <span className={`size-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            إعداد المحل · {isOnline ? 'سيُحفظ محلياً ثم ينتظر الربط' : 'غير متصل — الحفظ محلي فقط'}
          </div>
        </header>

        <section className="space-y-5 rounded-[24px] border border-slate-200/90 bg-white p-4 shadow-[0_14px_42px_rgba(15,42,71,0.07)] sm:p-6 md:p-7">
          <label className="block">
            <span className="mb-2 block text-sm font-bold text-[#0f2238]">{activity === 'restaurant' ? 'اسم المطعم' : 'اسم المحل'}</span>
            <input
              autoFocus
              className="min-h-[52px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 text-sm outline-none transition hover:border-slate-300 focus:border-[#e8590c] focus:bg-white focus:ring-4 focus:ring-orange-500/10"
              placeholder={({ grocery: 'مثال: أسواق النور', electronics: 'مثال: عالم الجوالات', clothing: 'مثال: أناقة', perfume: 'مثال: عبير للعطور', household: 'مثال: بيت الأدوات', wholesale: 'مثال: النور للجملة', mixed: 'مثال: متجر النور', restaurant: 'مثال: مطعم المذاق' } satisfies Record<Store['activity'], string>)[activity]}
              value={storeName}
              maxLength={160}
              onChange={(event) => setStoreName(event.target.value)}
            />
          </label>

          <fieldset className="min-w-0">
            <legend className="mb-2 block text-sm font-bold text-[#0f2238]">اختر نوع النشاط التجاري</legend>
            <p className="mb-3 text-xs leading-6 text-slate-500">{activity === 'restaurant' ? 'سيظهر لك قسم المطعم والطلبات وقائمة الطعام بدلاً من إظهاره للأنشطة الأخرى.' : 'اختر النشاط الأقرب لمحلك. جميع الأنشطة غير المطاعم تحصل على نفس الميزات، ويمكنك بيع أي نوع من البضاعة. للإكسسوارات أو القرطاسية أو أي نشاط غير مذكور، اختر نشاطاً متنوعاً، ثم اختر تصنيفات البضاعة أو أضف تصنيفك الخاص من المنتجات.'}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {([
                { value: 'restaurant', label: 'مطعم', hint: 'قائمة طعام وطلبات وطاولات', Icon: ChefHat },
                { value: 'grocery', label: 'بقالة وسوبرماركت', hint: 'مواد غذائية وأي بضاعة أخرى', Icon: ShoppingBasket },
                { value: 'electronics', label: 'إلكترونيات وجوالات', hint: 'أجهزة وملحقات وإكسسوارات الجوال', Icon: Smartphone },
                { value: 'clothing', label: 'ملابس وأحذية', hint: 'ملابس ومقاسات', Icon: Shirt },
                { value: 'perfume', label: 'عطور وتجميل', hint: 'عطور وعناية شخصية', Icon: Sparkles },
                { value: 'household', label: 'أدوات منزلية', hint: 'مستلزمات البيت', Icon: House },
                { value: 'wholesale', label: 'جملة وتجزئة', hint: 'بيع كميات ومفرق', Icon: Boxes },
                { value: 'mixed', label: 'نشاط متنوع', hint: 'إكسسوارات، قرطاسية، وأي أنواع أخرى دون قيود', Icon: StoreIcon },
              ] as const).map(({ value, label, hint, Icon }) => {
                const selected = activity === value
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setActivity(value)}
                    className={`flex min-h-[104px] flex-col items-start rounded-2xl border p-3 text-right transition focus-visible:outline focus-visible:outline-4 focus-visible:outline-orange-200 ${selected ? 'border-[#0f2a47] bg-[#eef4f7] shadow-[inset_0_0_0_1px_#0f2a47]' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'}`}
                  >
                    <span className={`mb-2 flex size-9 items-center justify-center rounded-xl ${selected ? 'bg-[#0f2a47] text-white' : 'bg-slate-100 text-slate-600'}`}>
                      <Icon size={18} strokeWidth={2.1} />
                    </span>
                    <span className="text-xs font-extrabold leading-5 text-[#0f2238]">{label}</span>
                    <span className="mt-0.5 text-[10px] leading-4 text-slate-500">{hint}</span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <label className="block">
            <span className="mb-2 block text-sm font-bold text-[#0f2238]">رصيد الصندوق عند البداية (ر.ي)</span>
            <input
              inputMode="numeric"
              className="min-h-12 w-full rounded-xl border border-slate-300 px-4 outline-none focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100"
              placeholder="0"
              value={openingCash}
              onChange={(event) => setOpeningCash(event.target.value)}
            />
            <span className="mt-1.5 block text-xs leading-5 text-slate-500">إذا لم يكن لديك رصيد افتتاحي، اترك القيمة 0. ويمكنك تعديل الرصيد لاحقاً من حسابات الصندوق.</span>
          </label>

          {notice && (
            <p className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm font-semibold leading-6 text-sky-800" role="status" aria-live="polite">
              {notice}
            </p>
          )}
          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold leading-6 text-red-700" role="alert">
              {error}
            </p>
          )}

          <button
            type="button"
            disabled={saving || storeName.trim().length < 2 || !/^[0-9٠-٩۰-۹]+$/.test(openingCash.trim())}
            className="min-h-[54px] w-full rounded-xl bg-[#e8590c] px-5 py-3 text-base font-black text-white shadow-[0_10px_24px_rgba(232,89,12,0.18)] transition hover:-translate-y-0.5 hover:bg-[#cf4e0b] hover:shadow-lg focus-visible:outline focus-visible:outline-4 focus-visible:outline-orange-200 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={save}
          >
            {saving ? 'جارٍ حفظ المحل...' : 'حفظ المحل والدخول'}
          </button>
        </section>
      </div>
    </main>
  )
}
