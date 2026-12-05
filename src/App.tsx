import { useEffect, useState } from 'react'
import { Link, Route, Routes } from 'react-router-dom'
import { db } from './data/db'
import { buildStoreReport } from './domain/reports'
import type { Product, Store } from './domain/types'
import { FirstRunWizard } from './features/onboarding/FirstRunWizard'
import { ProductsScreen } from './features/products/ProductsScreen'
import { QuickSaleScreen } from './features/sale/QuickSaleScreen'
import { PurchasesScreen } from './features/purchases/PurchasesScreen'
import { InventoryScreen } from './features/inventory/InventoryScreen'
import { DebtScreen } from './features/debt/DebtScreen'
import { CashScreen } from './features/cash/CashScreen'
import { ReturnsScreen } from './features/returns/ReturnsScreen'
import { ReportsScreen } from './features/reports/ReportsScreen'
import { SettingsScreen } from './features/settings/SettingsScreen'
import { AppShell, type SectionLink } from './components/AppShell'
import { PageHeading, PrimaryButton, Surface } from './components/ui'

const sections: SectionLink[] = [
  { to: '/', label: 'الرئيسية', short: 'الرئيسية', icon: 'ر' },
  { to: '/sale', label: 'البيع السريع', short: 'البيع', icon: 'ب' },
  { to: '/products', label: 'المنتجات', short: 'المنتجات', icon: 'م' },
  { to: '/inventory', label: 'المخزون والجرد', short: 'المخزون', icon: 'خ' },
  { to: '/purchases', label: 'المشتريات والموردون', short: 'المشتريات', icon: 'ش' },
  { to: '/customers', label: 'العملاء والديون', short: 'العملاء', icon: 'ع' },
  { to: '/expenses', label: 'المصروفات والسحوبات', short: 'المصروفات', icon: 'ص' },
  { to: '/cash', label: 'الصندوق', short: 'الصندوق', icon: 'ن' },
  { to: '/returns', label: 'المرتجعات', short: 'المرتجعات', icon: 'ت' },
  { to: '/reports', label: 'التقارير', short: 'التقارير', icon: 'ح' },
  { to: '/settings', label: 'الإعدادات', short: 'الإعدادات', icon: 'إ' },
]

interface TodaySummary {
  sales: number
  cashIn: number
  expenses: number
  profit: number
  customerDebt: number
}

function formatYemeni(value: number): string {
  return `${new Intl.NumberFormat('ar-YE', { maximumFractionDigits: 0 }).format(value)} ريال`
}

