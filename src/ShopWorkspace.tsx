import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { db } from './data/db'
import type { Store } from './domain/types'
const FirstRunWizard = lazy(() => import('./features/onboarding/FirstRunWizard').then((module) => ({ default: module.FirstRunWizard })))
const HomeDashboard = lazy(() => import('./features/home/HomeDashboard').then((module) => ({ default: module.HomeDashboard })))
const QuickSaleScreen = lazy(() => import('./features/sale/QuickSaleScreen').then((module) => ({ default: module.QuickSaleScreen })))
const ProductsScreen = lazy(() => import('./features/products/ProductsScreen').then((module) => ({ default: module.ProductsScreen })))
const PurchasesScreen = lazy(() => import('./features/purchases/PurchasesScreen').then((module) => ({ default: module.PurchasesScreen })))
const InventoryScreen = lazy(() => import('./features/inventory/InventoryScreen').then((module) => ({ default: module.InventoryScreen })))
const DebtScreen = lazy(() => import('./features/debt/DebtScreen').then((module) => ({ default: module.DebtScreen })))
const CashScreen = lazy(() => import('./features/cash/CashScreen').then((module) => ({ default: module.CashScreen })))
const ReturnsScreen = lazy(() => import('./features/returns/ReturnsScreen').then((module) => ({ default: module.ReturnsScreen })))
const ReportsScreen = lazy(() => import('./features/reports/ReportsScreen').then((module) => ({ default: module.ReportsScreen })))
const SettingsScreen = lazy(() => import('./features/settings/SettingsScreen').then((module) => ({ default: module.SettingsScreen })))

const ACTIVE_STORE_KEY = 'daftar-al-mahall-active-store-v1'

const navigation = [
  { to: '/', label: 'الرئيسية', short: 'الرئيسية', icon: '⌂' },
  { to: '/pos', label: 'البيع السريع', short: 'بيع', icon: '▣' },
  { to: '/products', label: 'المنتجات', short: 'منتجات', icon: '▤' },
  { to: '/purchases', label: 'المشتريات', short: 'شراء', icon: '＋' },
  { to: '/inventory', label: 'المخزون والجرد', short: 'مخزون', icon: '▦' },
  { to: '/debts', label: 'الديون', short: 'ديون', icon: '◷' },
  { to: '/cash', label: 'الصندوق والمصاريف', short: 'الصندوق', icon: 'ر.ي' },
  { to: '/returns', label: 'المرتجعات', short: 'مرتجعات', icon: '↶' },
  { to: '/reports', label: 'التقارير', short: 'تقارير', icon: '▥' },
  { to: '/settings', label: 'الإعدادات والنسخ الاحتياطي', short: 'إعدادات', icon: '⚙' },
]

function LoadingWorkspace() {
  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-4 border-slate-200 border-t-emerald-800" />
        <p className="font-bold text-slate-800">نجهّز مساحة المحل...</p>
        <p className="mt-1 text-sm text-slate-500">نحمّل بياناتك المحفوظة على هذا الجهاز</p>
      </div>
    </div>
  )
}

function WorkspaceError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md rounded-3xl border border-red-100 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-extrabold text-red-800">تعذّر فتح بيانات المحل</h1>
        <p className="mt-3 text-sm leading-7 text-slate-600">{message}</p>
        <button type="button" onClick={retry} className="mt-5 min-h-12 rounded-xl bg-slate-900 px-6 font-bold text-white">إعادة المحاولة</button>
      </div>
    </div>
  )
}

