import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeft, ChevronDown, CircleDollarSign, ChevronLeft,
  HandCoins, Package, ShoppingCart, TrendingUp, Wallet, BookOpen, RotateCcw, Truck, ChefHat, Boxes, ClipboardList, Menu,
} from 'lucide-react'
import { db } from '../../data/db'
import { buildStoreReport } from '../../domain/reports'
import { formatMoney } from '../../domain/money'
import type { Store } from '../../domain/types'
import { canOpenWorkspaceRoute } from '../../domain/workspacePermissions'
import { buildInventorySummary } from '../inventory/inventorySummary'
import './dailyGateway.css'

interface Props { store: Store }
interface DashboardData {
  sales: number
  profit: number
  profitAvailable: boolean
  cash: number
  customerDebt: number
  supplierDebt: number
  productCount: number
  lowStock: number
  topProduct: string
}

const emptyData: DashboardData = {
  sales: 0, profit: 0, profitAvailable: false, cash: 0, customerDebt: 0, supplierDebt: 0,
  productCount: 0, lowStock: 0, topProduct: '',
}

function dailyActions(store: Store) {
  const restaurant = store.activity === 'restaurant'
  return [
    { id: 'sale', route: '/pos', to: '/pos', title: restaurant ? 'سجّل طلباً' : 'سجّل بيعاً', detail: restaurant ? 'اختر الطعام وابدأ طلباً جديداً' : 'ابدأ فاتورة بيع جديدة', icon: restaurant ? ClipboardList : ShoppingCart },
    ...(!restaurant ? [{ id: 'credit', route: '/pos', to: '/pos?payment=credit', title: 'سجّل بيعاً آجلاً', detail: 'أضف قيمة البيع على حساب العميل', icon: BookOpen }] : [
      { id: 'kitchen', route: '/pos', to: '/pos?view=kitchen', title: 'تابع المطبخ', detail: 'راجع الطلبات المفتوحة وحالتها', icon: ChefHat },
      ...((store.role === 'owner' || store.role === 'manager') ? [{ id: 'menu', route: '/pos', to: '/pos?view=menu', title: 'أدر قائمة الطعام', detail: 'الأطباق والحصص والإضافات', icon: Menu }] : []),
    ]),
    { id: 'collect', route: '/debts', to: '/debts#collect-payment', title: 'حصّل ديناً', detail: 'سجّل مبلغاً استلمته من عميل', icon: HandCoins },
    { id: 'expense', route: '/cash', to: '/cash#record-expense', title: 'سجّل مصروفاً', detail: 'أدخل مبلغاً خرج من الصندوق', icon: Wallet },
    { id: 'purchase', route: '/purchases', to: '/purchases#purchase-items', title: 'سجّل شراءً', detail: 'أدخل فاتورة توريد جديدة', icon: Truck },
    { id: 'return', route: '/returns', to: '/returns#record-return', title: 'سجّل مرتجعاً', detail: 'اختر الفاتورة والصنف المرتجع', icon: RotateCcw },
    { id: 'products', route: '/products', to: '/products', title: restaurant ? 'أدر المكونات' : 'أدر الأصناف', detail: restaurant ? 'مكونات ومستلزمات المطعم' : 'أضف الأصناف وعدّل أسعارها', icon: Package },
    { id: 'stock', route: '/inventory', to: '/inventory', title: 'راجع المخزون', detail: 'الكميات والنواقص والجرد', icon: Boxes },
  ].filter(action => canOpenWorkspaceRoute(store.role, action.route))
}

// The same real links and icon renderer serve both task groups.
function DailyActionList({ actions }: { actions: ReturnType<typeof dailyActions> }) {
  return (
    <ul className="daily-gateway-list" data-primary={actions.some(action => action.id === 'sale') || undefined}>
      {actions.map((action) => {
        const Icon = action.icon
        return (
          <li key={action.id} className={action.id === 'sale' ? 'daily-gateway-primary-row' : 'daily-gateway-row'}>
            <NavLink to={action.to} className={`daily-gateway-card ${action.id === 'sale' ? 'daily-gateway-card--primary' : ''}`}>
              <span className="ui-depth-icon daily-gateway-icon" data-kind={action.id} aria-hidden="true"><Icon /></span>
              <span className="daily-gateway-copy">
                <span className="daily-gateway-title">{action.title}</span>
                <span className="daily-gateway-description">{action.detail}</span>
              </span>
              {action.id === 'sale' ? <ArrowLeft className="daily-gateway-arrow" size={21} aria-hidden="true" /> : <ChevronLeft className="daily-gateway-arrow" size={18} aria-hidden="true" />}
            </NavLink>
          </li>
        )
      })}
    </ul>
  )
}

