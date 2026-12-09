import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeft, BarChart3, Boxes, CalendarDays, CheckCircle2, CircleDollarSign,
  HandCoins, Package, Plus, RefreshCw, ShoppingCart, TrendingUp, Wallet,
} from 'lucide-react'
import { db } from '../../data/db'
import { buildStoreReport } from '../../domain/reports'
import { formatMoney } from '../../domain/money'
import type { Store } from '../../domain/types'

interface Props { store: Store }
interface DashboardData {
  sales: number
  profit: number
  unknownCostLineCount: number
  cash: number
  customerDebt: number
  supplierDebt: number
  productCount: number
  lowStock: number
  topProduct: string
  expiryAlerts: Array<{ id: string; productId: string; stockKey: string; variantId?: string; name: string; expiryDate: string; days: number; quantity: number; variantLabel?: string }>
}

const emptyData: DashboardData = {
  sales: 0, profit: 0, unknownCostLineCount: 0, cash: 0, customerDebt: 0, supplierDebt: 0,
  productCount: 0, lowStock: 0, topProduct: '', expiryAlerts: [],
}


function daysUntilExpiry(value?: string): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const expiry = new Date(`${value}T00:00:00Z`)
  if (!Number.isFinite(expiry.getTime()) || expiry.toISOString().slice(0, 10) !== value) return null
  const today = new Date()
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.ceil((expiry.getTime() - todayUtc) / 86_400_000)
}

