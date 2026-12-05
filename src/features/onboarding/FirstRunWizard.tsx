import { useState } from 'react'
import { completeFirstRun } from '../../domain/setup'
import type { Store } from '../../domain/types'

interface Props {
  onComplete: (store: Store) => void
}

const emptyInventory = { name: '', quantity: '', costPerUnit: '', retailPrice: '', barcode: '' }
const emptyCustomer = { name: '', phone: '', amount: '' }
const emptySupplier = { name: '', phone: '', amount: '' }

export function FirstRunWizard({ onComplete }: Props) {
  const [step, setStep] = useState(0)
  const [storeName, setStoreName] = useState('')
  const [activity, setActivity] = useState<Store['activity']>('grocery')
  const [openingCash, setOpeningCash] = useState('0')
  const [preventNegativeStock, setPreventNegativeStock] = useState(true)
  const [inventory, setInventory] = useState([{ ...emptyInventory }])
  const [customers, setCustomers] = useState([{ ...emptyCustomer }])
  const [suppliers, setSuppliers] = useState([{ ...emptySupplier }])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const titles = ['بيانات المحل', 'رصيد الصندوق', 'مخزون أول المدة', 'ديون سابقة']

  async function save() {
    setError('')
    setSaving(true)
    try {
      const store = await completeFirstRun({
        storeName,
        activity,
        openingCash,
        inventory,
        customerDebts: customers,
        supplierDebts: suppliers,
        preventNegativeStock,
        idempotencyKey: `first-run-${crypto.randomUUID()}`,
      })
      onComplete(store)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ إعداد المحل')
    } finally {
      setSaving(false)
    }
  }

  const canContinue = () => {
    if (step === 0) return storeName.trim().length >= 2
    if (step === 1) return /^[-]?\d+$/.test(openingCash) || /^\d+$/.test(openingCash)
    return true
  }

  return (
    <main className="min-h-screen bg-[#f7f4ec] px-4 py-6 dark:bg-emerald-950">
      <div className="mx-auto max-w-2xl">
        <div className="mb-5 text-center">
          <p className="text-sm font-bold text-amber-700">معالج أول تشغيل</p>
          <h1 className="mt-1 text-2xl font-bold text-emerald-950 dark:text-amber-100">{titles[step]}</h1>
          <p className="mt-2 text-sm text-slate-500">الخطوة {step + 1} من {titles.length}</p>
        </div>

        <div className="rounded-3xl border border-amber-200/70 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-800 dark:bg-emerald-950">
          {step === 0 && (
            <div className="space-y-5">
              <label className="block">
                <span className="mb-2 block text-sm font-semibold">اسم المحل</span>
                <input className="min-h-12 w-full rounded-2xl border border-slate-300 px-4 dark:border-emerald-700 dark:bg-emerald-900" value={storeName} onChange={(event) => setStoreName(event.target.value)} />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-semibold">نوع النشاط</span>
                <select className="min-h-12 w-full rounded-2xl border border-slate-300 px-4 dark:border-emerald-700 dark:bg-emerald-900" value={activity} onChange={(event) => setActivity(event.target.value as Store['activity'])}>
                  <option value="grocery">بقالة</option>
                  <option value="electronics">إلكترونيات وجوالات</option>
                  <option value="clothing">ملابس وأحذية</option>
                  <option value="perfume">عطور وتجميل</option>
                  <option value="household">أدوات منزلية</option>
                  <option value="wholesale">جملة وتجزئة</option>
                  <option value="mixed">متنوع</option>
                </select>
              </label>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <label className="block">
                <span className="mb-2 block text-sm font-semibold">رصيد الصندوق الافتتاحي بالريال</span>
                <input inputMode="numeric" className="min-h-12 w-full rounded-2xl border border-slate-300 px-4 dark:border-emerald-700 dark:bg-emerald-900" value={openingCash} onChange={(event) => setOpeningCash(event.target.value)} />
              </label>
              <label className="flex min-h-12 items-center gap-3">
                <input type="checkbox" checked={preventNegativeStock} onChange={(event) => setPreventNegativeStock(event.target.checked)} />
                <span>منع البيع إذا كانت الكمية غير كافية</span>
              </label>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              {inventory.map((item, index) => (
                <fieldset key={index} className="rounded-2xl border border-slate-200 p-4 dark:border-emerald-800">
                  <legend className="px-2 text-sm font-bold">الصنف {index + 1}</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="اسم الصنف" value={item.name} onChange={(event) => setInventory((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, name: event.target.value } : row))} />
                    <input className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="الباركود (اختياري)" value={item.barcode} onChange={(event) => setInventory((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, barcode: event.target.value } : row))} />
                    <input inputMode="numeric" className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="الكمية" value={item.quantity} onChange={(event) => setInventory((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row))} />
                    <input inputMode="numeric" className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="تكلفة الحبة" value={item.costPerUnit} onChange={(event) => setInventory((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, costPerUnit: event.target.value } : row))} />
                    <input inputMode="numeric" className="min-h-12 rounded-xl border border-slate-300 px-3 sm:col-span-2 dark:border-emerald-700 dark:bg-emerald-900" placeholder="سعر البيع" value={item.retailPrice} onChange={(event) => setInventory((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, retailPrice: event.target.value } : row))} />
                  </div>
                </fieldset>
              ))}
              <button type="button" className="min-h-11 rounded-xl border border-emerald-300 px-4 text-emerald-900" onClick={() => setInventory((rows) => [...rows, { ...emptyInventory }])}>إضافة صنف آخر</button>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-6">
              <section>
                <h2 className="mb-3 font-bold">ديون العملاء السابقة</h2>
                {customers.map((item, index) => (
                  <div key={index} className="mb-3 grid gap-3 sm:grid-cols-3">
                    <input className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="اسم العميل" value={item.name} onChange={(event) => setCustomers((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, name: event.target.value } : row))} />
                    <input className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="رقم الهاتف" value={item.phone} onChange={(event) => setCustomers((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, phone: event.target.value } : row))} />
                    <input inputMode="numeric" className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="المبلغ" value={item.amount} onChange={(event) => setCustomers((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, amount: event.target.value } : row))} />
                  </div>
                ))}
                <button type="button" className="min-h-11 rounded-xl border border-emerald-300 px-4 text-emerald-900" onClick={() => setCustomers((rows) => [...rows, { ...emptyCustomer }])}>إضافة عميل</button>
              </section>

              <section>
                <h2 className="mb-3 font-bold">ديون الموردين السابقة</h2>
                {suppliers.map((item, index) => (
                  <div key={index} className="mb-3 grid gap-3 sm:grid-cols-3">
                    <input className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="اسم المورد" value={item.name} onChange={(event) => setSuppliers((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, name: event.target.value } : row))} />
                    <input className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="رقم الهاتف" value={item.phone} onChange={(event) => setSuppliers((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, phone: event.target.value } : row))} />
                    <input inputMode="numeric" className="min-h-12 rounded-xl border border-slate-300 px-3 dark:border-emerald-700 dark:bg-emerald-900" placeholder="المبلغ" value={item.amount} onChange={(event) => setSuppliers((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, amount: event.target.value } : row))} />
                  </div>
                ))}
                <button type="button" className="min-h-11 rounded-xl border border-emerald-300 px-4 text-emerald-900" onClick={() => setSuppliers((rows) => [...rows, { ...emptySupplier }])}>إضافة مورد</button>
              </section>
            </div>
          )}

          {error && <p className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700" role="alert">{error}</p>}

          <div className="mt-6 flex items-center justify-between gap-3">
            {step > 0 ? (
              <button type="button" className="min-h-12 rounded-2xl border border-slate-300 px-5" onClick={() => setStep((value) => value - 1)}>السابق</button>
            ) : <span />}
            {step < titles.length - 1 ? (
              <button type="button" disabled={!canContinue()} className="min-h-12 rounded-2xl bg-emerald-900 px-6 font-bold text-white disabled:opacity-40" onClick={() => setStep((value) => value + 1)}>التالي</button>
            ) : (
              <button type="button" disabled={saving} className="min-h-12 rounded-2xl bg-emerald-900 px-6 font-bold text-white disabled:opacity-40" onClick={save}>{saving ? 'جارٍ الحفظ...' : 'ابدأ المحل'}</button>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
