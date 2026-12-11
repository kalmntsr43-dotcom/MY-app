import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeft, BarChart3, Boxes, CircleDollarSign,
  HandCoins, Package, Plus, ShoppingCart, TrendingUp, Wallet,
} from 'lucide-react'
import { db } from '../../data/db'
import { buildStoreReport } from '../../domain/reports'
import { formatMoney } from '../../domain/money'
import type { Store } from '../../domain/types'

interface Props { store: Store }
interface DashboardData {
  sales: number
  profit: number
  cash: number
  customerDebt: number
  supplierDebt: number
  productCount: number
  lowStock: number
  topProduct: string
}

const emptyData: DashboardData = {
  sales: 0, profit: 0, cash: 0, customerDebt: 0, supplierDebt: 0,
  productCount: 0, lowStock: 0, topProduct: '',
}

const shortcuts = [
  { to: '/cash', title: 'الصندوق وإقفال اليوم', detail: 'راجع النقد والمصروفات وطابق الرصيد', icon: Wallet },
  { to: '/products', title: 'إدارة الأصناف', detail: 'راجع الأسعار والباركود ووحدات التعبئة وتفاصيل الأصناف', icon: Package },
  { to: '/purchases', title: 'تسجيل مشتريات', detail: 'أضف فاتورة توريد جديدة', icon: Plus },
  { to: '/inventory', title: 'مراجعة المخزون', detail: 'تابع الكميات والنواقص والجرد', icon: Boxes },
  { to: '/debts', title: 'متابعة الديون', detail: 'تحصيل العملاء وسداد الموردين', icon: HandCoins },
  { to: '/reports', title: 'تقارير المحل', detail: 'راجع نتائج العمل والحركة المالية', icon: BarChart3 },
]