function Home({ store }: { store: Store }) {
  const [summary, setSummary] = useState<TodaySummary>({
    sales: 0,
    cashIn: 0,
    expenses: 0,
    profit: 0,
    customerDebt: 0,
  })
  const [loading, setLoading] = useState(true)
  const [lowStock, setLowStock] = useState<Product[]>([])

  useEffect(() => {
    let active = true
    setLoading(true)
    Promise.all([
      buildStoreReport(store.id, 'today'),
      db.products.where('storeId').equals(store.id).filter((product) => !product.archived).toArray(),
    ]).then(([report, products]) => {
      if (!active) return
      setSummary({
        sales: report.sales,
        cashIn: report.cashIn,
        expenses: report.expenses,
        profit: report.profit,
        customerDebt: report.customerDebt,
      })
      setLowStock(
        products
          .filter((product) => product.quantity <= product.reorderLevel)
          .slice(0, 4),
      )
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
    }
  }, [store.id])

  const cards: Array<{
    label: string
    value: string
    hint: string
    tone: 'green' | 'gold' | 'blue' | 'ink'
  }> = [
    { label: 'مبيعات اليوم', value: formatYemeni(summary.sales), hint: 'بعد المرتجعات', tone: 'green' },
    { label: 'دخل الصندوق', value: formatYemeni(summary.cashIn), hint: 'نقداً وتسديدات', tone: 'gold' },
    { label: 'المصروفات', value: formatYemeni(summary.expenses), hint: 'لا تشمل السحوبات', tone: 'blue' },
    { label: 'صافي الربح', value: formatYemeni(summary.profit), hint: 'بعد التكلفة والمصروفات', tone: 'ink' },
  ]

  const toneClasses = {
    green: 'border-emerald-800/10 bg-emerald-900 text-white',
    gold: 'border-amber-500/20 bg-amber-50 text-amber-950 dark:bg-amber-300/[0.08] dark:text-amber-100',
    blue: 'border-sky-700/10 bg-sky-50 text-sky-950 dark:bg-sky-300/[0.06] dark:text-sky-100',
    ink: 'border-slate-900/10 bg-[#17352a] text-white',
  }

  return (
    <main className="px-4 py-6 pb-28 md:px-8 md:py-8 md:pb-10">
      <PageHeading
        eyebrow="ملخص نهاية اليوم"
        title={`أهلاً بك في ${store.name}`}
        action={
          <Link to="/sale" className="hidden md:block">
            <PrimaryButton>بيع سريع</PrimaryButton>
          </Link>
        }
      />

      {loading ? (
        <Surface className="mb-5 grid min-h-44 place-items-center p-6 text-sm font-bold text-slate-500">
          جارٍ حساب ملخص اليوم...
        </Surface>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map((card) => (
              <article
                key={card.label}
                className={`relative min-h-36 overflow-hidden rounded-[26px] border p-5 shadow-[0_10px_28px_rgba(6,78,59,0.07)] ${toneClasses[card.tone]}`}
              >
                <div className="absolute -left-8 -top-10 size-28 rounded-full border border-current opacity-[0.07]" />
                <p className="relative text-sm font-bold opacity-75">{card.label}</p>
                <p className="relative mt-4 text-[25px] leading-tight font-black tabular-nums">
                  {card.value}
                </p>
                <p className="relative mt-3 text-xs font-bold opacity-60">{card.hint}</p>
              </article>
            ))}
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-[1.5fr_1fr]">
            <Surface className="p-5 md:p-6">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-amber-700 dark:text-amber-300">إجراء سريع</p>
                  <h2 className="mt-1 text-xl font-black text-emerald-950 dark:text-white">ابدأ المهمة المطلوبة</h2>
                </div>
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-3">
                <Link to="/sale" className="group min-h-28 rounded-[22px] border border-emerald-900/10 bg-emerald-50 p-4 transition active:scale-[0.98] dark:border-white/10 dark:bg-emerald-900/30">
                  <span className="grid size-10 place-items-center rounded-2xl bg-emerald-900 text-sm font-black text-white">ب</span>
                  <p className="mt-4 font-black text-emerald-950 dark:text-white">بيع الآن</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">فتح شاشة السلة</p>
                </Link>
                <Link to="/purchases" className="group min-h-28 rounded-[22px] border border-amber-700/10 bg-amber-50 p-4 transition active:scale-[0.98] dark:border-amber-300/10 dark:bg-amber-300/[0.05]">
                  <span className="grid size-10 place-items-center rounded-2xl bg-amber-700 text-sm font-black text-white">ش</span>
                  <p className="mt-4 font-black text-emerald-950 dark:text-white">شراء بضاعة</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">إضافة كمية للمخزون</p>
                </Link>
                <Link to="/customers" className="group min-h-28 rounded-[22px] border border-sky-700/10 bg-sky-50 p-4 transition active:scale-[0.98] dark:border-sky-300/10 dark:bg-sky-300/[0.05]">
                  <span className="grid size-10 place-items-center rounded-2xl bg-sky-800 text-sm font-black text-white">د</span>
                  <p className="mt-4 font-black text-emerald-950 dark:text-white">تسديد دين</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">عميل أو مورد</p>
                </Link>
              </div>
            </Surface>

            <Surface className="p-5 md:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-amber-700 dark:text-amber-300">تنبيهات</p>
                  <h2 className="mt-1 text-xl font-black text-emerald-950 dark:text-white">يحتاج اهتمامك</h2>
                </div>
                <Link to="/inventory" className="min-h-12 rounded-xl px-3 leading-[48px] text-sm font-bold text-emerald-900 dark:text-emerald-300">
                  عرض الكل
                </Link>
              </div>

              <div className="mt-4 space-y-2">
                {lowStock.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-emerald-900/15 px-4 py-6 text-center text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
                    لا توجد أصناف منخفضة حاليًا
                  </div>
                ) : lowStock.map((product) => (
                  <Link
                    key={product.id}
                    to="/inventory"
                    className="flex min-h-16 items-center justify-between rounded-2xl border border-amber-700/10 bg-amber-50/70 px-4 dark:border-amber-300/10 dark:bg-amber-300/[0.05]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-emerald-950 dark:text-white">{product.name}</p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">المخزون {product.quantity}</p>
                    </div>
                    <span className="rounded-xl bg-amber-200/70 px-3 py-2 text-xs font-black text-amber-950">ناقص</span>
                  </Link>
                ))}
              </div>
            </Surface>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3">
            <Surface className="p-4">
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">ديون الزبائن</p>
              <p className="mt-2 text-lg font-black text-emerald-950 tabular-nums dark:text-white">
                {formatYemeni(summary.customerDebt)}
              </p>
            </Surface>
            <Surface className="p-4">
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">مصاريف اليوم</p>
              <p className="mt-2 text-lg font-black text-emerald-950 tabular-nums dark:text-white">
                {formatYemeni(summary.expenses)}
              </p>
            </Surface>
            <Surface className="col-span-2 p-4 md:col-span-1">
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">حالة التقرير</p>
              <p className="mt-2 text-lg font-black text-emerald-950 dark:text-white">جاهز للمراجعة</p>
            </Surface>
          </div>
        </>
      )}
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
    return (
      <main className="grid min-h-screen place-items-center bg-[#f4f0e6] px-4 dark:bg-[#071711]">
        <div className="text-center">
          <div className="mx-auto size-12 animate-pulse rounded-2xl bg-emerald-900" />
          <p className="mt-4 text-sm font-bold text-emerald-950 dark:text-amber-50">جارٍ فتح دفتر المحل...</p>
        </div>
      </main>
    )
  }

  if (!store) {
    return <FirstRunWizard onComplete={setStore} />
  }

  return (
    <AppShell
      store={store}
      dark={dark}
      onToggleDark={() => setDark((value) => !value)}
      sections={sections}
    >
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
      </Routes>
    </AppShell>
  )
}

export default App