const shortcuts = [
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
    Promise.all([
      buildStoreReport(store.id, 'today'),
      db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
      db.purchases.where('storeId').equals(store.id).toArray(),
      db.sales.where('storeId').equals(store.id).toArray(),
      db.saleReturns.where('storeId').equals(store.id).toArray(),
      db.purchaseReturns.where('storeId').equals(store.id).toArray(),
      db.productVariants.where('storeId').equals(store.id).toArray(),
      db.damages.where('storeId').equals(store.id).toArray(),
      db.stockCounts.where('storeId').equals(store.id).toArray(),
    ]).then(([report, products, purchases, sales, saleReturns, purchaseReturns, productVariants, damages, stockCounts]) => {
      if (!active) return
      setData({
        sales: report.sales,
        profit: report.profit,
        unknownCostLineCount: report.unknownCostLineCount,
        cash: report.cashBalance,
        customerDebt: report.currentCustomerDebt,
        supplierDebt: report.currentSupplierDebt,
        productCount: products.length,
        lowStock: products.filter((product) => product.quantity <= product.reorderLevel).length,
        topProduct: report.productQuantities[0]?.name ?? '',
        expiryAlerts: (() => {
          const sold = new Map<string, number>()
          const restored = new Map<string, number>()
          const returnedToSupplier = new Map<string, number>()
          const adjustmentUsed = new Map<string, number>()
          for (const sale of sales) {
            if (sale.status !== 'confirmed') continue
            for (const line of sale.lines) for (const allocation of line.lotAllocations ?? []) {
              sold.set(allocation.purchaseLineId, (sold.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
            }
          }
          for (const returned of saleReturns) for (const line of returned.lines) {
            for (const allocation of line.lotAllocations ?? []) {
              restored.set(allocation.purchaseLineId, (restored.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
            }
          }
          for (const returned of purchaseReturns) for (const line of returned.lines) {
            if (line.purchaseLineId) returnedToSupplier.set(line.purchaseLineId, (returnedToSupplier.get(line.purchaseLineId) ?? 0) + line.quantity)
          }
          for (const damage of damages) for (const allocation of damage.lotAllocations ?? []) {
            adjustmentUsed.set(allocation.purchaseLineId, (adjustmentUsed.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
          }
          for (const count of stockCounts) if (count.difference < 0) for (const allocation of count.lotAllocations ?? []) {
            adjustmentUsed.set(allocation.purchaseLineId, (adjustmentUsed.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
          }
          const productById = new Map(products.map((product) => [product.id, product]))
          const threshold = Math.min(365, Math.max(1, Number.isInteger(store.expiryAlertDays) ? store.expiryAlertDays! : 30))
          const alerts = purchases.flatMap((purchase) => purchase.status === 'confirmed'
            ? purchase.lines.flatMap((line) => {
              if (!line.lineId || !line.expiryDate) return []
              const product = productById.get(line.productId)
              if (!product) return []
              const quantity = line.quantity - (sold.get(line.lineId) ?? 0) + (restored.get(line.lineId) ?? 0) - (returnedToSupplier.get(line.lineId) ?? 0) - (adjustmentUsed.get(line.lineId) ?? 0)
              const days = daysUntilExpiry(line.expiryDate)
              if (!Number.isSafeInteger(quantity) || quantity <= 0 || days === null || days > threshold) return []
              return [{ id: line.lineId, productId: product.id, stockKey: line.variantId ?? product.id, variantId: line.variantId, name: product.name, expiryDate: line.expiryDate, days, quantity, variantLabel: line.variantLabelSnapshot }]
            })
            : [])
          const trackedProductIds = new Set(purchases.filter((purchase) => purchase.status === 'confirmed').flatMap((purchase) => purchase.lines.filter((line) => line.lineId && line.expiryDate).map((line) => line.productId)))
          for (const product of products) {
            if (trackedProductIds.has(product.id) || product.quantity <= 0) continue
            const days = daysUntilExpiry(product.attributes?.expiryDate)
            if (days !== null && days <= threshold) alerts.push({
              id: `legacy-${product.id}`, productId: product.id, stockKey: product.id, variantId: undefined,
              name: product.name, expiryDate: product.attributes?.expiryDate ?? '', days, quantity: product.quantity, variantLabel: undefined,
            })
          }
          alerts.sort((a, b) => a.days - b.days)
          const variantById = new Map(productVariants.map((variant) => [variant.id, variant]))
          const stockCaps = new Map<string, number>()
          return alerts.flatMap((alert) => {
            const physicalStock = alert.variantId
              ? variantById.get(alert.variantId)?.quantity ?? 0
              : products.find((product) => product.id === alert.productId)?.quantity ?? 0
            const remainingCap = stockCaps.get(alert.stockKey) ?? Math.max(0, physicalStock)
            const visibleQuantity = Math.min(alert.quantity, remainingCap)
            stockCaps.set(alert.stockKey, remainingCap - visibleQuantity)
            return visibleQuantity > 0 ? [{ ...alert, quantity: visibleQuantity }] : []
          })
        })(),
      })
      setError('')
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذر تحميل ملخص المحل')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [store.id, reloadKey])

  const todayLabel = new Intl.DateTimeFormat('ar-YE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())
  const expiredLots = data.expiryAlerts.filter((item) => item.days < 0)
  const soonToExpireLots = data.expiryAlerts.filter((item) => item.days >= 0)
  const attentionCount = data.lowStock + data.expiryAlerts.length + (data.customerDebt > 0 ? 1 : 0) + (data.supplierDebt > 0 ? 1 : 0)

  const cards = [
    { label: 'مبيعات اليوم', value: formatMoney(data.sales), hint: 'صافي المبيعات بعد المرتجعات', icon: ShoppingCart, accent: 'border-r-[#e8590c]' },
    { label: 'الربح التقديري اليوم', value: formatMoney(data.profit), hint: data.unknownCostLineCount > 0 ? 'توجد مبيعات بتكلفة غير مكتملة' : 'حسب التكاليف المسجلة والمرتجعات', icon: TrendingUp, accent: 'border-r-emerald-600' },
    { label: 'رصيد الصندوق الحالي', value: formatMoney(data.cash), hint: 'الرصيد المسجل في الصندوق', icon: Wallet, accent: 'border-r-[#0f2a47]' },
    { label: 'ديون العملاء', value: formatMoney(data.customerDebt), hint: 'مبالغ لم تُحصّل بعد', icon: HandCoins, accent: 'border-r-amber-500' },
    { label: 'مستحقات الموردين', value: formatMoney(data.supplierDebt), hint: 'مبالغ متبقية للموردين', icon: CircleDollarSign, accent: 'border-r-slate-400' },
    { label: 'أصناف تحتاج متابعة', value: String(data.lowStock), hint: `من أصل ${data.productCount} صنف نشط`, icon: Package, accent: data.lowStock > 0 ? 'border-r-amber-500' : 'border-r-emerald-600' },
  ]

  return (
    <div className="mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 md:py-7">
      <section className="dashboard-hero relative overflow-hidden rounded-[24px] p-5 text-white sm:p-7 lg:p-8" aria-labelledby="dashboard-title">
        <div className="pointer-events-none absolute -left-12 -top-16 h-56 w-56 rounded-full border-[28px] border-white/5" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-slate-100">
              <span className="h-2 w-2 rounded-full bg-[#8BD3C5]" /> لوحة متابعة المحل
            </p>
            <h1 id="dashboard-title" className="mt-3 text-[1.65rem] font-black leading-tight sm:text-3xl">{store.name}</h1>
            <p className="mt-2 max-w-xl text-sm leading-7 text-slate-200">كل ما يحتاج انتباهك في مكان واحد، لتنجز البيع وتتابع المحل دون البحث بين الأقسام.</p>
            <p className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-slate-300"><CalendarDays size={15} />{todayLabel}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:min-w-[190px]">
            <NavLink to="/pos" className="dashboard-primary-action inline-flex min-h-14 items-center justify-center gap-3 rounded-2xl bg-[#0B6B65] px-6 text-base font-extrabold text-white shadow-lg shadow-black/10 transition hover:bg-[#075B56] focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-white">
              <ShoppingCart size={21} /> ابدأ البيع الآن <ArrowLeft size={18} />
            </NavLink>
            <button type="button" onClick={() => setReloadKey((value) => value + 1)} disabled={loading} aria-label="تحديث بيانات لوحة المتابعة" className="dashboard-refresh inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-bold text-white transition hover:bg-white/15 disabled:cursor-wait disabled:opacity-60">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> {loading ? 'جارٍ تحديث البيانات' : 'تحديث الملخص'}
            </button>
          </div>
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
      {!loading && !error && (
        <section className="dashboard-attention mt-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="attention-title">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="attention-title" className="text-base font-black text-[#0f2238]">ما يحتاج انتباهك</h2>
              <p className="mt-1 text-xs text-slate-500">تنبيهات تشغيلية مستخرجة من سجلات المحل، وليست مهاماً افتراضية.</p>
            </div>
            {attentionCount > 0
              ? <span className="dashboard-attention-count rounded-full px-3 py-1 text-xs font-extrabold">{attentionCount} نقاط متابعة</span>
              : <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800"><CheckCircle2 size={14} /> لا توجد تنبيهات ظاهرة</span>}
          </div>
          {attentionCount === 0 ? (
            <p className="rounded-xl bg-slate-50 px-3 py-3 text-sm leading-6 text-slate-600">لا تظهر حالياً أصناف منخفضة المخزون أو دفعات قريبة الانتهاء أو أرصدة ديون قائمة في البيانات المحمّلة.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {expiredLots.length > 0 && (
                <NavLink to="/inventory" className="dashboard-alert dashboard-alert-danger flex min-h-[76px] items-center gap-3 rounded-xl border p-3">
                  <AlertTriangle size={20} className="shrink-0" />
                  <span className="min-w-0"><strong className="block text-sm">{expiredLots.length} دفعات منتهية</strong><span className="mt-1 block text-xs leading-5">تحقق من الكمية المتبقية قبل البيع</span></span>
                  <ArrowLeft size={16} className="mr-auto shrink-0" />
                </NavLink>
              )}
              {soonToExpireLots.length > 0 && (
                <NavLink to="/inventory" className="dashboard-alert dashboard-alert-warning flex min-h-[76px] items-center gap-3 rounded-xl border p-3">
                  <CalendarDays size={20} className="shrink-0" />
                  <span className="min-w-0"><strong className="block text-sm">{soonToExpireLots.length} دفعات تقترب من الانتهاء</strong><span className="mt-1 block text-xs leading-5">الأقرب: {soonToExpireLots[0].name}</span></span>
                  <ArrowLeft size={16} className="mr-auto shrink-0" />
                </NavLink>
              )}
              {data.lowStock > 0 && (
                <NavLink to="/inventory" className="dashboard-alert dashboard-alert-warning flex min-h-[76px] items-center gap-3 rounded-xl border p-3">
                  <Boxes size={20} className="shrink-0" />
                  <span className="min-w-0"><strong className="block text-sm">{data.lowStock} أصناف منخفضة المخزون</strong><span className="mt-1 block text-xs leading-5">راجع الكميات وحدود إعادة الطلب</span></span>
                  <ArrowLeft size={16} className="mr-auto shrink-0" />
                </NavLink>
              )}
              {data.customerDebt > 0 && (
                <NavLink to="/debts" className="dashboard-alert dashboard-alert-neutral flex min-h-[76px] items-center gap-3 rounded-xl border p-3">
                  <HandCoins size={20} className="shrink-0" />
                  <span className="min-w-0"><strong className="block text-sm">أرصدة عملاء قائمة</strong><span className="mt-1 block text-xs leading-5">{formatMoney(data.customerDebt)} لم تُحصّل بعد</span></span>
                  <ArrowLeft size={16} className="mr-auto shrink-0" />
                </NavLink>
              )}
              {data.supplierDebt > 0 && (
                <NavLink to="/debts" className="dashboard-alert dashboard-alert-neutral flex min-h-[76px] items-center gap-3 rounded-xl border p-3">
                  <CircleDollarSign size={20} className="shrink-0" />
                  <span className="min-w-0"><strong className="block text-sm">مستحقات موردين قائمة</strong><span className="mt-1 block text-xs leading-5">{formatMoney(data.supplierDebt)} متبقية للسداد</span></span>
                  <ArrowLeft size={16} className="mr-auto shrink-0" />
                </NavLink>
              )}
            </div>
          )}
        </section>
      )}

      <section className="mt-6" aria-labelledby="today-summary-title">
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
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
                    <article key={card.label} className="dashboard-metric min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)] sm:p-5">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-sm font-bold text-slate-600">{card.label}</p>
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-[#c94d0b]"><Icon size={19} /></span>
                      </div>
                      <p className="mt-3 break-words text-2xl font-black tabular-nums text-[#0f2238] sm:text-[1.75rem]">{card.value}</p>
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
                    <article key={card.label} className="dashboard-metric min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)]">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold leading-5 text-slate-600">{card.label}</p>
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-50 text-[#0f2a47]"><Icon size={18} /></span>
                      </div>
                      <p className="mt-3 break-words text-xl font-black tabular-nums text-[#0f2238]">{card.value}</p>
                      <p className="mt-1 text-[11px] leading-5 text-slate-500">{card.hint}</p>
                    </article>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {!loading && !error && data.unknownCostLineCount > 0 && (
        <section className="dashboard-data-quality mt-4 flex items-start gap-3 rounded-xl border p-4" role="status" aria-live="polite">
          <AlertTriangle size={19} className="mt-0.5 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-extrabold">تنبيه: رقم الربح يحتاج مراجعة</p>
            <p className="mt-1 text-xs leading-6">هناك {data.unknownCostLineCount} أسطر مبيعات لم تُعرف تكلفتها. لذلك قد لا يعكس الربح التقديري كامل الواقع؛ راجع تكاليف الأصناف قبل الاعتماد عليه.</p>
          </div>
          <NavLink to="/products" className="mr-auto inline-flex min-h-9 shrink-0 items-center rounded-lg border px-3 text-xs font-bold">مراجعة الأصناف</NavLink>
        </section>
      )}

      {!loading && !error && (data.lowStock > 0 || data.customerDebt > 0 || data.supplierDebt > 0 || data.expiryAlerts.length > 0) && (
        <section className="mt-6" aria-labelledby="follow-up-title">
          <h2 id="follow-up-title" className="mb-3 text-base font-black text-[#0f2238]">أمور تستحق المتابعة</h2>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {data.expiryAlerts.length > 0 && (
              <NavLink to="/inventory" className="flex min-h-16 items-center gap-3 rounded-2xl border border-red-200 bg-red-50/70 p-3 transition hover:bg-red-50">
                <AlertTriangle className="shrink-0 text-red-700" size={20} />
                <span className="min-w-0">
                  <strong className="block text-sm text-red-950">{data.expiryAlerts.length} تنبيه انتهاء صلاحية</strong>
                  <span className="text-xs text-red-800">{data.expiryAlerts[0].days < 0 ? `منتهي: ${data.expiryAlerts[0].name}` : `الأقرب انتهاءً: ${data.expiryAlerts[0].name}`}</span>
                </span>
                <ArrowLeft className="mr-auto shrink-0 text-red-700" size={16} />
              </NavLink>
            )}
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

      <section className="mt-6" aria-labelledby="work-shortcuts-title">
        <div className="mb-3">
          <h2 id="work-shortcuts-title" className="text-lg font-black text-[#0f2238]">ماذا تريد أن تنجز؟</h2>
          <p className="mt-1 text-xs text-slate-500">اختصارات مباشرة للمهام المتكررة</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {shortcuts.map((item) => {
            const Icon = item.icon
            return (
              <NavLink key={item.to} to={item.to} className="group flex min-h-24 items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_2px_10px_rgba(15,34,56,0.03)] transition hover:-translate-y-0.5 hover:border-[#0f2a47]/30 hover:shadow-md">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#f3f6f9] text-[#0f2a47] transition group-hover:bg-[#0f2a47] group-hover:text-white"><Icon size={20} /></span>
                <span className="min-w-0"><strong className="block text-sm text-slate-900">{item.title}</strong><span className="mt-1 block text-xs leading-5 text-slate-500">{item.detail}</span></span>
                <ArrowLeft className="mr-auto shrink-0 text-slate-300 transition group-hover:text-[#0f2a47]" size={17} />
              </NavLink>
            )
          })}
        </div>
      </section>

      {!loading && !error && data.topProduct && (
        <section className="mt-5 flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><TrendingUp size={19} /></span>
          <div className="min-w-0"><p className="text-xs font-bold text-slate-500">الأكثر حركة في المبيعات اليوم</p><p className="mt-1 truncate text-sm font-extrabold text-slate-900">{data.topProduct}</p></div>
        </section>
      )}
    </div>
  )
}