export function HomeDashboard({ store }: Props) {
  const [data, setData] = useState<DashboardData>(emptyData)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setData(emptyData)
    setError('')
    Promise.all([
      buildStoreReport(store.id, 'today'),
      db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
    ]).then(([report, products]) => {
      if (!active) return
      setData({
        sales: report.sales,
        profit: report.profit,
        cash: report.cashBalance,
        customerDebt: report.currentCustomerDebt,
        supplierDebt: report.currentSupplierDebt,
        productCount: products.length,
        lowStock: products.filter((product) => product.quantity <= product.reorderLevel).length,
        topProduct: report.productQuantities[0]?.name ?? '',
      })
      setError('')
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذر تحميل ملخص المحل')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [store.id, reloadKey])

  const cards = [
    { label: 'مبيعات اليوم', value: formatMoney(data.sales), hint: 'صافي المبيعات بعد المرتجعات', icon: ShoppingCart, accent: 'border-r-[#e8590c]' },
    { label: 'الربح التقديري اليوم', value: formatMoney(data.profit), hint: 'تقدير حسب التكاليف المسجلة', icon: TrendingUp, accent: 'border-r-emerald-600' },
    { label: 'رصيد الصندوق الحالي', value: formatMoney(data.cash), hint: 'الرصيد المسجل في الصندوق', icon: Wallet, accent: 'border-r-[#0f2a47]' },
    { label: 'ديون العملاء', value: formatMoney(data.customerDebt), hint: 'مبالغ لم تُحصّل بعد', icon: HandCoins, accent: 'border-r-amber-500' },
    { label: 'مستحقات الموردين', value: formatMoney(data.supplierDebt), hint: 'مبالغ متبقية للموردين', icon: CircleDollarSign, accent: 'border-r-slate-400' },
    { label: 'أصناف تحتاج متابعة', value: String(data.lowStock), hint: `من أصل ${data.productCount} صنف نشط`, icon: Package, accent: data.lowStock > 0 ? 'border-r-amber-500' : 'border-r-emerald-600' },
  ]

  return (
    <div className="mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 md:py-7">
      <section className="dashboard-hero relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#102b42] via-[#123c50] to-[#16554f] p-6 text-white shadow-[0_16px_40px_rgba(15,42,71,0.14)] sm:p-8 lg:p-10">
        <svg aria-hidden="true" focusable="false" viewBox="0 0 240 180" className="pointer-events-none absolute -left-8 -top-5 h-52 w-64 opacity-30 sm:opacity-60" fill="none">
          <g transform="translate(120 90)">
            <circle r="76" stroke="#A2DCC5" strokeOpacity=".25" />
            <g className="dashboard-orbit">
              <path d="M0 -76 A76 76 0 0 1 76 0" stroke="#A2DCC5" strokeWidth="5" strokeLinecap="round" />
              <path d="M0 76 A76 76 0 0 1 -76 0" stroke="#A2DCC5" strokeWidth="2" strokeLinecap="round" />
            </g>
            <rect x="-36" y="-42" width="72" height="84" rx="14" fill="#A2DCC5" fillOpacity=".12" stroke="#A2DCC5" />
            <path d="M-19 22V5 M0 22V-8 M19 22V-23" stroke="#A2DCC5" strokeWidth="7" strokeLinecap="round" />
          </g>
        </svg>
        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-slate-100">
              <span className="h-2 w-2 rounded-full bg-slate-300" /> إدارة المحل
            </p>
            <h1 className="mt-3 text-[1.8rem] font-bold leading-tight tracking-tight sm:text-4xl">{store.name}</h1>
            <p className="mt-2 max-w-xl text-sm leading-7 text-slate-200">أهلاً بك. من هنا تتابع محلك وتصل بسرعة إلى أهم أعمالك اليومية.</p>
          </div>
          <NavLink to="/pos" className="dashboard-primary-action inline-flex min-h-14 shrink-0 items-center justify-center gap-3 rounded-xl bg-white px-6 text-base font-bold text-[#123c50] shadow-sm transition hover:bg-[#e5f4ef] focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-white">
            <ShoppingCart size={21} /> ابدأ البيع الآن <ArrowLeft size={18} />
          </NavLink>
        </div>
      </section>

      {!loading && !error && data.productCount === 0 && (
        <section className="mt-5 rounded-3xl border border-amber-200 bg-amber-50/80 p-5" aria-labelledby="first-steps-title">
          <h2 id="first-steps-title" className="font-extrabold text-amber-950">لنبدأ بتجهيز محلك</h2>
          <p className="mt-1 text-sm leading-6 text-amber-900">اتبع هذه الخطوات بالترتيب حتى تصبح بيانات البيع والمخزون والتقارير صحيحة.</p>
          <ol className="mt-4 grid gap-2 sm:grid-cols-3">
            <li className="rounded-xl bg-white/80 p-3"><strong className="block text-sm text-slate-900">١. أضف الأصناف</strong><span className="mt-1 block text-xs leading-5 text-slate-600">أدخل أسماء المنتجات وأسعارها وكمياتها.</span><NavLink to="/products" className="mt-3 inline-flex min-h-9 items-center rounded-lg bg-[#0f2a47] px-3 text-xs font-bold text-white">إضافة الأصناف</NavLink></li>
            <li className="rounded-xl bg-white/80 p-3"><strong className="block text-sm text-slate-900">٢. سجّل المشتريات</strong><span className="mt-1 block text-xs leading-5 text-slate-600">أدخل فواتير التوريد لتحديث المخزون والتكلفة.</span><NavLink to="/purchases" className="mt-3 inline-flex min-h-9 items-center rounded-lg border px-3 text-xs font-bold text-slate-700">تسجيل شراء</NavLink></li>
            <li className="rounded-xl bg-white/80 p-3"><strong className="block text-sm text-slate-900">٣. ابدأ البيع</strong><span className="mt-1 block text-xs leading-5 text-slate-600">بعد تجهيز الأصناف، ابدأ تسجيل مبيعاتك.</span><NavLink to="/pos" className="mt-3 inline-flex min-h-9 items-center rounded-lg border px-3 text-xs font-bold text-slate-700">فتح البيع</NavLink></li>
          </ol>
        </section>
      )}
      <section className="mt-6" aria-labelledby="work-shortcuts-title">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="work-shortcuts-title" className="text-lg font-black text-[#0f2238]">الوصول السريع</h2>
            <p className="mt-1 text-xs text-slate-500">أهم أعمال المحل في مكان واحد</p>
          </div>
          <span className="text-[11px] font-semibold text-slate-400">اختر المهمة للبدء</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
          <NavLink to="/pos" className="group flex min-h-24 flex-col justify-between rounded-2xl border border-[#0f2a47] bg-[#0f2a47] p-3 text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f2a47]">
            <ShoppingCart size={21} />
            <span className="text-sm font-extrabold">بيع جديد</span>
            <span className="text-[11px] text-white/70">ابدأ عملية بيع</span>
          </NavLink>
          {shortcuts.map((item) => {
            const Icon = item.icon
            return (
              <NavLink key={item.to} to={item.to} title={item.detail} className="group flex min-h-24 flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3 shadow-[0_2px_10px_rgba(15,34,56,0.03)] transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-[#0f2a47] transition group-hover:bg-[#e8f0f3]"><Icon size={18} /></span>
                <span className="text-sm font-bold leading-5 text-slate-800">{item.title}</span>
              </NavLink>
            )
          })}
        </div>
      </section>

      <section className="mt-6" aria-labelledby="today-summary-title" aria-busy={loading}>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="today-summary-title" className="text-lg font-black tracking-tight text-[#0f2238]">نظرة سريعة على المحل</h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">ملخص اليوم والأرصدة الحالية من عملياتك المسجلة</p>
          </div>
          <NavLink to="/reports" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 transition hover:border-[#0f2a47] hover:text-[#0f2a47]">
            التقرير التفصيلي <ArrowLeft size={15} />
          </NavLink>
        </div>

        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label="جارٍ تحميل ملخص المحل">
            <span className="sr-only">جارٍ تحميل ملخص المحل</span>
            {cards.map((card) => <div key={card.label} className="h-28 animate-pulse rounded-2xl border border-slate-200/80 bg-white" />)}
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-100 bg-white p-5" role="alert">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 shrink-0 text-red-600" size={20} />
              <div className="min-w-0">
                <p className="font-bold text-red-800">لم نتمكن من تحميل ملخص المحل</p>
                <p className="mt-1 text-sm leading-6 text-slate-600">{error}</p>
                <button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-3 min-h-10 rounded-xl bg-[#0f2a47] px-4 text-sm font-bold text-white">إعادة تحميل الملخص</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div>
              <div className="mb-3 flex items-center gap-2">
                <span className="h-5 w-1 rounded-full bg-[#e8590c]" />
                <h3 className="text-sm font-extrabold text-[#0f2a47]">أداء اليوم</h3>
                <span className="text-[11px] text-slate-400">حركة البيع والربح</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {cards.slice(0, 2).map((card) => {
                  const Icon = card.icon
                  return (
                    <article key={card.label} className="dashboard-metric min-w-0 dark:border-slate-700 dark:bg-slate-900 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)] sm:p-5">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-sm font-bold text-slate-600">{card.label}</p>
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--control-soft)] text-[var(--control-focus)]"><Icon size={19} /></span>
                      </div>
                      <p className="mt-3 break-words text-2xl font-black tabular-nums text-[#0f2238] dark:text-slate-100 sm:text-[1.75rem]">{card.value}</p>
                      <p className="mt-1 text-xs leading-5 text-slate-500">{card.hint}</p>
                    </article>
                  )
                })}
              </div>
            </div>
            <div>
              <div className="mb-3 flex items-center gap-2">
                <span className="h-5 w-1 rounded-full bg-[#0f2a47]" />
                <h3 className="text-sm font-extrabold text-[#0f2a47]">الأرصدة والمخزون</h3>
                <span className="text-[11px] text-slate-400">الوضع الحالي للمحل</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {cards.slice(2).map((card) => {
                  const Icon = card.icon
                  return (
                    <article key={card.label} className="dashboard-metric min-w-0 dark:border-slate-700 dark:bg-slate-900 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)]">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold leading-5 text-slate-600">{card.label}</p>
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-50 text-[#0f2a47]"><Icon size={18} /></span>
                      </div>
                      <p className="mt-3 break-words text-xl font-black tabular-nums text-[#0f2238] dark:text-slate-100">{card.value}</p>
                      <p className="mt-1 text-[11px] leading-5 text-slate-500">{card.hint}</p>
                    </article>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {!loading && !error && data.productCount > 0 && data.sales === 0 && (
        <p className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm leading-6 text-slate-600" role="status">
          لم تُسجّل مبيعات صافية اليوم بعد. يمكنك البدء من زر البيع السريع.
        </p>
      )}

      {!loading && !error && (data.lowStock > 0 || data.customerDebt > 0 || data.supplierDebt > 0) && (
        <section className="mt-6" aria-labelledby="follow-up-title">
          <h2 id="follow-up-title" className="mb-3 text-base font-black text-[#0f2238]">أمور تستحق المتابعة</h2>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {data.lowStock > 0 && (
              <NavLink to="/inventory" className="flex min-h-16 items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-3 transition hover:bg-amber-50">
                <AlertTriangle className="shrink-0 text-amber-700" size={20} />
                <span className="min-w-0"><strong className="block text-sm text-amber-950">{data.lowStock} أصناف تحتاج مراجعة</strong><span className="text-xs text-amber-800">افتح المخزون لمتابعة الكميات</span></span>
                <ArrowLeft className="mr-auto shrink-0 text-amber-700" size={16} />
              </NavLink>
            )}
            {data.customerDebt > 0 && (
              <NavLink to="/debts" className="flex min-h-16 items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 transition hover:border-[#0f2a47]">
                <HandCoins className="shrink-0 text-[#0f2a47]" size={20} />
                <span className="min-w-0"><strong className="block text-sm text-slate-900">ديون عملاء تحتاج متابعة</strong><span className="text-xs text-slate-500">{formatMoney(data.customerDebt)} مستحقات العملاء</span></span>
                <ArrowLeft className="mr-auto shrink-0 text-slate-400" size={16} />
              </NavLink>
            )}
            {data.supplierDebt > 0 && (
              <NavLink to="/debts" className="flex min-h-16 items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 transition hover:border-[#0f2a47]">
                <CircleDollarSign className="shrink-0 text-[#0f2a47]" size={20} />
                <span className="min-w-0"><strong className="block text-sm text-slate-900">مستحقات الموردين</strong><span className="text-xs text-slate-500">{formatMoney(data.supplierDebt)} متبقية للموردين</span></span>
                <ArrowLeft className="mr-auto shrink-0 text-slate-400" size={16} />
              </NavLink>
            )}
          </div>
        </section>
      )}



      {!loading && !error && data.topProduct && (
        <section className="mt-5 flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><TrendingUp size={19} /></span>
          <div className="min-w-0"><p className="text-xs font-bold text-slate-500">الأكثر حركة في المبيعات اليوم</p><p className="mt-1 truncate text-sm font-extrabold text-slate-900">{data.topProduct}</p></div>
        </section>
      )}
    </div>
  )
}
