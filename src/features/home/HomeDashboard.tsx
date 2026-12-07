import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { db } from '../../data/db'
import { buildStoreReport } from '../../domain/reports'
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

function money(value: number) {
  return `${Math.round(value).toLocaleString('en-US')} ر.ي`
}

const shortcuts = [
  { to: '/pos', title: 'ابدأ البيع', detail: 'امسح الباركود أو أضف الأصناف', icon: '▣' },
  { to: '/purchases', title: 'فاتورة شراء', detail: 'أدخل التوريد وحدّث المخزون', icon: '＋' },
  { to: '/inventory', title: 'راجع المخزون', detail: 'الجرد والنواقص والتالف', icon: '▦' },
  { to: '/debts', title: 'تابع الديون', detail: 'تحصيل العملاء وسداد الموردين', icon: '◷' },
]

export function HomeDashboard({ store }: Props) {
  const [data, setData] = useState<DashboardData>(emptyData)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    Promise.all([
      buildStoreReport(store.id, 'today'),
      db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
      db.cashAccounts.where('storeId').equals(store.id).toArray(),
    ]).then(([report, products, cashAccounts]) => {
      // Cash accounts are date-scoped. Never show an arbitrary older day's
      // account as the current drawer balance on the home dashboard.
      const todayCash = cashAccounts.find((account) => account.openedDateKey === report.range.end)
      if (!active) return
      setData({
        sales: report.sales,
        profit: report.profit,
        cash: todayCash?.balance ?? 0,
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
  }, [store.id])

  const cards = [
    { label: 'مبيعات اليوم', value: money(data.sales), hint: 'بعد احتساب المرتجعات', tone: 'navy' },
    { label: 'الربح التقديري اليوم', value: money(data.profit), hint: 'بعد تكلفة البضاعة والمصاريف والتالف', tone: 'green' },
    { label: 'رصيد الصندوق الحالي', value: money(data.cash), hint: 'الرصيد المسجل الآن', tone: 'neutral' },
    { label: 'ديون العملاء', value: money(data.customerDebt), hint: 'المبالغ المتبقية على العملاء', tone: 'amber' },
    { label: 'مستحقات الموردين', value: money(data.supplierDebt), hint: 'المبالغ المتبقية للموردين', tone: 'neutral' },
    { label: 'أصناف تحتاج متابعة', value: String(data.lowStock), hint: `من أصل ${data.productCount} صنف`, tone: data.lowStock > 0 ? 'amber' : 'green' },
  ]

  return (
    <main className="mx-auto w-full max-w-6xl px-3 py-5 md:px-8">
      <div className="rounded-3xl bg-gradient-to-l from-[#12334d] to-[#1c5360] p-5 text-white shadow-sm sm:p-7">
        <p className="text-xs font-bold text-emerald-100">مساحة إدارة المحل</p>
        <h1 className="mt-2 text-2xl font-black sm:text-3xl">{store.name}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-7 text-slate-100">كل ما تحتاجه لإدارة البيع والمخزون والمشتريات والصندوق من مكان واحد.</p>
        <NavLink to="/pos" className="mt-5 inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-5 text-sm font-extrabold text-[#12334d] shadow-sm">الانتقال إلى البيع السريع ←</NavLink>
      </div>

      <section className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-black text-slate-900">ملخص اليوم</h2>
            <p className="mt-1 text-xs text-slate-500">أرقام من العمليات المسجلة فعلياً، وليست بيانات تجريبية</p>
          </div>
          <NavLink to="/reports" className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">عرض التقارير</NavLink>
        </div>
        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => <div key={card.label} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />)}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => (
              <article key={card.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-xs font-bold text-slate-500">{card.label}</p>
                <p className="mt-2 text-xl font-black tabular-nums text-slate-900">{card.value}</p>
                <p className="mt-1 text-[11px] leading-5 text-slate-500">{card.hint}</p>
              </article>
            ))}
          </div>
        )}
        {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700" role="alert">{error}</p>}
      </section>

      <section className="mt-7">
        <h2 className="font-black text-slate-900">اختصارات العمل</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {shortcuts.map((item) => (
            <NavLink key={item.to} to={item.to} className="group flex min-h-24 items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-lg font-black text-[#12334d] group-hover:bg-emerald-50">{item.icon}</span>
              <span className="min-w-0">
                <strong className="block text-sm text-slate-900">{item.title}</strong>
                <span className="mt-1 block text-xs leading-5 text-slate-500">{item.detail}</span>
              </span>
              <span className="mr-auto text-slate-300">←</span>
            </NavLink>
          ))}
        </div>
      </section>

      {!loading && data.topProduct && (
        <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-bold text-slate-500">الأكثر حركة في المبيعات اليوم</p>
          <p className="mt-1 font-extrabold text-slate-900">{data.topProduct}</p>
        </section>
      )}
    </main>
  )
}
