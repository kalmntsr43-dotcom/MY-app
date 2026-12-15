import { SectionJump } from '../../components/SectionJump'
import { activityPresentation } from '../../components/activityPresentation'
import { useState } from 'react'
import { useDashboardSummary } from './useDashboardSummary'
import { useReportDetails } from '../../components/reportDetails'
import { Link, NavLink } from 'react-router-dom'
import { ArrowLeft, ChevronDown, CircleDollarSign, ChevronLeft, HandCoins, Package, ShoppingCart, TrendingUp, Wallet, CalendarDays, Plus } from 'lucide-react'
import { DayLedgerArt } from './DayArtwork'
import { formatMoney } from '../../domain/money'
import type { Store } from '../../domain/types'
import { canOpenWorkspaceRoute } from '../../domain/workspacePermissions'
import { dailyActions, getWorkspaceNavigation } from '../../components/workspaceNavigation'
import './dailyGateway.css'

interface Props { store: Store; offline?: boolean }

export function HomeDashboard({ store, offline = false }: Props) {
  const restaurant = store.activity === 'restaurant'
  const actions = dailyActions(store)
  const canViewSummary = canOpenWorkspaceRoute(store.role, '/reports')
  const { data, loading, error, today, retry } = useDashboardSummary(store, canViewSummary)
  const [showHints, setShowHints] = useState(true)
  const [showAdvancedReports, setShowAdvancedReports] = useReportDetails(store.id)

  const cards = [
    { label: 'مبيعات اليوم', value: formatMoney(data.grossSales), hint: 'إجمالي المبيعات', icon: ShoppingCart },
    { label: 'الربح التقديري اليوم', value: data.profitAvailable ? formatMoney(data.profit) : 'غير متاح', hint: data.profitAvailable ? 'تقدير حسب التكاليف المسجلة' : 'لا يتوفر تقدير موثوق للتكاليف في هذه الفترة', icon: TrendingUp },
    { label: 'رصيد الصندوق الحالي', value: formatMoney(data.cash), hint: 'الرصيد المسجل في الصندوق', icon: Wallet },
    { label: 'ديون العملاء', value: formatMoney(data.customerDebt), hint: 'إجمالي الرصيد غير المسدد', icon: HandCoins },
    { label: 'مستحقات الموردين', value: formatMoney(data.supplierDebt), hint: 'مبالغ متبقية للموردين', icon: CircleDollarSign },
    { label: 'أصناف تحتاج متابعة', value: String(data.lowStock + data.emptyStock), hint: `${data.lowStock} ناقصة · ${data.emptyStock} نافدة · من أصل ${data.productCount} صنف نشط`, icon: Package },
  ]

  const [salesCard, ...balances] = cards.filter(card =>
    ['مبيعات اليوم', 'الربح التقديري اليوم', 'رصيد الصندوق الحالي', 'ديون العملاء', 'أصناف تحتاج متابعة'].includes(card.label))
  const hasSummary = canViewSummary && !loading && !error
  const dailyOrder = ['sale','debt','collect','purchase','expense','return','reports']
  const daily = dailyOrder.flatMap(id => actions.filter(action => action.id === id))
  const management = actions.filter(action => !dailyOrder.includes(action.id) && action.id !== 'close')
  const managementOrder = ['products', 'stock']
  const managementPrimary = managementOrder.flatMap(id => management.filter(action => action.id === id))
  const managementExtra = management.filter(action => !managementOrder.includes(action.id))
  const managementNavigation = getWorkspaceNavigation(store, false, offline).flatMap(group => group.items)
  const managementLinks = ['/employees', '/settings'].flatMap(route => managementNavigation.filter(item => item.to === route))
  const closeAction = actions.find(action => action.id === 'close')
  const titles: Record<string, string> = { sale: restaurant ? 'طلب جديد' : 'بيع جديد', debt: 'تسجيل دين', collect: 'استلام مبلغ', purchase: 'فاتورة شراء', expense: 'تسجيل مصروف', return: 'تسجيل مرتجع', credit: 'بيع بالدين', close: 'مراجعة ومطابقة الصندوق' }
  const descriptions: Record<string, string> = { sale: restaurant ? activityPresentation[store.activity].saleHint : 'افتح الكاشير وابدأ البيع', debt: 'إضافة دين دون فاتورة', collect: 'من حساب العميل', purchase: 'تسجيل المشتريات', expense: 'مصروفات المحل', reports: 'تابع نتائج تجارتك', return: 'إرجاع البضاعة', close: 'المطابقة النقدية اليدوية' }

  function renderAction(action: (typeof actions)[number]) {
    const Icon = action.icon
    return (
      <Link to={action.to} data-operation={action.id} className={`daily-gateway-card ${action.id === 'sale' ? 'daily-gateway-card--primary' : ''}`}>
        {action.id === 'sale' && <img src="/market-at-dawn.svg" alt="" className="market-sale-art" width="152" height="115" />}
        <span className="ui-depth-icon daily-gateway-icon" data-kind={action.id === 'debt' ? 'credit' : action.id === 'close' ? 'collect' : action.id} aria-hidden="true"><Icon /></span>
        <span className="daily-gateway-copy">
          <strong>{titles[action.id] ?? action.title}</strong>
          <span className="daily-gateway-description">{descriptions[action.id] ?? action.detail}</span>
        </span>
        <ChevronLeft className="daily-gateway-arrow" size={17} aria-hidden="true" />
      </Link>
    )
  }

  function renderBalance(card: (typeof balances)[number]) {
    const Icon = card.icon
    const attention = card.label === 'أصناف تحتاج متابعة'
    const debt = card.label === 'ديون العملاء'
    return (
      <article key={card.label} className="home-summary-row" data-attention={attention && data.lowStock + data.emptyStock > 0 || undefined}>
        <div className="home-summary-label"><Icon size={20} aria-hidden="true" />{card.label}</div>
        <strong className="home-summary-value"><bdi>{card.value}</bdi></strong>
        <p className="home-summary-hint">{card.hint}</p>
        {card.label === 'أصناف تحتاج متابعة' && data.lowStock + data.emptyStock > 0 && canOpenWorkspaceRoute(store.role, '/inventory') && (
          <NavLink to="/inventory?stock=attention" className="home-summary-link">مراجعة النواقص <ChevronLeft size={16} aria-hidden="true" /></NavLink>
        )}
        {debt && canOpenWorkspaceRoute(store.role, '/debts') && <NavLink to="/debts" className="home-summary-link">عرض ديون العملاء <ChevronLeft size={16} aria-hidden="true" /></NavLink>}
      </article>
    )
  }

  return (
    <div dir="rtl" className="dashboard-page" data-home-layout="simple" data-home-design="integrated" data-home-variant="raised">
      <header className="home-welcome">
        <div className="min-w-0">
          <p><span data-activity-label>{activityPresentation[store.activity].label}</span></p>
          <h1>{store.name}</h1>
        </div>
        <span><CalendarDays size={17} aria-hidden="true" />{today}</span>
      </header>
      <div className="home-layout">
        <section className="daily-gateway" data-hints={showHints} aria-labelledby="work-shortcuts-title">
          <div className="home-section-head">
            <h2 id="work-shortcuts-title" tabIndex={-1} className="daily-gateway-title !mb-0">{restaurant ? 'عمليات المطعم' : 'العمليات اليومية'}</h2>
            {canViewSummary && <SectionJump target="home-today">ملخص اليوم <ChevronDown size={16} aria-hidden="true" /></SectionJump>}
          </div>
          <ul className="daily-gateway-list">
            {daily.filter(action => action.id === 'sale').map(action => <li key={action.id} className="daily-feature daily-sale">{renderAction(action)}</li>)}
            {daily.some(action => action.id !== 'sale') && <li className="daily-core">
              <ul className="integrated-operations">
                {daily.filter(action => action.id !== 'sale').map(action => (
                  <li key={action.id} className={['debt','expense','purchase','return'].includes(action.id) ? 'daily-mini' : 'daily-gateway-row'}>{renderAction(action)}</li>
                ))}
              </ul>
            </li>}
          </ul>
          <button type="button" className="home-hint-toggle" aria-expanded={showHints} onClick={() => setShowHints(value => !value)}>
            {showHints ? 'إخفاء الشرح' : 'عرض الشرح'} <ChevronDown size={16} aria-hidden="true" />
          </button>
          {(managementPrimary.length > 0 || managementLinks.length > 0 || managementExtra.length > 0) && <section className="home-management" aria-labelledby="management-shortcuts-title">
            <div className="home-section-head"><h2 id="management-shortcuts-title">إدارة المحل</h2></div>
            <div className="home-management-primary">
              {managementPrimary.map(action => <Link key={action.id} to={action.to} data-operation={action.id} className="home-management-tile">
                <action.icon size={23} aria-hidden="true" /><span>{action.id === 'stock' ? (store.activity === 'pharmacy' ? 'التشغيلات' : 'المخزون') : (restaurant ? 'المكونات' : 'المنتجات')}</span>
              </Link>)}
              {managementLinks.map(item => <Link key={item.to} to={item.to} className="home-management-tile"><item.icon size={23} aria-hidden="true" /><span>{item.mobile}</span></Link>)}
            </div>
            {(managementExtra.length > 0 || canOpenWorkspaceRoute(store.role, '/products')) && <details className="home-management-more">
              <summary><strong>المزيد من إدارة المحل</strong><ChevronDown size={18} aria-hidden="true" /></summary>
              <div className="home-management-links">
                {managementExtra.map(action => <div className="daily-gateway-row" key={action.id}>{renderAction(action)}</div>)}
                {canOpenWorkspaceRoute(store.role, '/products') && (restaurant || !hasSummary || data.productCount > 0) && (
                  <Link to="/products?create=1" className="ui-button ui-button-secondary text-sm">
                    <Plus size={18} aria-hidden="true" />{restaurant ? 'إضافة مكوّن أو مستلزم' : 'إضافة منتج'}
                  </Link>
                )}
              </div>
            </details>}
          </section>}
          {closeAction && <div className="daily-close daily-gateway-row home-period-link">
            {renderAction(closeAction)}
            {hasSummary && data.previousDayReconciled === false && <p className="px-3 pb-2 text-xs text-[var(--ds-muted)]">انتهت فترة أمس تلقائياً؛ لم تُسجّل مطابقة نقدية مستقلة لها.</p>}
          </div>}
        </section>

        {canViewSummary && <section id="home-today" tabIndex={-1} className="home-day" aria-labelledby="today-summary-title" aria-busy={loading}>
          <div className="day-copy">
            <h2 id="today-summary-title"><span className="sr-only">ملخص حركة اليوم: </span>مبيعات اليوم</h2>
            <SectionJump target="work-shortcuts-title" className="market-back-to-work">العمليات اليومية</SectionJump>
            {loading ? (
              <div role="status" aria-label="جارٍ تحميل ملخص المحل">جارٍ تحميل ملخص المحل…</div>
            ) : error ? (
              <div role="alert">
                <strong>لم نتمكن من تحميل ملخص المحل</strong>
                <p>{error}</p>
                <button type="button" onClick={retry} className="ui-button ui-button-secondary mt-3">إعادة تحميل الملخص</button>
              </div>
            ) : (
              <>
                <strong className="home-summary-value"><bdi>{salesCard.value}</bdi></strong>
                <p className="home-summary-hint">{salesCard.hint}</p>
                {data.sales !== data.grossSales && (data.grossSales <= 0 || data.sales < 0 || data.sales > data.grossSales) && <p>الصافي بعد المرتجعات <bdi>{formatMoney(data.sales)}</bdi></p>}
              </>
            )}
          </div>
          {hasSummary && data.grossSales > 0 && data.sales >= 0 && data.sales <= data.grossSales && (
            <figure className="home-sales-breakdown" aria-label="صافي المبيعات مقارنة بإجمالي اليوم">
              <div className="home-sales-track" aria-hidden="true"><span style={{ width: `${data.sales / data.grossSales * 100}%` }} /></div>
              <figcaption>الصافي بعد المرتجعات <bdi>{formatMoney(data.sales)}</bdi> من إجمالي <bdi>{salesCard.value}</bdi></figcaption>
            </figure>
          )}
          {hasSummary && <DayLedgerArt />}
          {hasSummary && <>
            <div className="home-summary-panel home-hero-balances" aria-label="ملخص حركة اليوم">
              {balances.slice(0, 2).reverse().map(renderBalance)}
            </div>
            <div className="home-day-footer">
              <span>{data.dayClosed === null ? 'حالة اليوم غير متاحة' : data.dayClosed ? 'اليوم مغلق في السجل المحلي' : 'الفترة الحالية تنتهي 12 ليلاً بتوقيت اليمن'}</span>
              <NavLink to="/reports">عرض التفاصيل <ChevronLeft size={16} aria-hidden="true" /></NavLink>
            </div>
          </>}
        </section>}

        {hasSummary && <section className="home-finances home-attention" aria-labelledby="home-attention-title">
          <div className="home-section-head"><h2 id="home-attention-title">يحتاج متابعتك</h2><span>متابعة المحل</span></div>
          <div className="home-summary-panel">
            {balances.slice(2).reverse().map(renderBalance)}
          </div>
        </section>}
        {hasSummary && <section className="home-finances" aria-label="تفاصيل إضافية">
            <details className="dashboard-advanced-details group ui-surface rounded-2xl" open={showAdvancedReports} onToggle={event => { if (event.currentTarget.open !== showAdvancedReports) setShowAdvancedReports(event.currentTarget.open) }}>
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-bold text-[var(--ds-ink)] transition hover:bg-[var(--control-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--control-focus)]">
                <span>تفاصيل إضافية لمن يحتاجها</span>
                <ChevronDown size={18} className="dashboard-details-chevron shrink-0 text-slate-400 group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="grid gap-3 border-t border-[var(--ds-line)] p-3 sm:grid-cols-3">
                {cards.filter((card) => card.label === 'مستحقات الموردين').map((card) => {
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
          {canOpenWorkspaceRoute(store.role, '/products') && <Link to="/products?create=1" className="ui-button ui-button-primary mt-3 w-full">إضافة أول منتج</Link>}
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
