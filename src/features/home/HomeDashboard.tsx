import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeft, CircleDollarSign,
  HandCoins, Package, ShoppingCart, TrendingUp, Wallet,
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
  { to: '/products', title: 'الأصناف', detail: 'أضف صنفاً أو عدّل بياناته', icon: Package },
  { to: '/purchases', title: 'المشتريات', detail: 'سجّل فاتورة شراء جديدة', icon: ShoppingCart },
  { to: '/debts', title: 'الديون', detail: 'تابع المبالغ المستحقة', icon: HandCoins },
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
    { label: 'مبيعات اليوم', value: formatMoney(data.sales), hint: 'صافي المبيعات بعد المرتجعات', icon: ShoppingCart, accent: 'border-r-[#0F766E]' },
    { label: 'الربح التقديري اليوم', value: formatMoney(data.profit), hint: 'تقدير حسب التكاليف المسجلة', icon: TrendingUp, accent: 'border-r-emerald-600' },
    { label: 'رصيد الصندوق الحالي', value: formatMoney(data.cash), hint: 'الرصيد المسجل في الصندوق', icon: Wallet, accent: 'border-r-[#0f2a47]' },
    { label: 'ديون العملاء', value: formatMoney(data.customerDebt), hint: 'مبالغ لم تُحصّل بعد', icon: HandCoins, accent: 'border-r-amber-500' },
    { label: 'مستحقات الموردين', value: formatMoney(data.supplierDebt), hint: 'مبالغ متبقية للموردين', icon: CircleDollarSign, accent: 'border-r-slate-400' },
    { label: 'أصناف تحتاج متابعة', value: String(data.lowStock), hint: `من أصل ${data.productCount} صنف نشط`, icon: Package, accent: data.lowStock > 0 ? 'border-r-amber-500' : 'border-r-emerald-600' },
  ]

  return (
    <div className="dashboard-page mx-auto w-full max-w-[1380px] px-3 py-5 sm:px-5 md:px-8 md:py-7">
      <section className="dashboard-hero dashboard-hero--signature relative isolate overflow-hidden rounded-[30px] p-5 text-white sm:p-7 lg:p-8">
        <div aria-hidden="true" className="dashboard-hero-art pointer-events-none absolute inset-y-0 left-0 w-[48%] overflow-hidden">
          <svg focusable="false" viewBox="0 0 520 300" className="h-full w-full" fill="none">
            <defs>
              <linearGradient id="dashboard-glass" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#D8F5E9" stopOpacity=".26"/><stop offset="1" stopColor="#D8F5E9" stopOpacity=".02"/></linearGradient>
            </defs>
            <circle cx="390" cy="145" r="118" stroke="#D8F5E9" strokeOpacity=".13"/>
            <circle cx="390" cy="145" r="88" stroke="#D8F5E9" strokeOpacity=".18" strokeDasharray="3 9"/>
            <path d="M260 240 330 190 380 210 455 112 520 135" stroke="#B8E8D6" strokeWidth="2" strokeOpacity=".38"/>
            <path d="M260 240 330 190 380 210 455 112 520 135V300H260Z" fill="url(#dashboard-glass)"/>
            <rect x="350" y="72" width="94" height="126" rx="18" fill="url(#dashboard-glass)" stroke="#D8F5E9" strokeOpacity=".35"/>
            <path d="M370 165V143 M397 165V121 M424 165V101" stroke="#D8F5E9" strokeWidth="8" strokeLinecap="round"/>
            <circle cx="455" cy="112" r="5" fill="#8EDDF2"/>
          </svg>
        </div>
        <div className="relative z-10 flex flex-col gap-7 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white/85 backdrop-blur-sm">
              <span className="h-2 w-2 rounded-full bg-[#9DE2C4] shadow-[0_0_0_4px_rgba(157,226,196,.13)]" /> مساحة العمل
            </p>
            <h1 className="mt-4 max-w-2xl text-3xl font-black leading-tight tracking-tight sm:text-4xl lg:text-[2.7rem]">{store.name}</h1>
            <p className="mt-2 max-w-xl text-sm leading-7 text-white/70">كل حركة محلك المهمة، واضحة وفي متناول يدك.</p>
          </div>
          <NavLink to="/pos" className="dashboard-primary-action group inline-flex min-h-14 shrink-0 items-center justify-center gap-3 rounded-2xl bg-gradient-to-br from-[#D9F8F2] via-[#BCEAF4] to-[#DCD6FF] px-6 text-base font-black text-[#14213D] shadow-[0_12px_28px_rgba(0,0,0,.16)] transition hover:-translate-y-1 hover:bg-white focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-white">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#14213D] text-white"><ShoppingCart size={17}/></span>
            ابدأ البيع الآن
            <ArrowLeft size={18} className="transition-transform group-hover:-translate-x-1"/>
          </NavLink>
        </div>
        <div className="dashboard-hero-footer relative z-10 mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/15 pt-4 text-xs font-semibold text-white/65">
          <span>لوحة متابعة المحل</span><span className="h-1 w-1 rounded-full bg-white/35"/><span>ملخص اليوم والأرصدة الحالية</span>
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
        <div className="mb-3">
          <h2 id="work-shortcuts-title" className="text-lg font-black text-[#0f2238]">أعمال أساسية</h2>
          <p className="mt-1 text-xs text-slate-500">اختر ما تريد إنجازه</p>
        </div>
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
          {shortcuts.map((item) => {
            const Icon = item.icon
            return (
              <NavLink key={item.to} to={item.to} title={item.detail} className="dashboard-shortcut group flex min-h-24 flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3 shadow-[0_2px_10px_rgba(15,34,56,0.03)] transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-[#0f2a47] transition group-hover:bg-[#e8f0f3]"><Icon size={18} /></span>
                <span className="text-sm font-bold leading-5 text-slate-800">{item.title}</span>
                <span className="text-[11px] leading-4 text-slate-500">{item.detail}</span>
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
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              {cards.filter((card) => ['مبيعات اليوم', 'رصيد الصندوق الحالي', 'أصناف تحتاج متابعة'].includes(card.label)).map((card) => {
                const Icon = card.icon
                const isAttention = card.label === 'أصناف تحتاج متابعة' && data.lowStock > 0
                return (
                  <article key={card.label} className={`dashboard-metric dashboard-metric--compact min-w-0 rounded-2xl border p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)] sm:p-5 ${isAttention ? 'border-amber-200 bg-amber-50/80' : 'border-slate-200/80 bg-white dark:border-slate-700 dark:bg-slate-900'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold leading-5 text-slate-600">{card.label}</p>
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--control-soft)] text-[var(--control-focus)]"><Icon size={18} /></span>
                    </div>
                    <p className="mt-3 break-words text-xl font-black tabular-nums text-[#0f2238] dark:text-slate-100">{card.value}</p>
                    <p className="mt-1 text-[11px] leading-5 text-slate-500">{card.hint}</p>
                    {card.label === 'أصناف تحتاج متابعة' && data.lowStock > 0 && (
                      <NavLink to="/inventory" className="mt-3 inline-flex min-h-9 items-center rounded-lg border border-amber-300 bg-white/80 px-3 text-xs font-bold text-amber-900">مراجعة النواقص</NavLink>
                    )}
                  </article>
                )
              })}
            </div>
            <details className="dashboard-advanced-details rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-bold text-slate-700 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--control-focus)] dark:text-slate-100 dark:hover:bg-slate-800">
                <span>تفاصيل إضافية لمن يحتاجها</span>
                <span className="dashboard-details-chevron text-lg text-slate-400" aria-hidden="true">⌄</span>
              </summary>
              <div className="grid gap-3 border-t border-slate-100 p-3 dark:border-slate-700 sm:grid-cols-3">
                {cards.filter((card) => ['الربح التقديري اليوم', 'ديون العملاء', 'مستحقات الموردين'].includes(card.label)).map((card) => {
                  const Icon = card.icon
                  return (
                    <article key={card.label} className="min-w-0 rounded-xl border border-slate-100 bg-slate-50/80 p-4 dark:border-slate-700 dark:bg-slate-800/70">
                      <div className="flex items-center gap-2">
                        <Icon size={17} className="shrink-0 text-[var(--control-focus)]" />
                        <p className="text-xs font-bold leading-5 text-slate-600 dark:text-slate-300">{card.label}</p>
                      </div>
                      <p className="mt-2 break-words text-lg font-black tabular-nums text-[#0f2238] dark:text-slate-100">{card.value}</p>
                      <p className="mt-1 text-[11px] leading-5 text-slate-500 dark:text-slate-400">{card.hint}</p>
                    </article>
                  )
                })}
                {data.topProduct && (
                  <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-4 dark:border-slate-700 dark:bg-slate-800/70 sm:col-span-3">
                    <p className="text-xs font-bold text-slate-500">الصنف الأكثر حركة اليوم</p>
                    <p className="mt-1 text-sm font-extrabold text-slate-900 dark:text-slate-100">{data.topProduct}</p>
                  </div>
                )}
                <NavLink to="/reports" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 transition hover:border-[var(--control-focus)] hover:text-[var(--control-focus)] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 sm:col-span-3">
                  فتح التقارير التفصيلية <ArrowLeft size={15} />
                </NavLink>
              </div>
            </details>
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