export function HomeDashboard({ store }: Props) {
  const restaurant = store.activity === 'restaurant'
  const actions = dailyActions(store)
  const dailyWork = actions.filter(action => ['sale', 'credit', 'kitchen', 'collect', 'expense'].includes(action.id))
  const managementWork = actions.filter(action => !dailyWork.includes(action))
  const canViewSummary = canOpenWorkspaceRoute(store.role, '/reports')
  const [data, setData] = useState<DashboardData>(emptyData)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!canViewSummary) return
    let active = true
    setLoading(true)
    setData(emptyData)
    setError('')
    Promise.all([
      buildStoreReport(store.id, 'today'),
      db.transaction('r', [db.products, db.productVariants], async () => {
        const [products, variants] = await Promise.all([
          db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
          db.productVariants.where('storeId').equals(store.id).toArray(),
        ])
        return { productCount: products.length, lowStock: buildInventorySummary(products, variants).lowStockProductCount }
      }),
    ]).then(([report, inventory]) => {
      if (!active) return
      setData({
        sales: report.sales,
        profit: report.profit,
        profitAvailable: report.profitAvailable,
        cash: report.cashBalance,
        customerDebt: report.currentCustomerDebt,
        supplierDebt: report.currentSupplierDebt,
        productCount: inventory.productCount,
        lowStock: inventory.lowStock,
        topProduct: report.productQuantities[0]?.name ?? '',
      })
      setError('')
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذر تحميل ملخص المحل')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [store.id, reloadKey, canViewSummary])

  const cards = [
    { label: 'مبيعات اليوم', value: formatMoney(data.sales), hint: 'صافي المبيعات بعد المرتجعات', icon: ShoppingCart, accent: 'border-r-[#0F766E]' },
    { label: 'الربح التقديري اليوم', value: data.profitAvailable ? formatMoney(data.profit) : 'غير متاح', hint: data.profitAvailable ? 'تقدير حسب التكاليف المسجلة' : 'لا يتوفر تقدير موثوق للتكاليف في هذه الفترة', icon: TrendingUp, accent: 'border-r-emerald-600' },
    { label: 'رصيد الصندوق الحالي', value: formatMoney(data.cash), hint: 'الرصيد المسجل في الصندوق', icon: Wallet, accent: 'border-r-[#0f2a47]' },
    { label: 'ديون العملاء', value: formatMoney(data.customerDebt), hint: 'مبالغ لم تُحصّل بعد', icon: HandCoins, accent: 'border-r-amber-500' },
    { label: 'مستحقات الموردين', value: formatMoney(data.supplierDebt), hint: 'مبالغ متبقية للموردين', icon: CircleDollarSign, accent: 'border-r-slate-400' },
    { label: 'أصناف تحتاج متابعة', value: String(data.lowStock), hint: `من أصل ${data.productCount} صنف نشط`, icon: Package, accent: data.lowStock > 0 ? 'border-r-amber-500' : 'border-r-emerald-600' },
  ]

  return (
    <div dir="rtl" className="dashboard-page mx-auto w-full max-w-[1380px] px-3 py-5 sm:px-5 md:px-8 md:py-7">
      <header className="flex min-w-0 items-center justify-between gap-3 pb-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[var(--ds-muted)]">أهلاً بك</p>
          <h1 className="mt-1 break-words text-lg font-black text-[var(--ds-ink)] sm:text-xl">{store.name}</h1>
        </div>
        <span className="shrink-0 rounded-full border border-[var(--ds-line)] bg-[var(--ds-surface)] px-3 py-1 text-xs font-bold text-[var(--ds-muted)]">{restaurant ? 'المطعم' : 'المحل'}</span>
      </header>
      <section className="daily-gateway" aria-labelledby="work-shortcuts-title">
        <div className="daily-gateway-heading"><h2 id="work-shortcuts-title">العمل اليومي</h2><p>البيع والتحصيل وحركة الصندوق</p></div>
        <DailyActionList actions={dailyWork} />
      </section>
      {canViewSummary && !restaurant && !loading && !error && data.productCount === 0 && (
        <section className="mt-4 rounded-2xl border border-[var(--warning)] bg-[var(--ds-surface)] p-4" aria-labelledby="first-steps-title">
          <h2 id="first-steps-title" className="font-extrabold text-[var(--ds-ink)]">محلك جديد؟ ابدأ بتجهيزه</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--ds-muted)]">من قسم إدارة المحل أدر الأصناف أولاً، ثم سجّل شراء البضاعة عند الحاجة، وبعدها ابدأ البيع.</p>
        </section>
      )}

      {canViewSummary && <section className="mt-6" aria-labelledby="today-summary-title" aria-busy={loading}>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="today-summary-title" className="text-lg font-black text-[var(--ds-ink)]">ملخص حركة اليوم</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--ds-muted)]">المبيعات والأرصدة الحالية من عملياتك المسجلة</p>
          </div>
        </div>

        {loading ? (
          <div className="home-summary-panel" role="status" aria-label="جارٍ تحميل ملخص المحل">
            <span className="sr-only">جارٍ تحميل ملخص المحل</span>
            {cards.filter((card) => ['مبيعات اليوم', 'رصيد الصندوق الحالي', 'أصناف تحتاج متابعة'].includes(card.label)).map((card) => <div key={card.label} aria-hidden="true" className="home-summary-placeholder" />)}
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-[var(--danger)] bg-[var(--ds-surface)] p-5" role="alert">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 shrink-0 text-[var(--danger)]" size={20} aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-bold text-[var(--danger)]">لم نتمكن من تحميل ملخص المحل</p>
                <p className="mt-1 break-words text-sm leading-6 text-[var(--ds-muted)]">{error}</p>
                <button type="button" onClick={() => setReloadKey((value) => value + 1)} className="ui-button ui-button-primary mt-3 text-sm">إعادة تحميل الملخص</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="home-summary-panel">
              {cards.filter((card) => ['مبيعات اليوم', 'رصيد الصندوق الحالي', 'أصناف تحتاج متابعة'].includes(card.label)).map((card) => {
                const Icon = card.icon
                const isAttention = card.label === 'أصناف تحتاج متابعة' && data.lowStock > 0
                return (
                  <article key={card.label} className="home-summary-row" data-attention={isAttention || undefined}>
                    <div className="home-summary-label">
                      <span className="home-summary-icon"><Icon size={19} aria-hidden="true" /></span>
                      <div className="min-w-0"><p className="home-summary-title">{card.label}</p><p className="home-summary-hint">{card.hint}</p></div>
                    </div>
                    <p className="home-summary-value tabular-nums">{card.value}</p>
                    {card.label === 'أصناف تحتاج متابعة' && data.lowStock > 0 && (
                      <NavLink to="/inventory?stock=low" className="home-summary-link">مراجعة النواقص <ChevronLeft size={16} aria-hidden="true" /></NavLink>
                    )}
                  </article>
                )
              })}
            </div>
            <details className="dashboard-advanced-details group ui-surface rounded-2xl">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-bold text-[var(--ds-ink)] transition hover:bg-[var(--control-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--control-focus)]">
                <span>تفاصيل إضافية لمن يحتاجها</span>
                <ChevronDown size={18} className="dashboard-details-chevron shrink-0 text-slate-400 group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="grid gap-3 border-t border-[var(--ds-line)] p-3 sm:grid-cols-3">
                {cards.filter((card) => ['الربح التقديري اليوم', 'ديون العملاء', 'مستحقات الموردين'].includes(card.label)).map((card) => {
                  const Icon = card.icon
                  return (
                    <article key={card.label} className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-4">
                      <div className="flex items-center gap-2">
                        <Icon size={17} aria-hidden="true" className="shrink-0 text-[var(--control-focus)]" />
                        <p className="text-xs font-bold leading-5 text-slate-600 dark:text-slate-300">{card.label}</p>
                      </div>
                      <p className="mt-2 break-words text-lg font-black tabular-nums text-[var(--ds-ink)]">{card.value}</p>
                      <p className="mt-1 text-xs leading-5 text-[var(--ds-muted)]">{card.hint}</p>
                    </article>
                  )
                })}
                {!restaurant && data.topProduct && (
                  <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-4 sm:col-span-3">
                    <p className="text-xs font-bold text-slate-500 dark:text-slate-400">الصنف الأكثر حركة اليوم</p>
                    <p className="mt-1 break-words text-sm font-extrabold text-[var(--ds-ink)]">{data.topProduct}</p>
                  </div>
                )}
                <div className="grid gap-2 sm:col-span-3">
                  <NavLink to="/reports" className="ui-button ui-button-secondary text-xs">
                    فتح التقارير التفصيلية <ArrowLeft size={15} aria-hidden="true" />
                  </NavLink>
                </div>
              </div>
            </details>
          </div>
        )}
      </section>}

      {managementWork.length > 0 && <section className="daily-gateway mt-6" aria-labelledby="management-shortcuts-title">
        <div className="daily-gateway-heading"><h2 id="management-shortcuts-title">إدارة المحل</h2><p>{restaurant ? 'قائمة الطعام والمكونات والتوريد' : 'الأصناف والمخزون والتوريد والمرتجعات'}</p></div>
        <DailyActionList actions={managementWork} />
      </section>}

      {canViewSummary && !loading && !error && data.productCount > 0 && data.sales === 0 && (
        <p className="mt-4 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface)] px-4 py-3 text-sm leading-6 text-[var(--ds-muted)]" role="status">
          لم تُسجّل مبيعات صافية اليوم بعد. يمكنك البدء من العملية الأولى أعلاه.
        </p>
      )}


    </div>
  )
}
