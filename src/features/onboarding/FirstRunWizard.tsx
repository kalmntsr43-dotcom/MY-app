import { useState } from 'react'
import { completeFirstRun } from '../../domain/setup'
import type { Store } from '../../domain/types'

interface Props {
  onComplete: (store: Store) => void
}

export function FirstRunWizard({ onComplete }: Props) {
  const [storeName, setStoreName] = useState('')
  const [activity, setActivity] = useState<Store['activity']>('grocery')
  const [openingCash, setOpeningCash] = useState('0')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function save() {
    setError('')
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
      const store = await completeFirstRun({
        storeName: cleanName,
        activity,
        openingCash: openingCash.trim(),
        inventory: [],
        customerDebts: [],
        supplierDebts: [],
        preventNegativeStock: true,
        idempotencyKey: `first-run-${crypto.randomUUID()}`,
      })
      onComplete(store)
    } catch (caught) {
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
    <main dir="rtl" className="relative min-h-screen overflow-hidden bg-[#f3f6f9] px-4 py-8 sm:py-12">
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-orange-100/70 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-24 size-80 rounded-full bg-slate-200/70 blur-3xl" />
      <div className="relative mx-auto max-w-2xl">
        <header className="mb-7 text-center">
          <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-[#0f2a47] text-2xl font-black text-orange-300 shadow-lg shadow-slate-900/10">د</div>
          <p className="text-sm font-bold text-[#e8590c]">دفتر المحل الذكي</p>
          <h1 className="mt-2 text-2xl font-black tracking-tight text-[#0f2a47] sm:text-3xl">لنجهّز محلك في خطوات بسيطة</h1>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-slate-600">بقيت خطوة واحدة لتبدأ العمل. أدخل المعلومات الأساسية فقط، ويمكنك إكمال بقية التفاصيل لاحقاً.</p>
          <div className="mx-auto mt-4 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-extrabold text-emerald-800"><span className="size-2 rounded-full bg-emerald-500" /> تجربتك المجانية فعّالة · 30 يوماً</div>
        </header>

        <section className="space-y-5 rounded-[28px] border border-slate-200/90 bg-white p-5 shadow-[0_18px_55px_rgba(15,42,71,0.08)] sm:p-7 md:p-8">
          <label className="block">
            <span className="mb-2 block text-sm font-bold text-[#0f2238]">اسم المحل</span>
            <input
              autoFocus
              className="min-h-14 w-full rounded-2xl border border-slate-200 bg-slate-50/70 px-4 text-sm outline-none transition hover:border-slate-300 focus:border-[#e8590c] focus:bg-white focus:ring-4 focus:ring-orange-500/10"
              placeholder="مثال: بقالة النور"
              value={storeName}
              maxLength={160}
              onChange={(event) => setStoreName(event.target.value)}
            />
          </label>

          <label className="block">
            <span className="mb-2 block text-sm font-bold text-[#0f2238]">نوع النشاط</span>
            <select
              className="min-h-14 w-full rounded-2xl border border-slate-200 bg-slate-50/70 px-4 text-sm outline-none transition hover:border-slate-300 focus:border-[#e8590c] focus:bg-white focus:ring-4 focus:ring-orange-500/10"
              value={activity}
              onChange={(event) => setActivity(event.target.value as Store['activity'])}
            >
              <option value="grocery">بقالة وسوبرماركت</option>
              <option value="electronics">إلكترونيات وجوالات</option>
              <option value="clothing">ملابس وأحذية</option>
              <option value="perfume">عطور وتجميل</option>
              <option value="household">أدوات منزلية</option>
              <option value="wholesale">جملة وتجزئة</option>
              <option value="mixed">نشاط متنوع</option>
            </select>
          </label>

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

          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold leading-6 text-red-700" role="alert">
              {error}
            </p>
          )}

          <button
            type="button"
            disabled={saving || storeName.trim().length < 2 || !/^[0-9٠-٩۰-۹]+$/.test(openingCash.trim())}
            className="min-h-14 w-full rounded-2xl bg-[#e8590c] px-5 py-3 text-base font-black text-white shadow-[0_10px_24px_rgba(232,89,12,0.18)] transition hover:-translate-y-0.5 hover:bg-[#cf4e0b] hover:shadow-lg focus-visible:outline focus-visible:outline-4 focus-visible:outline-orange-200 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={save}
          >
            {saving ? 'جارٍ إنشاء المحل...' : 'إنشاء المحل والدخول'}
          </button>
        </section>
      </div>
    </main>
  )
}
