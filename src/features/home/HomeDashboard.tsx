import { activityPresentation } from '../../components/activityPresentation'
import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { adenDateKey } from '../../domain/ledger'
import { useReportDetails } from '../../components/reportDetails'
import { Link, NavLink } from 'react-router-dom'
import { ArrowLeft, ChevronDown, CircleDollarSign, ChevronLeft, HandCoins, Package, ShoppingCart, TrendingUp, Wallet, CalendarDays } from 'lucide-react'
import { DayLedgerArt, OperationArt } from './DayArtwork'
import { db } from '../../data/db'
import { buildStoreReport } from '../../domain/reports'
import { formatMoney } from '../../domain/money'
import type { Store } from '../../domain/types'
import { canOpenWorkspaceRoute } from '../../domain/workspacePermissions'
import { dailyActions } from '../../components/workspaceNavigation'
import { buildInventorySummary } from '../inventory/inventorySummary'
import './dailyGateway.css'

const dayLabel = new Intl.DateTimeFormat('ar-YE', {
  timeZone: 'Asia/Aden', weekday: 'long', day: 'numeric', month: 'long',
})

interface Props { store: Store }
interface DashboardData {
  grossSales: number
  sales: number
  profit: number
  profitAvailable: boolean
  cash: number
  customerDebt: number
  supplierDebt: number
  productCount: number
  lowStock: number
  emptyStock: number
  topProduct: string
}

const emptyData: DashboardData = {
  grossSales: 0, sales: 0, profit: 0, profitAvailable: false, cash: 0, customerDebt: 0, supplierDebt: 0,
  productCount: 0, lowStock: 0, emptyStock: 0, topProduct: '',
}

