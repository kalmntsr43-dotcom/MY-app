import { useEffect, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import { db } from './data/db'
import { FirstRunWizard } from './features/onboarding/FirstRunWizard'
import { ProductsScreen } from './features/products/ProductsScreen'
import { QuickSaleScreen } from './features/sale/QuickSaleScreen'
import { PurchasesScreen } from './features/purchases/PurchasesScreen'
import { InventoryScreen } from './features/inventory/InventoryScreen'
import { DebtScreen } from './features/debt/DebtScreen'
import { CashScreen } from './features/cash/CashScreen'
import { ReturnsScreen } from './features/returns/ReturnsScreen'
import { ReportsScreen } from './features/reports/ReportsScreen'
import { buildStoreReport } from './domain/reports'
import { SettingsScreen } from './features/settings/SettingsScreen'
import type { Store } from './domain/types'

const sections = [
  { to: '/', label: 'الرئيسية', short: 'الرئيسية' },
  { to: '/sale', label: 'البيع السريع', short: 'البيع' },
  { to: '/products', label: 'المنتجات', short: 'المنتجات' },
  { to: '/inventory', label: 'المخزون والجرد', short: 'المخزون' },
  { to: '/purchases', label: 'المشتريات والموردون', short: 'المشتريات' },
  { to: '/customers', label: 'العملاء والديون', short: 'العملاء' },
  { to: '/expenses', label: 'المصروفات والسحوبات', short: 'المصروفات' },
  { to: '/cash', label: 'الصندوق', short: 'الصندوق' },
  { to: '/returns', label: 'المرتجعات', short: 'المرتجعات' },
  { to: '/reports', label: 'التقارير', short: 'التقارير' },
  { to: '/settings', label: 'الإعدادات', short: 'الإعدادات' },
] as const

function Placeholder({ title }: { title: string }) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-bold text-emerald-950 dark:text-amber-100">{title}</h1>
      <div className="mt-5 rounded-3xl border border-amber-200/70 bg-white p-6 shadow-sm dark:border-emerald-800 dark:bg-emerald-950">
        <p className="text-lg font-semibold">قريباً</p>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          هذه الشاشة لم تُنفذ بعد في المرحلة الحالية.
        </p>
      </div>
    </main>
  )
}

function Home({ store }: { store: Store }) {
  const [summary, setSummary] = useState({
    sales: 0,
    cashIn: 0,
    expenses: 0,
    profit: 0,
  })

  useEffect(() => {
    buildStoreReport(store.id, 'today').then((report) => setSummary({
      sales: report.sales,
      cashIn: report.cashIn,
      expenses: report.expenses,
      profit: report.profit,
    }))
  }, [store.id])

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-bold text-emerald-950 dark:text-amber-100">ملخص اليوم</h1>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['المبيعات', `${summary.sales} ريال`],
          ['الدخل الصافي', `${summary.cashIn} ريال`],
          ['المصروفات', `${summary.expenses} ريال`],
          ['صافي الربح', `${summary.profit} ريال`],
        ].map(([label, value]) => (
          <article key={label} className="rounded-3xl border border-amber-200/70 bg-white p-5 shadow-sm dark:border-emerald-800 dark:bg-emerald-950">
            <p className="text-sm text-slate-600 dark:text-slate-300">{label}</p>
            <p className="mt-2 text-xl font-bold text-emerald-900 dark:text-amber-100">{value}</p>
          </article>
        ))}
      </div>
    </main>
  )
}

function App() {
  const [dark, setDark] = useState(false)
  const [store, setStore] = useState<Store | null>(null)
  const [loadingStore, setLoadingStore] = useState(true)

  useEffect(() => {
    db.stores
      .filter((item) => item.onboardingCompleted === true)
      .toArray()
      .then((items) => {
        const savedId = localStorage.getItem('active-store-id')
        setStore(items.find((item) => item.id === savedId) ?? items[0] ?? null)
      })
      .finally(() => setLoadingStore(false))
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])

  if (loadingStore) {
    return <main className="grid min-h-screen place-items-center text-emerald-900">جارٍ تحميل المحل...</main>
  }

  if (!store) {
    return <FirstRunWizard onComplete={setStore} />
  }

  return (
    <div className="min-h-screen pb-20 md:flex md:pb-0">
      <aside className="hidden w-64 shrink-0 border-l border-emerald-100 bg-white/95 px-3 py-5 md:block dark:border-emerald-900 dark:bg-emerald-950">
        <div className="mb-6 px-3">
          <p className="text-lg font-bold text-emerald-950 dark:text-amber-100">دفتر المحل الذكي</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">معزول لكل محل</p>
        </div>
        <nav className="space-y-1">
          {sections.map((section) => (
            <NavLink
              key={section.to}
              to={section.to}
              end={section.to === '/'}
              className={({ isActive }) =>
                `block rounded-2xl px-3 py-3 text-sm transition ${
                  isActive
                    ? 'bg-emerald-900 text-white'
                    : 'text-slate-700 hover:bg-emerald-50 dark:text-slate-200 dark:hover:bg-emerald-900'
                }`
              }
            >
              {section.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-emerald-100 bg-[#f7f4ec]/95 px-4 py-3 backdrop-blur dark:border-emerald-900 dark:bg-emerald-950/95">
          <div className="mx-auto flex max-w-5xl items-center justify-between">
            <span className="rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
              بيانات تجريبية
            </span>
            <button
              type="button"
              onClick={() => setDark((value) => !value)}
              className="min-h-11 rounded-xl border border-emerald-200 px-3 text-sm font-semibold text-emerald-900 dark:border-emerald-700 dark:text-amber-100"
              aria-label="تبديل الوضع الليلي"
            >
              {dark ? 'نهاري' : 'ليلي'}
            </button>
          </div>
        </header>

        <Routes>
          <Route path="/" element={<Home store={store} />} />
          <Route path="/products" element={<ProductsScreen store={store} />} />
          <Route path="/sale" element={<QuickSaleScreen store={store} />} />
          <Route path="/purchases" element={<PurchasesScreen store={store} />} />
          <Route path="/inventory" element={<InventoryScreen store={store} />} />
          <Route path="/customers" element={<DebtScreen store={store} />} />
          <Route path="/cash" element={<CashScreen store={store} />} />
          <Route path="/expenses" element={<CashScreen store={store} />} />
          <Route path="/returns" element={<ReturnsScreen store={store} />} />
          <Route path="/reports" element={<ReportsScreen store={store} />} />
          <Route path="/settings" element={<SettingsScreen store={store} onStoreChange={(next) => {
            localStorage.setItem('active-store-id', next.id)
            setStore(next)
          }} />} />
          {sections.slice(1).filter((section) => !['/products', '/sale', '/purchases', '/inventory', '/customers', '/cash', '/expenses', '/returns', '/reports', '/settings'].includes(section.to)).map((section) => (
            <Route key={section.to} path={section.to} element={<Placeholder title={section.label} />} />
          ))}
        </Routes>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-emerald-100 bg-white px-1 py-1 md:hidden dark:border-emerald-900 dark:bg-emerald-950">
        {sections.slice(0, 5).map((section) => (
          <NavLink
            key={section.to}
            to={section.to}
            end={section.to === '/'}
            className={({ isActive }) =>
              `flex min-h-14 flex-col items-center justify-center rounded-xl text-[11px] ${
                isActive ? 'bg-emerald-900 text-white' : 'text-slate-600 dark:text-slate-300'
              }`
            }
          >
            {section.short}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

export default App