export default function ShopWorkspace() {
  const [store, setStore] = useState<Store | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const location = useLocation()

  async function loadStore() {
    setLoading(true)
    setError('')
    try {
      const stores = (await db.stores.toArray()).filter((item) => item.onboardingCompleted === true)
      const preferredId = localStorage.getItem(ACTIVE_STORE_KEY)
      const active = stores.find((item) => item.id === preferredId) ?? stores[0] ?? null
      setStore(active)
      if (active) localStorage.setItem(ACTIVE_STORE_KEY, active.id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذّر قراءة قاعدة البيانات المحلية')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadStore() }, [])

  useEffect(() => { setMoreOpen(false) }, [location.pathname])

  const activeNavigation = useMemo(
    () => navigation.find((item) => location.pathname === item.to) ?? navigation[0],
    [location.pathname],
  )

  if (loading) return <LoadingWorkspace />
  if (error) return <WorkspaceError message={error} retry={() => void loadStore()} />
  if (!store) {
    return (
      <div dir="rtl" className="min-h-screen bg-slate-50">
        <div className="mx-auto max-w-3xl px-4 pt-8 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-100 bg-white px-4 py-2 text-sm font-bold text-emerald-900 shadow-sm">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
            دفتر المحل الذكي
          </div>
          <h1 className="mt-5 text-2xl font-black text-slate-900">لنجهّز محلك بطريقة صحيحة</h1>
          <p className="mt-2 text-sm leading-7 text-slate-600">خطوات بسيطة لإضافة بيانات المحل ورصيد الصندوق والمخزون والديون الافتتاحية.</p>
        </div>
        <Suspense fallback={<LoadingWorkspace />}><FirstRunWizard onComplete={(created) => {
          setStore(created)
          localStorage.setItem(ACTIVE_STORE_KEY, created.id)
        }} /></Suspense>
      </div>
    )
  }

  return (
    <div dir="rtl" className="min-h-screen bg-[#f4f7f8] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex min-h-[68px] max-w-[1600px] items-center justify-between gap-3 px-3 sm:px-5 lg:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <NavLink to="/" aria-label="الصفحة الرئيسية" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#12334d] text-lg font-black text-white">د</NavLink>
            <div className="min-w-0">
              <p className="truncate text-sm font-black text-[#12334d] sm:text-base">دفتر المحل الذكي</p>
              <p className="truncate text-xs text-slate-500">{store.name} · {activeNavigation.label}</p>
            </div>
          </div>
          <div className="hidden items-center gap-2 rounded-full border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 sm:flex">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
            بيانات المحل على هذا الجهاز
          </div>
          <NavLink to="/settings" className="flex min-h-10 shrink-0 items-center rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">الإعدادات</NavLink>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1600px]">
        <aside className="sticky top-[68px] hidden h-[calc(100vh-68px)] w-60 shrink-0 flex-col border-l border-slate-200 bg-white p-3 lg:flex">
          <p className="px-3 pb-3 pt-2 text-[11px] font-bold tracking-wide text-slate-400">القائمة الرئيسية</p>
          <nav className="space-y-1">
            {navigation.map((item) => (
              <NavLink key={item.to} to={item.to} className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-bold transition ${isActive ? 'bg-[#12334d] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/5 text-xs">{item.icon}</span>
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto rounded-2xl bg-slate-50 p-3">
            <p className="text-xs font-bold text-slate-700">ر.ي · الريال اليمني</p>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">سجّل عملياتك أولاً، وراجع ملخص المحل من التقارير.</p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 pb-24 lg:pb-8">
          <Suspense fallback={<LoadingWorkspace />}>
          <Routes>
            <Route path="/" element={<HomeDashboard store={store} />} />
            <Route path="/pos" element={<QuickSaleScreen store={store} />} />
            <Route path="/products" element={<ProductsScreen store={store} />} />
            <Route path="/purchases" element={<PurchasesScreen store={store} />} />
            <Route path="/inventory" element={<InventoryScreen store={store} />} />
            <Route path="/debts" element={<DebtScreen store={store} />} />
            <Route path="/cash" element={<CashScreen store={store} />} />
            <Route path="/returns" element={<ReturnsScreen store={store} />} />
            <Route path="/reports" element={<ReportsScreen store={store} />} />
            <Route path="/settings" element={<SettingsScreen store={store} onStoreChange={(next) => {
              setStore(next)
              localStorage.setItem(ACTIVE_STORE_KEY, next.id)
            }} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 px-2 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 backdrop-blur lg:hidden">
        <div className="mx-auto grid max-w-xl grid-cols-5 gap-1">
          {navigation.slice(0, 4).map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => `flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-[10px] font-extrabold ${isActive ? 'bg-[#12334d] text-white' : 'text-slate-500'}`}>
              <span className="text-base leading-none">{item.icon}</span>
              {item.short}
            </NavLink>
          ))}
          <button type="button" onClick={() => setMoreOpen((value) => !value)} aria-expanded={moreOpen} className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-[10px] font-extrabold ${moreOpen || navigation.slice(4).some((item) => item.to === location.pathname) ? 'bg-[#12334d] text-white' : 'text-slate-500'}`}>
            <span className="text-base leading-none">•••</span>
            المزيد
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/30 lg:hidden" onClick={() => setMoreOpen(false)}>
          <section className="absolute inset-x-3 bottom-20 rounded-3xl border border-slate-200 bg-white p-3 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between px-2">
              <h2 className="font-black text-slate-900">بقية أقسام المحل</h2>
              <button type="button" onClick={() => setMoreOpen(false)} className="min-h-9 rounded-lg px-3 text-sm font-bold text-slate-500">إغلاق</button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {navigation.slice(4).map((item) => (
                <NavLink key={item.to} to={item.to} className={({ isActive }) => `flex min-h-12 items-center gap-2 rounded-xl border px-3 text-sm font-bold ${isActive ? 'border-[#12334d] bg-[#12334d] text-white' : 'border-slate-200 text-slate-700'}`}>
                  <span>{item.icon}</span>{item.label}
                </NavLink>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