export function HomeDashboard({ store }: Props) {
  const restaurant = store.activity === 'restaurant'
  const actions = dailyActions(store)
  const canViewSummary = canOpenWorkspaceRoute(store.role, '/reports')
  const [data, setData] = useState<DashboardData>(emptyData)
  const [isLoading, setLoading] = useState(true)
  const [loadedScope, setLoadedScope] = useState('')
  const [error, setError] = useState('')
  const [showHints, setShowHints] = useState(false)
  const [today, setToday] = useState(() => dayLabel.format(new Date()))
  const [reloadKey, setReloadKey] = useState(0)
  const [dayKey, setDayKey] = useState(adenDateKey)
  const [showAdvancedReports, setShowAdvancedReports] = useReportDetails(store.id)
  const scope = `${store.id}:${store.role}:${dayKey}:${reloadKey}`
  const loading = isLoading || loadedScope !== scope

  useEffect(() => {
    const checkDay = () => setDayKey(adenDateKey())
    const interval = window.setInterval(checkDay, 30_000)
    document.addEventListener('visibilitychange', checkDay)
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', checkDay) }
  }, [])

  useEffect(() => {
    if (!canViewSummary) return
    let active = true
    setLoading(true)
    setData(emptyData)
    setError('')
    const subscription = liveQuery(() => Promise.all([
      buildStoreReport(store.id, 'today'),
      db.transaction('r', [db.products, db.productVariants], async () => {
        const [products, variants] = await Promise.all([
          db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
          db.productVariants.where('storeId').equals(store.id).toArray(),
        ])
        const summary = buildInventorySummary(products, variants)
        return { productCount: products.length, lowStock: summary.lowStockProductCount, emptyStock: summary.outOfStockProductCount }
      }),
    ])).subscribe({ next: ([report, inventory]) => {
      if (!active) return
      setToday(dayLabel.format(new Date(report.range.start + 'T12:00:00Z')))
      setData({
        grossSales: report.grossSales,
        sales: report.sales,
        profit: report.profit,
        profitAvailable: report.profitAvailable,
        cash: report.cashBalance,
        customerDebt: report.currentCustomerDebt,
        supplierDebt: report.currentSupplierDebt,
        productCount: inventory.productCount,
        lowStock: inventory.lowStock,
        emptyStock: inventory.emptyStock,
        topProduct: report.productQuantities[0]?.name ?? '',
      })
      setError('')
      setLoadedScope(scope)
      setLoading(false)
    }, error: (caught: unknown) => {
      if (active) { setError(caught instanceof Error ? caught.message : 'تعذر تحميل ملخص المحل'); setLoadedScope(scope); setLoading(false) }
    } })
    return () => { active = false; subscription.unsubscribe() }
  }, [store.id, canViewSummary, scope])

  const cards = [
    { label: 'مبيعات اليوم', value: formatMoney(data.grossSales), hint: 'إجمالي المبيعات', icon: ShoppingCart },
    { label: 'الربح التقديري اليوم', value: data.profitAvailable ? formatMoney(data.profit) : 'غير متاح', hint: data.profitAvailable ? 'تقدير حسب التكاليف المسجلة' : 'لا يتوفر تقدير موثوق للتكاليف في هذه الفترة', icon: TrendingUp },
    { label: 'رصيد الصندوق الحالي', value: formatMoney(data.cash), hint: 'الرصيد المسجل في الصندوق', icon: Wallet },
    { label: 'ديون العملاء', value: formatMoney(data.customerDebt), hint: 'مبالغ لم تُحصّل بعد', icon: HandCoins },
    { label: 'مستحقات الموردين', value: formatMoney(data.supplierDebt), hint: 'مبالغ متبقية للموردين', icon: CircleDollarSign },
    { label: 'أصناف تحتاج متابعة', value: String(data.lowStock + data.emptyStock), hint: `${data.lowStock} ناقصة · ${data.emptyStock} نافدة · من أصل ${data.productCount} صنف نشط`, icon: Package },
  ]

  const [salesCard, ...balances] = cards.filter(card =>
    ['مبيعات اليوم', 'رصيد الصندوق الحالي', 'أصناف تحتاج متابعة'].includes(card.label))
  const hasSummary = canViewSummary && !loading && !error

  return (
    <div dir="rtl" className="dashboard-page">
      <header className="home-welcome">
        <div className="min-w-0">
          <p>{restaurant ? 'أهلاً بك في مطعمك' : 'أهلاً بك في محلك'} · <span data-activity-label>{activityPresentation[store.activity].label}</span></p>
          <h1>{store.name}</h1>
        </div>
        <span><CalendarDays size={17} aria-hidden="true" />{today}</span>
      </header>
      <div className="home-layout">
        <section className="daily-gateway" data-hints={showHints} aria-labelledby="work-shortcuts-title">
          <h2 id="work-shortcuts-title" className="daily-gateway-title">{restaurant ? 'عمليات المطعم' : 'عمليات المحل'}</h2>
          <ul className="daily-gateway-list">
            {actions.map(action => {
              const Icon = action.icon
              const featured = action.id === 'sale' || action.id === 'collect'
              const quick = ['debt', 'expense', 'purchase', 'return'].includes(action.id)
              return (
                <li key={action.id} className={featured ? 'daily-feature' : quick ? 'daily-mini' : action.id === 'close' ? 'daily-gateway-row daily-close' : 'daily-gateway-row'}>
                  <Link to={action.to} data-operation={action.id} className={`daily-gateway-card ${action.id === 'sale' ? 'daily-gateway-card--primary' : ''}`}>
                    {featured ? <OperationArt collect={action.id === 'collect'} /> :
                      <span className="ui-depth-icon daily-gateway-icon" data-kind={action.id === 'debt' ? 'credit' : action.id === 'close' ? 'collect' : action.id} aria-hidden="true"><Icon /></span>}
                    <span className="daily-gateway-copy">
                      <strong>{action.title}</strong>
                      <span className="daily-gateway-description">{action.detail}</span>
                    </span>
                    {!featured && !quick && <ChevronLeft className="daily-gateway-arrow" size={17} aria-hidden="true" />}
                  </Link>
                </li>
              )
            })}
          </ul>
          <button type="button" className="home-hint-toggle" aria-expanded={showHints} onClick={() => setShowHints(value => !value)}>
            {showHints ? 'إخفاء الشرح' : 'عرض الشرح'} <ChevronDown size={16} aria-hidden="true" />
          </button>
        </section>

        {canViewSummary && <section className="home-day" aria-labelledby="today-summary-title" aria-busy={loading}>
          <div className="day-copy">
            <h2 id="today-summary-title"><span className="sr-only">ملخص </span>حركة اليوم</h2>
            {loading ? (
              <div role="status" aria-label="جارٍ تحميل ملخص المحل">جارٍ تحميل ملخص المحل…</div>
            ) : error ? (
              <div role="alert">
                <strong>لم نتمكن من تحميل ملخص المحل</strong>
                <p>{error}</p>
                <button type="button" onClick={() => setReloadKey((value) => value + 1)} className="ui-button ui-button-secondary mt-3">إعادة تحميل الملخص</button>
              </div>
            ) : (
              <>
                <strong className="home-summary-value"><bdi>{salesCard.value}</bdi></strong>
                <p className="home-summary-hint">{salesCard.hint}</p>
                {data.sales !== data.grossSales && <p>الصافي بعد المرتجعات <bdi>{formatMoney(data.sales)}</bdi></p>}
              </>
            )}
          </div>
          {!error && <DayLedgerArt />}
        </section>}

        {hasSummary && <section className="home-finances" aria-label="ملخص حركة اليوم">
          <div className="home-summary-panel">
            {balances.map(card => {
              const Icon = card.icon
              const isAttention = card.label === 'أصناف تحتاج متابعة' && data.lowStock + data.emptyStock > 0
              return (
                <article key={card.label} className="home-summary-row" data-attention={isAttention || undefined}>
                  <div className="home-summary-label"><Icon size={20} aria-hidden="true" />{card.label}</div>
                  <strong className="home-summary-value"><bdi>{card.value}</bdi></strong>
                  <p className="home-summary-hint">{card.hint}</p>
                  {card.label === 'أصناف تحتاج متابعة' && data.lowStock + data.emptyStock > 0 && (
                    <NavLink to="/inventory?stock=attention" className="home-summary-link">مراجعة النواقص <ChevronLeft size={16} aria-hidden="true" /></NavLink>
                  )}
                </article>
              )
            })}
          </div>
            <details className="dashboard-advanced-details group ui-surface rounded-2xl" open={showAdvancedReports} onToggle={event => { if (event.currentTarget.open !== showAdvancedReports) setShowAdvancedReports(event.currentTarget.open) }}>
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
        </section>}
      </div>
      {hasSummary && !restaurant && data.productCount === 0 && (
        <section className="home-setup ui-surface mt-4 p-4" aria-labelledby="first-steps-title">
          <h2 id="first-steps-title" className="font-extrabold text-[var(--ds-ink)]">محلك جديد؟ ابدأ بتجهيزه</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--ds-muted)]">أضف أصنافك، ثم سجّل شراء البضاعة عند الحاجة لتبدأ البيع.</p>
        </section>
      )}


      {hasSummary && data.productCount > 0 && data.sales === 0 && (
        <p className="mt-4 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface)] px-4 py-3 text-sm leading-6 text-[var(--ds-muted)]" role="status">
          لم تُسجّل مبيعات صافية اليوم بعد. يمكنك البدء من قائمة العمليات.
        </p>
      )}


    </div>
  )
}
