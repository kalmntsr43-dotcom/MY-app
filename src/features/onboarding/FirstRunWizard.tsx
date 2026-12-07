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
    <main dir="rtl" className="min-h-screen bg-[#f3f6f9] px-4 py-8">
      <div className="mx-auto max-w-xl">
        <header className="mb-6 text-center">
          <p className="text-sm font-bold text-[#e8590c]">دفتر المحل الذكي</p>
          <h1 className="mt-2 text-2xl font-extrabold text-[#0f2a47]">لنبدأ بتجهيز محلك</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">أدخل البيانات الأساسية فقط. يمكنك إضافة الأصناف والعملاء والموردين والديون لاحقًا من داخل التطبيق.</p>
        </header>

        <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm md:p-7">
          <label className="block">
            <span className="mb-2 block text-sm font-bold text-[#0f2238]">اسم المحل</span>
            <input
              autoFocus
              className="min-h-12 w-full rounded-xl border border-slate-300 px-4 outline-none focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100"
              placeholder="مثال: بقالة النور"
              value={storeName}
              maxLength={160}
              onChange={(event) => setStoreName(event.target.value)}
            />
          </label>

          <label className="block">
            <span className="mb-2 block text-sm font-bold text-[#0f2238]">نوع النشاط</span>
            <select
              className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 outline-none focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100"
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
            <span className="mt-1 block text-xs text-slate-500">إذا لم يكن لديك رصيد افتتاحي، اترك القيمة 0.</span>
          </label>

          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold leading-6 text-red-700" role="alert">
              {error}
            </p>
          )}

          <button
            type="button"
            disabled={saving || storeName.trim().length < 2 || !/^[0-9٠-٩۰-۹]+$/.test(openingCash.trim())}
            className="min-h-13 w-full rounded-xl bg-[#e8590c] px-5 py-3 font-extrabold text-white transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={save}
          >
            {saving ? 'جارٍ إنشاء المحل...' : 'إنشاء المحل والدخول'}
          </button>
        </section>
      </div>
    </main>
  )
}
