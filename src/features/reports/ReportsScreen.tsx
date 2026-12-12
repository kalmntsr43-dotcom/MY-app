import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowDownLeft, ArrowUpLeft, Banknote, Download, Package, Settings2, TrendingUp, Wallet } from 'lucide-react'
import { buildStoreReport, getPreviousReportRange, type ReportPeriod, type ReportRange } from '../../domain/reports'
import { adenDateKey } from '../../domain/ledger'
import { formatMoney } from '../../domain/money'
import { loadEmployeeCloudBundle } from '../../data/employeeCloud'
import type { Store } from '../../domain/types'
import { buildReportCsv } from './reportCsv'
import { ReportTrendInspector } from './ReportTrendInspector'

interface Props { store: Store }

const activityLabels: Record<Store['activity'], string> = {
  grocery: 'بقالة وسوبرماركت',
  electronics: 'إلكترونيات وجوالات',
  clothing: 'ملابس وأحذية',
  perfume: 'عطور وتجميل',
  household: 'أدوات منزلية',
  wholesale: 'جملة وتجزئة',
  mixed: 'نشاط متنوع',
  restaurant: 'مطعم',
}

export function ReportsScreen({ store }: Props) {
  const [period, setPeriod] = useState<ReportPeriod>('today')
  const [customRange, setCustomRange] = useState<ReportRange>(() => { const today = adenDateKey(); return { start: today, end: today } })
  type ReportSnapshot = Awaited<ReturnType<typeof buildStoreReport>>
  type ReportLoadState = {
    key: string
    report: ReportSnapshot | null
    previousReport: ReportSnapshot | null
    comparisonUnavailable: boolean
    error: string
  }
  const [loadState, setLoadState] = useState<ReportLoadState | null>(null)
  const [actionErrorState, setActionErrorState] = useState<{ key: string; message: string } | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [visibleTrend, setVisibleTrend] = useState({ sales: true, expenses: true, profit: false })
  const [showAdvancedReports, setShowAdvancedReports] = useState(() => {
    try { return window.localStorage.getItem('daftar-report-details-v1:' + store.id) === 'true' } catch { return false }
  })
  const [reportOptionsOpen, setReportOptionsOpen] = useState(false)
  const [trendDetailsOpen, setTrendDetailsOpen] = useState(false)
  const [trendSelection, setTrendSelection] = useState<{ request: string; key: string } | null>(null)
  useEffect(() => {
    try { window.localStorage.setItem('daftar-report-details-v1:' + store.id, String(showAdvancedReports)) } catch { /* Keep the report usable when storage is unavailable. */ }
  }, [store.id, showAdvancedReports])
  const customStart = customRange.start
  const customEnd = customRange.end
  const requestKey = [store.id, store.role, store.syncStatus ?? '', period, customStart, customEnd, refreshKey].join('|')
  const currentLoad = loadState?.key === requestKey ? loadState : null
  const report = currentLoad?.report ?? null
  const previousReport = currentLoad?.previousReport ?? null
  const comparisonUnavailable = currentLoad?.comparisonUnavailable ?? false
  const loading = currentLoad === null
  const error = currentLoad?.error || (actionErrorState?.key === requestKey ? actionErrorState.message : '')
  const setError = (message: string) => setActionErrorState({ key: requestKey, message })

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const canReadPayroll = store.role === 'owner' || (store.syncStatus === 'linked' && store.role === 'manager')
        const payroll = !canReadPayroll ? undefined : store.syncStatus === 'linked'
          ? await loadEmployeeCloudBundle(store.id).then(bundle => ({ linked: bundle.ledgerEntries })).catch(() => undefined)
          : 'local' as const
        const current = await buildStoreReport(
          store.id,
          period,
          new Date(),
          period === 'custom' ? { start: customStart, end: customEnd } : undefined,
          payroll,
        )
        let previous: ReportSnapshot | null = null
        let nextComparisonUnavailable = false
        try {
          const previousRange = getPreviousReportRange(current.range)
          previous = await buildStoreReport(store.id, 'custom', new Date(), previousRange, payroll)
        } catch {
          nextComparisonUnavailable = true
        }
        if (active) {
          setLoadState({
            key: requestKey,
            report: current,
            previousReport: previous,
            comparisonUnavailable: nextComparisonUnavailable,
            error: '',
          })
        }
      } catch (caught: unknown) {
        if (active) {
          setLoadState({
            key: requestKey,
            report: null,
            previousReport: null,
            comparisonUnavailable: false,
            error: caught instanceof Error ? caught.message : 'تعذر إعداد التقرير',
          })
        }
      }
    }
    void load()
    return () => { active = false }
  }, [requestKey, store.id, store.role, store.syncStatus, period, customStart, customEnd, refreshKey])

  const exportCsv = () => {
    if (!report || loading) return
    const blob = new Blob([buildReportCsv(report, store.activity)], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'taqarir-' + report.range.start + '-' + report.range.end + '.csv'
    link.hidden = true
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const printReport = () => { if (report && !loading) window.print() }

  const shareReport = async () => {
    if (!report || loading) return
    const summary = [
      'تقرير دفتر المحل الذكي',
      `الفترة: ${report.range.start} إلى ${report.range.end}`,
      `صافي المبيعات: ${formatMoney(report.sales)}`,
      ...(report.profitAvailable ? [`الربح التقديري قبل الأجور: ${formatMoney(report.profit)}`] : ['الربح الكلي غير متاح؛ توجد مبيعات دون تكلفة مكتملة، ولا نعرض رقماً مضللاً.']),
      `المصروفات: ${formatMoney(report.expenses)}`,
      `صافي المشتريات: ${formatMoney(report.netPurchaseAmount)}`,
      `صافي الحركة النقدية: ${formatMoney(report.netCashFlow)}`,
      ...(store.activity === 'restaurant' ? [`صافي مبيعات المطاعم: ${formatMoney(report.restaurantSummary.netSales)} (دون تكلفة الوصفات)`] : []),
      ...(report.payrollExpense === null ? [] : [`مصروف الأجور للفترة: ${formatMoney(report.payrollExpense)}`]),
      ...(report.profitAfterPayroll === null ? [] : [`الربح التقديري بعد الأجور: ${formatMoney(report.profitAfterPayroll)}`]),
      ...(report.hasUnknownCosts ? ['تنبيه: توجد تكاليف غير مكتملة؛ تعامل مع الربح كتقدير يحتاج إلى مراجعة.'] : []),
      'الأرقام تقديرية بحسب السجلات والتكاليف المسجلة داخل المحل.',
    ].join('\n')
    try {
      if (typeof navigator.share === 'function') await navigator.share({ title: 'تقرير دفتر المحل الذكي', text: summary })
      else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(summary)
      else setError('المشاركة غير مدعومة في هذا المتصفح؛ استخدم تصدير CSV أو الطباعة.')
    } catch (caught) {
      if (caught instanceof Error && caught.name !== 'AbortError') setError('تعذرت مشاركة التقرير؛ يمكنك تصديره أو طباعته بدلاً من ذلك.')
    }
  }

  const comparisonRows = report && previousReport ? [
    { label: 'صافي المبيعات', current: report.sales, previous: previousReport.sales },
    ...(report.profitAvailable && previousReport.profitAvailable ? [{ label: 'الربح التقديري قبل الأجور', current: report.profit, previous: previousReport.profit }] : []),
    { label: 'المصروفات', current: report.expenses, previous: previousReport.expenses },
    { label: 'صافي المشتريات', current: report.netPurchaseAmount, previous: previousReport.netPurchaseAmount },
    { label: 'صافي الحركة النقدية', current: report.netCashFlow, previous: previousReport.netCashFlow },
  ] : []

  const cards = report ? [
    { label: 'رصيد الصندوق الحالي', value: formatMoney(report.cashBalance), icon: Wallet, tone: 'navy' },
    { label: 'رصيد قبل بداية الفترة (حسب الحركات)', value: formatMoney(report.periodOpeningCash), icon: Wallet, tone: 'neutral' },
    { label: 'الرصيد الافتتاحي المسجل خلال الفترة', value: formatMoney(report.openingCashInPeriod), icon: Wallet, tone: 'neutral' },
    { label: 'رصيد نهاية الفترة (حسب الحركات)', value: formatMoney(report.periodClosingCash), icon: Wallet, tone: 'navy' },
    { label: 'الداخل للصندوق', value: formatMoney(report.cashIn), icon: ArrowDownLeft, tone: 'green' },
    { label: 'الخارج من الصندوق', value: formatMoney(report.cashOut), icon: ArrowUpLeft, tone: 'amber' },
    { label: 'صافي الحركة النقدية للفترة (دون الافتتاح)', value: formatMoney(report.netCashFlow), icon: Wallet, tone: report.netCashFlow < 0 ? 'red' : report.netCashFlow > 0 ? 'green' : 'neutral' },
    ...(report.payrollExpense !== null ? [
      { label: 'صافي مصروف الأجور', value: formatMoney(report.payrollExpense), icon: Banknote, tone: 'neutral' },
      ...(report.profitAfterPayroll === null ? [] : [{ label: report.profitAfterPayroll < 0 ? 'الخسارة التقديرية بعد الأجور' : 'الربح التقديري بعد الأجور', value: formatMoney(report.profitAfterPayroll), icon: TrendingUp, tone: report.profitAfterPayroll < 0 ? 'red' : 'green' }]),
    ] : []),
    { label: 'المصروفات', value: formatMoney(report.expenses), icon: Banknote, tone: 'neutral' },
    { label: 'تكلفة البضاعة المباعة', value: formatMoney(report.costOfGoods), icon: Package, tone: 'neutral' },
    { label: 'خسارة التالف', value: formatMoney(report.damageCost), icon: AlertTriangle, tone: 'red' },
    { label: 'ديون العملاء الحالية', value: formatMoney(report.currentCustomerDebt), icon: Wallet, tone: 'amber' },
    { label: 'ديون الموردين الحالية', value: formatMoney(report.currentSupplierDebt), icon: Wallet, tone: 'neutral' },
    { label: 'ديون العملاء في نهاية الفترة', value: report.periodClosingCustomerDebt === null ? 'غير متاح' : formatMoney(report.periodClosingCustomerDebt), icon: Wallet, tone: 'amber' },
    { label: 'ديون الموردين في نهاية الفترة', value: report.periodClosingSupplierDebt === null ? 'غير متاح' : formatMoney(report.periodClosingSupplierDebt), icon: Wallet, tone: 'neutral' },
    { label: 'إجمالي المشتريات', value: formatMoney(report.purchaseAmount), icon: Package, tone: 'neutral' },
    { label: 'مرتجعات وإلغاءات المشتريات', value: formatMoney(report.purchaseReturnAmount), icon: ArrowUpLeft, tone: 'amber' },
    { label: 'منها إلغاءات المشتريات', value: formatMoney(report.cancelledPurchaseAmount), icon: ArrowUpLeft, tone: 'amber' },
    { label: 'إلغاءات المبيعات', value: formatMoney(report.cancelledSalesAmount), icon: ArrowUpLeft, tone: 'amber' },
    { label: 'صافي المشتريات', value: formatMoney(report.netPurchaseAmount), icon: TrendingUp, tone: 'navy' },
    { label: 'المشتريات الآجلة', value: formatMoney(report.purchaseCreditPaid), icon: Wallet, tone: 'amber' },
  ] : []

  const periodOptions: { value: ReportPeriod; label: string }[] = [
    { value: 'today', label: 'اليوم' },
    { value: 'week', label: '7 أيام' },
    { value: 'month', label: 'هذا الشهر' },
    { value: 'year', label: 'هذه السنة' },
    { value: 'custom', label: 'مخصص' },
  ]

  useEffect(() => {
    if (store.activity !== 'restaurant' && report && !report.profitAvailable) {
      setVisibleTrend(value => value.profit ? { ...value, profit: false, sales: value.sales || !value.expenses } : value)
    }
  }, [store.activity, report])
  const trendPoints = report?.dailyTrend ?? []
  const selectedTrendIndex = Math.max(0, trendSelection?.request === requestKey ? trendPoints.findIndex(item => item.key === trendSelection.key) : trendPoints.length - 1)
  const selectedTrend = trendPoints[selectedTrendIndex]
  const selectTrend = (index: number) => {
    const point = trendPoints[index]
    if (point) setTrendSelection({ request: requestKey, key: point.key })
  }
  const chartWidth = Math.max(640, Math.min(2400, trendPoints.length * 76))
  const chartLabelStep = Math.max(1, Math.ceil(trendPoints.length / Math.max(1, Math.floor((chartWidth - 146) / 100))))
  const retailMarkerStep = Math.max(1, Math.ceil(trendPoints.length / 120))
  const showTrendMarker = (index: number) => store.activity === 'restaurant' || index === 0 || index === trendPoints.length - 1 || index % retailMarkerStep === 0
  const chartHeight = 228
  const profitTrendVisible = visibleTrend.profit && Boolean(report?.profitAvailable)
  const chartValues = trendPoints.flatMap(item => [
    ...(visibleTrend.sales ? [item.netSales] : []),
    ...(visibleTrend.expenses ? [item.expenses] : []),
    ...(profitTrendVisible && item.profitAvailable ? [item.profit] : []),
  ])
  const chartMax = Math.max(1, ...chartValues)
  const chartMin = Math.min(0, ...chartValues)
  const chartSpan = Math.max(1, chartMax - chartMin)
  const chartLeft = 112
  const chartX = (index: number) => trendPoints.length <= 1 ? (chartLeft + chartWidth - 34) / 2 : chartLeft + index * (chartWidth - chartLeft - 34) / (trendPoints.length - 1)
  const chartY = (value: number) => 34 + (chartMax - value) / chartSpan * 150
  const chartZeroY = chartY(0)
  const chartLine = (values: number[]) => values.map((value, index) => `${chartX(index)},${chartY(value)}`).join(' ')
  // Missing costs are gaps, not zero profit. Preserve the restaurant rendering.
  const profitSegments = (profitTrendVisible ? trendPoints : []).reduce<string[][]>((segments, item, index) => {
    if (!item.profitAvailable) { if (segments.at(-1)?.length) segments.push([]); return segments }
    segments[segments.length - 1].push(`${chartX(index)},${chartY(item.profit)}`)
    return segments
  }, [[]]).filter(segment => segment.length > 1)
  const cashMovementMax = Math.max(1, report?.cashIn ?? 0, report?.cashOut ?? 0)
  const categoryChartItems = (report?.categoryProfitability ?? []).slice(0, 6)
  const categoryProfitValues = categoryChartItems.map(item => item.grossProfit)
  const categoryProfitMin = Math.min(0, ...categoryProfitValues)
  const categoryProfitMax = Math.max(1, ...categoryProfitValues)
  const categoryProfitSpan = Math.max(1, categoryProfitMax - categoryProfitMin)
  const categoryZeroPercent = categoryProfitMin === 0 ? 0 : categoryProfitMax / categoryProfitSpan * 100

  return (
    <main dir="rtl" className={`page-reports mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 ${store.activity !== 'restaurant' ? 'retail-report-refined' : ''}`}>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold tracking-wide text-[#0B6B65]">الصورة المالية للمحل · {store.name} · {activityLabels[store.activity]}</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#16324F] dark:text-slate-100">التقارير</h1>
          <p className="mt-2 max-w-xl text-sm leading-7 text-slate-500 dark:text-slate-400">افهم حركة البيع والنقد والربح من ملخص واحد، ثم راجع التفاصيل عند الحاجة.</p>
        </div>
        <div className="report-actions flex flex-wrap gap-2 print:hidden">
          <button type="button" onClick={exportCsv} disabled={!report || loading} className="ui-button ui-button-secondary"><Download size={17} aria-hidden="true"/> تصدير CSV</button>
          <button type="button" onClick={printReport} disabled={!report || loading} className="ui-button ui-button-secondary">طباعة التقرير</button>
          <button type="button" onClick={() => void shareReport()} disabled={!report || loading} className="ui-button ui-button-secondary">مشاركة الملخص</button>
        </div>
        <div className="flex flex-wrap gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm dark:border-slate-700 dark:bg-[#10243A]" role="group" aria-label="الفترة الزمنية">
          {periodOptions.map((option) => (
            <button key={option.value} type="button" aria-pressed={period === option.value} onClick={() => setPeriod(option.value)}
              className={period === option.value
                ? 'ui-button ui-button-primary text-xs'
                : 'ui-button ui-button-secondary text-xs'}>
              {option.label}
            </button>
          ))}
        </div>
      </header>

      {period === 'custom' && (
        <section className="mt-5 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 dark:border-slate-700 dark:bg-[#10243A]">
          <label className="text-sm font-semibold text-slate-700 dark:text-slate-200">من تاريخ
            <input type="date" className="ui-field mt-2" value={customRange.start} onChange={(event) => setCustomRange((current) => ({ ...current, start: event.target.value }))} />
          </label>
          <label className="text-sm font-semibold text-slate-700 dark:text-slate-200">إلى تاريخ
            <input type="date" className="ui-field mt-2" value={customRange.end} onChange={(event) => setCustomRange((current) => ({ ...current, end: event.target.value }))} />
          </label>
        </section>
      )}

      {error && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-7 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200" role="alert"><span>{error}</span><button type="button" onClick={() => setRefreshKey((current) => current + 1)} className="ui-button ui-button-secondary">إعادة المحاولة</button></div>}

      {loading ? (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="status" aria-label="جارٍ تحميل التقرير" aria-live="polite">
          {[1, 2, 3, 4].map((item) => <div key={item} aria-hidden="true" className="h-28 motion-safe:animate-pulse rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-[#10243A]"/> )}
        </div>
      ) : report ? (
        <>
          <div className="mt-6 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="h-1.5 w-1.5 rounded-full bg-[#0B6B65]"/>
            الفترة من {report.range.start} إلى {report.range.end}
          </div>

          {store.activity !== 'restaurant' && (
            <nav aria-label="أقسام التقرير" className="mt-4 flex flex-wrap gap-2 print:hidden">
              {([{ id: 'report-financial-summary', label: 'الملخص المالي' }, { id: 'report-trends', label: 'اتجاه المبيعات' }, ...(showAdvancedReports ? [{ id: 'report-cashflow', label: 'حركة النقد' }] : [])]).map((item) => <button key={item.id} type="button" className="ui-button ui-button-secondary" onClick={() => { const target = document.getElementById(item.id); const reduceMotion = document.documentElement.dataset.motion === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches; target?.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'instant' : 'auto' }); target?.focus({ preventScroll: true }) }}>{item.label}</button>)}
            </nav>
          )}
          <section className="mt-4 rounded-2xl border border-teal-200 bg-teal-50/70 p-3 dark:border-teal-900/60 dark:bg-teal-950/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold text-[#0f2a47] dark:text-slate-100">طريقة عرض التقرير</h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">ابدأ بالملخص السهل. يمكنك إظهار الحسابات والتفاصيل الإضافية متى احتجت إليها.</p>
              </div>
              <button type="button" aria-expanded={reportOptionsOpen} aria-controls={reportOptionsOpen ? "report-display-options" : undefined} onClick={() => setReportOptionsOpen(value => !value)} className="ui-button ui-button-secondary text-xs">
                <Settings2 size={16} aria-hidden="true"/> إعدادات التقرير
              </button>
            </div>
            {reportOptionsOpen && (
              <label id="report-display-options" className="mt-3 flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface)] px-3 py-2 text-sm font-bold text-[var(--ds-ink)]">
                <input type="checkbox" checked={showAdvancedReports} onChange={event => setShowAdvancedReports(event.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--control-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--control-focus)]"/>
                عرض التفاصيل المالية والمخزون المتقدمة
              </label>
            )}
            {!showAdvancedReports && <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">الرسم الأساسي والملخص المالي متاحان دائماً. يمكنك إظهار المقارنات وحركة النقد والمخزون من الإعدادات.</p>}
          </section>

          {report.unresolvedCancellationCount > 0 && <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">تعذر تحديد تاريخ عكس {report.unresolvedCancellationCount} فاتورة ملغاة من السجلات. استُبعدت مؤقتاً من الأرقام؛ التقرير التاريخي يحتاج إلى مراجعة قبل الاعتماد.</p>}
          {(report.periodClosingCustomerDebt === null || report.periodClosingSupplierDebt === null) && <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">تعذر مطابقة بعض الديون التاريخية مع سجلاتها؛ الأرصدة غير المتاحة لم تُقدّر أو تستبدل بالرصيد الحالي.</p>}
          {report.payrollSyncMismatch && <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">سجل الأجور السحابي لا يطابق النسخة المالية المحلية بعد. زامن المحل وأعد تحميل التقرير؛ الربح بعد الأجور غير متاح مؤقتاً.</p>}
          {!report.cashLedgerMatchesBalance && <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">رصيد الصندوق الحالي لا يتطابق مع سجل الحركات. فرق المطابقة: {formatMoney(report.cashLedgerDifference)}. الأرصدة التاريخية محسوبة من الحركات المسجلة وتحتاج إلى مراجعة قبل الاعتماد.</p>}
          <section id="report-financial-summary" tabIndex={-1} className="mt-3 grid gap-3 lg:grid-cols-[1.35fr_1fr]">
            <article className="relative min-w-0 overflow-hidden rounded-3xl bg-gradient-to-br from-[#16324F] via-[#1D4564] to-[#0B6B65] p-5 text-white shadow-[0_18px_42px_rgba(22,50,79,.16)] sm:p-7">
              <div aria-hidden="true" className="pointer-events-none absolute -start-12 -top-16 h-48 w-48 rounded-full border border-white/10"/>
              <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 end-1/3 h-56 w-56 rounded-full border border-white/10"/>
              <div className="relative">
                <div className="flex items-center gap-2 text-sm font-semibold text-white/75"><TrendingUp size={17} aria-hidden="true" className="shrink-0"/> {report.profitAvailable ? 'صافي الربح التقديري قبل الأجور' : 'الربح الكلي غير متاح حالياً'}</div>
                <p className="mt-4 break-words text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{report.profitAvailable ? formatMoney(report.profit) : 'غير متاح'}</p>
                <p className="mt-2 text-xs text-white/75">{report.profitAvailable ? 'لا يشمل استحقاقات أجور الموظفين من سجل الأجور المستقل.' : 'توجد مبيعات أو مرتجعات لا تتوفر لها تكلفة موثقة؛ لن نعرض ربحاً أو خسارة كلية غير دقيقة.'}</p>
                {report.profitAfterPayroll !== null && report.profitAfterPayroll < 0 && <p role="status" className="mt-2 rounded-lg bg-white/15 p-2 text-sm">بعد احتساب الأجور توجد خسارة تقديرية قدرها {formatMoney(Math.abs(report.profitAfterPayroll))}. هذا الحساب لا يصرف أي مبلغ من الصندوق.</p>}
                <p className="mt-3 max-w-sm text-xs leading-6 text-white/70">{report.profitAvailable ? 'قيمة تقديرية للفترة المحددة، تعتمد على تكاليف الأصناف والمصروفات المسجلة.' : store.activity === 'restaurant' ? 'أكمل تسجيل تكاليف الوصفات والمكونات حتى يصبح حساب الربح الكلي ممكناً.' : 'راجع تكاليف الأصناف المسجلة حتى يصبح تقدير الربح أكثر دقة.'}</p>
                <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 border-t border-white/15 pt-4">
                  <div><p className="text-[11px] text-white/65">المبيعات الصافية</p><p className="mt-1 break-words text-lg font-bold tabular-nums">{formatMoney(report.sales)}</p></div>
                  <div><p className="text-[11px] text-white/65">قبل المرتجعات والإلغاءات</p><p className="mt-1 break-words text-lg font-bold tabular-nums">{formatMoney(report.grossSales)}</p></div>
                </div>
              </div>
            </article>
            <article className="ui-surface min-w-0 rounded-3xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <div><p className="text-sm font-semibold text-slate-500 dark:text-slate-400">حركة المبيعات</p><p className="mt-2 break-words text-2xl font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.sales)}</p></div>
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--control-soft)] text-[var(--control-primary)]"><Banknote size={22} aria-hidden="true"/></span>
              </div>
              <div className="mt-6 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 dark:border-slate-700">
                <div><p className="text-xs text-slate-500">المرتجعات والإلغاءات</p><p className="mt-1 break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.returnedSales)}</p></div>
                <div><p className="text-xs text-slate-500">رصيد الصندوق</p><p className="mt-1 break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.cashBalance)}</p></div>
              </div>
            </article>
          </section>

          <section className="ui-surface mt-6 min-w-0 rounded-2xl p-4">
            <h2 className="text-base font-bold">ملخص الوضع المالي الحالي</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">هذه أرصدة اليوم وليست أرباح الفترة المحددة.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div><p className="text-sm">النقد الموجود في الصندوق</p><p className="break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.cashBalance)}</p></div>
              <div><p className="text-sm">فلوس لك عند العملاء</p><p className="break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.currentCustomerDebt)}</p></div>
              <div><p className="text-sm">فلوس عليك للموردين</p><p className="break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.currentSupplierDebt)}</p></div>
            </div>
            {report.currentSupplierDebt > report.cashBalance && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">النقد الحالي لا يكفي لسداد جميع ديون الموردين دفعة واحدة.</p>}
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">ديون العملاء ليست نقداً متاحاً للصرف. هذا الملخص لا يشمل جميع الالتزامات مثل الأجور المستحقة، ولا يحدد مبلغاً آمناً للسحب.</p>
          </section>

          <section id="report-trends" tabIndex={-1} aria-labelledby="report-trend-title" className="report-chart-panel ui-surface mt-6 min-w-0 overflow-hidden rounded-[26px] p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-extrabold tracking-[.14em] text-[var(--ds-brand)]">تحليل الأداء</p>
                <h2 id="report-trend-title" className="mt-1 text-xl font-black text-[#16324F] dark:text-slate-100">نبض التجارة</h2>
                <p className="mt-1 text-xs leading-6 text-slate-500 dark:text-slate-400">قارن حركة المبيعات والمصروفات والربح التقديري ضمن الفترة المختارة.</p>
              </div>
              <div className="min-w-0 rounded-2xl bg-[var(--ds-surface-soft)] px-4 py-2 text-end">
                <p className="text-[10px] font-bold text-slate-500">إجمالي المبيعات الصافية</p>
                <p className="mt-1 break-words text-lg font-black tabular-nums text-[var(--report-sales)]">{formatMoney(report.sales)}</p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2 print:hidden" role="group" aria-label="إظهار خطوط الرسم">
              <button type="button" aria-pressed={visibleTrend.sales} disabled={visibleTrend.sales && !visibleTrend.expenses && !profitTrendVisible} onClick={() => setVisibleTrend(value => ({ ...value, sales: !value.sales }))} className={`report-series-toggle ${visibleTrend.sales ? 'is-active report-series-sales' : ''}`}><span aria-hidden="true"/>المبيعات</button>
              <button type="button" aria-pressed={visibleTrend.expenses} disabled={visibleTrend.expenses && !visibleTrend.sales && !profitTrendVisible} onClick={() => setVisibleTrend(value => ({ ...value, expenses: !value.expenses }))} className={`report-series-toggle ${visibleTrend.expenses ? 'is-active report-series-expenses' : ''}`}><span aria-hidden="true"/>المصروفات</button>
              <button type="button" aria-pressed={profitTrendVisible} disabled={!report.profitAvailable || (visibleTrend.profit && !visibleTrend.sales && !visibleTrend.expenses)} onClick={() => setVisibleTrend(value => ({ ...value, profit: !value.profit }))} className={`report-series-toggle ${profitTrendVisible ? 'is-active report-series-profit' : ''}`}><span aria-hidden="true"/>الربح التقديري</button>
            </div>
            {trendPoints.length === 0 ? (
              <p className="mt-5 rounded-2xl border border-dashed border-[var(--ds-line)] p-8 text-center text-sm text-[var(--ds-muted)]">لا توجد بيانات زمنية لهذه الفترة.</p>
            ) : (
              <div className="report-chart-scroll mt-4 min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="منطقة الرسم البياني القابلة للتمرير">
                <svg role="img" aria-label="اتجاه المبيعات والمصروفات والربح التقديري؛ اختر الفترة من أدوات القراءة أسفل الرسم" aria-describedby="report-trend-description" viewBox={`0 0 ${chartWidth} ${chartHeight}`} width="100%" style={{ minWidth: chartWidth + 'px' }} className="report-trend-svg block" direction="ltr">
                  {[0, 1, 2, 3].map(index => { const value = chartMax - chartSpan * index / 3; const y = 34 + index * 50; return <g key={index}><line x1={chartLeft - 6} x2={chartWidth-24} y1={y} y2={y} stroke="currentColor" opacity=".10" strokeDasharray={index===3 ? '0' : '3 6'}/><text x={chartLeft - 12} y={y+4} textAnchor="end" fontSize="11" fill="currentColor" opacity=".85">{formatMoney(Math.round(value))}</text></g> })}
                  {visibleTrend.sales && <><polygon points={`${chartX(0)},${chartZeroY} ${chartLine(trendPoints.map(item=>item.netSales))} ${chartX(trendPoints.length-1)},${chartZeroY}`} fill="var(--report-sales)" opacity=".12"/><polyline points={chartLine(trendPoints.map(item=>item.netSales))} fill="none" stroke="var(--report-sales)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>{trendPoints.map((item,index)=>showTrendMarker(index) ? <g key={'s'+item.key}><circle cx={chartX(index)} cy={chartY(item.netSales)} r="5" fill="var(--report-sales)" stroke="var(--ds-surface)" strokeWidth="2"><title>{item.label} — المبيعات: {formatMoney(item.netSales)}</title></circle></g> : null)}</>}
                  {visibleTrend.expenses && <><polyline points={chartLine(trendPoints.map(item=>item.expenses))} fill="none" stroke="var(--report-expenses)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="7 5"/>{trendPoints.map((item,index)=>showTrendMarker(index) ? <g key={'e'+item.key}><circle cx={chartX(index)} cy={chartY(item.expenses)} r="4" fill="var(--report-expenses)"><title>{item.label} — المصروفات: {formatMoney(item.expenses)}</title></circle></g> : null)}</>}
                  {profitTrendVisible && <>{profitSegments.map((segment,index) => <polyline key={index} points={segment.join(' ')} fill="none" stroke="var(--report-profit)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="3 5"/>)}{trendPoints.map((item,index)=>item.profitAvailable && (showTrendMarker(index) || !trendPoints[index - 1]?.profitAvailable || !trendPoints[index + 1]?.profitAvailable) ? <circle key={'p'+item.key} cx={chartX(index)} cy={chartY(item.profit)} r="3.5" fill="var(--report-profit)"><title>{item.label} — الربح التقديري: {formatMoney(item.profit)}</title></circle> : null)}</>}
                  {selectedTrend && <g aria-hidden="true" pointerEvents="none"><line x1={chartX(selectedTrendIndex)} x2={chartX(selectedTrendIndex)} y1="25" y2="190" stroke="var(--control-focus)" strokeWidth="1.5" strokeDasharray="4 4"/>{visibleTrend.sales && <circle cx={chartX(selectedTrendIndex)} cy={chartY(selectedTrend.netSales)} r="7" fill="var(--ds-surface)" stroke="var(--report-sales)" strokeWidth="3"/>}{visibleTrend.expenses && <circle cx={chartX(selectedTrendIndex)} cy={chartY(selectedTrend.expenses)} r="6" fill="var(--ds-surface)" stroke="var(--report-expenses)" strokeWidth="3"/>}{profitTrendVisible && selectedTrend.profitAvailable && <circle cx={chartX(selectedTrendIndex)} cy={chartY(selectedTrend.profit)} r="6" fill="var(--ds-surface)" stroke="var(--report-profit)" strokeWidth="3"/>}</g>}
                  {trendPoints.map((item,index)=>index !== 0 && index !== trendPoints.length - 1 && (index % chartLabelStep !== 0 || trendPoints.length - 1 - index < chartLabelStep) ? null : <text key={item.key} x={chartX(index)} y="210" textAnchor="middle" fontSize="11" fill="var(--ds-muted)">{item.label}</text>)}
                </svg>
              </div>
            )}
            {selectedTrend && <ReportTrendInspector points={trendPoints} selectedIndex={selectedTrendIndex} onSelect={selectTrend} profitAvailable={report.profitAvailable} />}
            {trendPoints.length > 0 && (
              <details open={trendDetailsOpen} onToggle={event => setTrendDetailsOpen(event.currentTarget.open)} className="mt-4 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <summary className="report-trend-summary min-h-11 cursor-pointer py-3 text-sm font-bold">قراءة الأرقام الدقيقة للرسم ({trendPoints.length})</summary>
                {trendDetailsOpen && <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول الأرقام الدقيقة للرسم، قابل للتمرير أفقياً">
                  <table className="w-full text-start text-xs tabular-nums">
                    <caption className="sr-only">قيم المبيعات والمصروفات والربح حسب الفترة</caption>
                    <thead><tr className="border-b dark:border-slate-700"><th scope="col" className="p-2">الفترة</th><th scope="col" className="p-2">المبيعات</th><th scope="col" className="p-2">المصروفات</th><th scope="col" className="p-2">الربح التقديري</th></tr></thead>
                    <tbody>{trendPoints.map(item => <tr key={item.key} className="border-b dark:border-slate-700"><th scope="row" className="p-2 font-medium">{item.label}</th><td className="p-2">{formatMoney(item.netSales)}</td><td className="p-2">{formatMoney(item.expenses)}</td><td className="p-2">{report.profitAvailable && item.profitAvailable ? formatMoney(item.profit) : 'غير متاح'}</td></tr>)}</tbody>
                  </table>
                </div>}
              </details>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500 dark:border-slate-700">
              <span>{report.profitAvailable ? 'الربح التقديري بعد تكلفة البضاعة والمصروفات والتالف وقبل الأجور.' : 'الربح الكلي غير متاح لعدم اكتمال تكاليف بعض الحركات؛ لم نعرض قيمة جزئية مضللة.'}</span>
              <span id="report-trend-description">اختر الفترة من أدوات القراءة أو افتح جدول الأرقام الدقيقة · الأرقام لا تمثل رصيد الصندوق</span>
            </div>
          </section>

          {showAdvancedReports && (
            <>
          <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-[#10243A]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-bold text-[#16324F] dark:text-slate-100">مقارنة بالفترة السابقة</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">فترة مساوية في عدد الأيام وتنتهي قبل بداية الفترة الحالية مباشرة.</p></div>
              {previousReport && <span className="text-xs text-slate-500">{previousReport.range.start} — {previousReport.range.end}</span>}
            </div>
            {comparisonUnavailable ? <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">تعذر إعداد المقارنة التاريخية؛ بقية التقرير متاحة دون تخمين أرقام سابقة.</p> : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                {comparisonRows.map((item) => {
                  const difference = item.current - item.previous
                  const percentage = item.previous === 0 ? null : difference / Math.abs(item.previous) * 100
                  return <article key={item.label} className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{item.label}</p>
                    <p className="mt-2 break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(item.current)}</p>
                    <p className="mt-1 break-words text-xs text-[var(--ds-muted)]">السابق: {formatMoney(item.previous)}</p>
                    <p className={'mt-2 text-xs font-bold tabular-nums ' + 'text-[var(--ds-ink)]'}>
                      {difference > 0 ? 'زيادة ' : difference < 0 ? 'انخفاض ' : 'دون تغيير '}{formatMoney(Math.abs(difference))}{percentage === null ? ' · لا توجد نسبة أساس' : ' · ' + (percentage > 0 ? '+' : '') + percentage.toFixed(1) + '%'}
                    </p>
                  </article>
                })}
              </div>
            )}
          </section>

          <section id="report-cashflow" tabIndex={-1} className="mt-6 grid gap-4 xl:grid-cols-2" aria-label="تحليلات مالية مرئية">
            <article className="ui-surface min-w-0 rounded-2xl p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div><h2 className="font-bold text-[#16324F] dark:text-slate-100">حركة النقد</h2><p className="mt-1 text-xs leading-6 text-slate-500">مقارنة المقبوضات والمدفوعات التشغيلية خلال الفترة، دون رصيد الافتتاح.</p></div>
                <Wallet aria-hidden="true" size={19} className="shrink-0 text-[#174B43] dark:text-emerald-200"/>
              </div>
              <div className="mt-5 space-y-4">
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2 text-xs"><span className="font-bold text-slate-600 dark:text-slate-300">الداخل للصندوق</span><strong className="break-words tabular-nums text-[var(--report-sales)]">{formatMoney(report.cashIn)}</strong></div>
                  <div className="h-3 overflow-hidden rounded-full bg-[var(--ds-surface-soft)]" role="img" aria-label={`الداخل للصندوق ${formatMoney(report.cashIn)}`}><div className="h-full rounded-full report-cash-bar bg-[var(--report-sales)] motion-safe:transition-[width] duration-500" style={{width:(report.cashIn/cashMovementMax*100)+'%'}}/></div>
                </div>
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2 text-xs"><span className="font-bold text-slate-600 dark:text-slate-300">الخارج من الصندوق</span><strong className="break-words tabular-nums text-[var(--report-expenses)]">{formatMoney(report.cashOut)}</strong></div>
                  <div className="h-3 overflow-hidden rounded-full bg-[var(--ds-surface-soft)]" role="img" aria-label={`الخارج من الصندوق ${formatMoney(report.cashOut)}`}><div className="h-full rounded-full report-cash-bar bg-[var(--report-expenses)] motion-safe:transition-[width] duration-500" style={{width:(report.cashOut/cashMovementMax*100)+'%'}}/></div>
                </div>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--ds-surface-soft)] p-3">
                <span className="text-xs font-semibold text-slate-500">صافي الحركة النقدية</span>
                <strong className={`text-sm tabular-nums ${report.netCashFlow < 0 ? 'text-[var(--danger)]' : 'text-[var(--report-sales)]'}`}>{formatMoney(report.netCashFlow)}</strong>
              </div>
            </article>
            <article className="ui-surface min-w-0 rounded-2xl p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div><h2 className="font-bold text-[#16324F] dark:text-slate-100">ربحية التصنيفات</h2><p className="mt-1 text-xs leading-6 text-slate-500">أعلى ستة تصنيفات حسب مجمل الربح المسجل قبل المصروفات العامة.</p></div>
                <TrendingUp aria-hidden="true" size={19} className="shrink-0 text-[#174B43] dark:text-emerald-200"/>
              </div>
              {categoryChartItems.length === 0 ? <p className="mt-5 rounded-xl border border-dashed border-[var(--ds-line)] p-5 text-center text-xs text-[var(--ds-muted)]">لا توجد بيانات ربحية للتصنيفات في هذه الفترة.</p> : (
                <div className="mt-5 space-y-4">
                  {categoryChartItems.map(item => {
                    const width = Math.abs(item.grossProfit) / categoryProfitSpan * 100
                    const left = item.grossProfit >= 0 ? categoryZeroPercent : categoryZeroPercent - width
                    return <div key={item.key}>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-xs"><span className="min-w-0 break-words font-bold text-slate-700 dark:text-slate-200">{item.name}</span><strong className={`min-w-0 break-words tabular-nums ${item.grossProfit < 0 ? 'text-[var(--danger)]' : 'text-[var(--report-sales)]'}`}>{formatMoney(item.grossProfit)}</strong></div>
                      <div className="relative h-3 overflow-hidden rounded-full bg-[var(--ds-surface-soft)]" style={{direction:'ltr'}} role="img" aria-label={`مجمل ربح ${item.name}: ${formatMoney(item.grossProfit)}`}>
                        <span className="absolute inset-y-0 w-px bg-slate-400/70 dark:bg-slate-300/50" style={{left:categoryZeroPercent+'%'}}/>
                        {item.grossProfit !== 0 && <span className={`absolute inset-y-0 rounded-full ${item.grossProfit < 0 ? 'bg-[var(--danger)]' : 'bg-[var(--report-sales)]'}`} style={{left:left+'%',width:width+'%'}}/>}
                      </div>
                    </div>
                  })}
                </div>
              )}
              <p className="mt-4 text-[10px] leading-5 text-slate-500">القيم السالبة تظهر يسار خط الصفر. لا يشمل هذا المؤشر توزيع المصروفات العامة على التصنيفات.</p>
            </article>
          </section>

          <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-[#10243A]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-[#16324F] dark:text-slate-100">مؤشرات وتنبيهات ذكية</h2>
              <span className="text-xs text-slate-500">مبنية على السجلات الفعلية، وليست توقعات</span>
            </div>
            {report.insights.length === 0 ? (
              <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-600 dark:bg-white/5 dark:text-slate-300">لا توجد مؤشرات تحتاج إلى انتباه في الفترة المحددة وفق البيانات المتاحة.</p>
            ) : (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {report.insights.map((item) => (
                  <article key={item.code} className={'min-w-0 rounded-xl border p-3 ' + (item.level === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100' : 'border-sky-200 bg-sky-50 text-sky-950 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-100')}>
                    <div className="flex items-start gap-2"><AlertTriangle aria-hidden="true" size={17} className="mt-0.5 shrink-0"/><div><h3 className="break-words text-sm font-bold">{item.title}</h3><p className="mt-1 break-words text-xs leading-6">{item.detail}</p></div></div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {report.lowStockAnalysis.length > 0 && (
            <section className="mt-6 overflow-hidden rounded-2xl border border-amber-200 bg-white dark:border-amber-800 dark:bg-[#10243A]">
              <div className="border-b border-amber-100 px-4 py-3 dark:border-amber-900">
                <h2 className="font-bold text-[#16324F] dark:text-slate-100">الأصناف والخيارات التي تحتاج إعادة طلب</h2>
                <p className="mt-1 text-xs text-slate-500">يقارن الرصيد الحالي بحد التنبيه المسجل لكل صنف أو خيار مثل المقاس واللون والموديل.</p>
              </div>
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول الأصناف التي تحتاج إعادة طلب، قابل للتمرير أفقياً">
                <table className="min-w-[620px] w-full text-start text-sm">
                  <thead><tr className="bg-amber-50 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                    <th scope="col" className="px-4 py-3 font-semibold">الصنف / الخيار</th><th scope="col" className="px-4 py-3 font-semibold">الرصيد الحالي</th><th scope="col" className="px-4 py-3 font-semibold">حد إعادة الطلب</th><th scope="col" className="px-4 py-3 font-semibold">النقص</th>
                  </tr></thead>
                  <tbody>{report.lowStockAnalysis.map(item => (
                    <tr key={item.key} className="border-t border-[var(--ds-line)]">
                      <td className="px-4 py-3 font-bold">{item.productName}{item.variantLabel && <span className="block text-xs font-normal text-slate-500">{item.variantLabel}</span>}</td>
                      <td className="px-4 py-3 tabular-nums">{item.quantity}</td><td className="px-4 py-3 tabular-nums">{item.reorderLevel}</td><td className="px-4 py-3 font-bold tabular-nums text-amber-700 dark:text-amber-300">{item.shortage}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </section>
          )}

            </>
          )}

          {report.hasUnknownCosts && (
            <div className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-7 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" role="status">
              <AlertTriangle className="mt-1 shrink-0" size={18}/>
              <p>{report.unknownCostLineCount > 0 ? `توجد ${report.unknownCostLineCount} أسطر بيع لأصناف لم تُسجل لها تكلفة معروفة. ` : ''}{store.activity === 'restaurant' && (report.restaurantSummary.invoiceCount > 0 || report.restaurantSummary.returnCount > 0) ? `توجد حركات مطعم بصافي ${formatMoney(report.unknownCostSalesTotal)} دون تكلفة وصفات موثقة. ` : store.activity !== 'restaurant' && !report.profitAvailable ? 'توجد حركات بيع إضافية دون تكلفة مكتملة. ' : ''}لا تعتمد على الربح التقديري قبل استكمال التكاليف. {store.activity === 'restaurant' ? 'مبيعات المطعم بلا تكلفة وصفات لا تدخل في حساب الربح الكلي.' : 'تأكد من اكتمال تكاليف الأصناف قبل اعتماد التقدير.'}</p>
            </div>
          )}

          {showAdvancedReports && (
            <>
          {store.activity === 'restaurant' && (report.restaurantSummary.invoiceCount > 0 || report.restaurantSummary.returnCount > 0) && (
            <section className="ui-surface mt-6 min-w-0 rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><h2 className="font-bold text-[#16324F] dark:text-slate-100">تحليل مبيعات المطعم</h2><p className="mt-1 text-xs text-[var(--ds-muted)]">الفواتير المرتبطة بطلبات المطعم فقط، مع فصل المرتجعات والإلغاءات.</p></div>
                <span className="text-xs text-[var(--ds-muted)]">{report.restaurantSummary.invoiceCount} فاتورة</span>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3"><p className="text-xs text-[var(--ds-muted)]">إجمالي مبيعات المطعم</p><p className="mt-1 break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.restaurantSummary.grossSales)}</p></div>
                <div className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3"><p className="text-xs text-[var(--ds-muted)]">مرتجعات وإلغاءات المطعم</p><p className="mt-1 break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.restaurantSummary.returnedSales)}</p></div>
                <div className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3"><p className="text-xs text-[var(--ds-muted)]">صافي مبيعات المطعم</p><p className="mt-1 break-words font-bold tabular-nums text-[var(--ds-ink)]">{formatMoney(report.restaurantSummary.netSales)}</p></div>
                <div className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3"><p className="text-xs text-[var(--ds-muted)]">عدد حركات الإرجاع</p><p className="mt-1 break-words font-bold tabular-nums text-[var(--ds-ink)]">{report.restaurantSummary.returnCount}</p></div>
              </div>
              <p className="mt-3 text-xs leading-6 text-amber-700 dark:text-amber-300">صافي مبيعات المطعم لا يدخل في ربح الأصناف؛ يلزم تسجيل تكلفة المكونات أو الوصفات قبل احتساب ربح المطعم.</p>
            </section>
          )}

          <section className="mt-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold text-[#16324F] dark:text-slate-100">تفاصيل الحركة المالية</h2>
              <span className="text-xs text-slate-400">حسب الفترة المحددة</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {cards.map(({ label, value, icon: Icon, tone }) => {
                const toneClasses = tone === 'green' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300'
                  : tone === 'amber' ? 'bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300'
                    : tone === 'red' ? 'bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-300'
                      : tone === 'navy' ? 'bg-[#EAF0F5] text-[#16324F] dark:bg-slate-400/10 dark:text-slate-200'
                        : 'bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300'
                return (
                  <article key={label} className="ui-surface min-w-0 rounded-2xl p-4">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</p>
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${toneClasses}`}><Icon size={17} aria-hidden="true"/></span>
                    </div>
                    <p className="mt-4 break-words text-lg font-bold tabular-nums tracking-tight text-[var(--ds-ink)]">{value}</p>
                  </article>
                )
              })}
            </div>
          </section>

          {report.payrollByEmployee !== null && (
            <section className="ui-surface mt-7 min-w-0 overflow-hidden rounded-3xl">
              <div className="border-b border-[var(--ds-line)] px-5 py-4">
                <h2 className="font-bold text-[#16324F] dark:text-slate-100">تفصيل أجور الموظفين</h2>
                <p className="mt-1 text-xs leading-6 text-slate-500">مصروف الأجور = الاستحقاقات والمكافآت ناقص الخصومات. المدفوعات والسلف تعرض منفصلة ولا تضاف مرة ثانية إلى المصروف.</p>
                <p className="mt-2 text-sm font-bold">إجمالي مصروف الأجور للفترة: {formatMoney(report.payrollExpense ?? 0)}</p>
              </div>
              {report.payrollByEmployee.length === 0 ? (
                <p className="m-4 rounded-2xl border border-dashed border-[var(--ds-line)] p-7 text-center text-sm text-[var(--ds-muted)]">لا توجد حركات أجور معتمدة في هذه الفترة.</p>
              ) : (
                <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول أجور الموظفين، قابل للتمرير أفقياً">
                  <table className="min-w-[900px] w-full text-start text-sm">
                    <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]">
                      <th scope="col" className="px-4 py-3 font-semibold">الموظف</th><th scope="col" className="px-4 py-3 font-semibold">الاستحقاقات</th><th scope="col" className="px-4 py-3 font-semibold">الخصومات</th><th scope="col" className="px-4 py-3 font-semibold">مصروف الأجور</th><th scope="col" className="px-4 py-3 font-semibold">المدفوع</th><th scope="col" className="px-4 py-3 font-semibold">السلف المصروفة</th><th scope="col" className="px-4 py-3 font-semibold">تسويات السلف</th><th scope="col" className="px-4 py-3 font-semibold">حركات</th>
                    </tr></thead>
                    <tbody>{report.payrollByEmployee.map((item) => (
                      <tr key={item.employeeId} className="border-t border-[var(--ds-line)]">
                        <th scope="row" className="px-4 py-3.5 text-start font-bold">{item.name}{item.jobTitle && <span className="block text-xs font-normal text-slate-500">{item.jobTitle}</span>}</th>
                        <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.earned)}</td>
                        <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.deductions)}</td>
                        <td className="px-4 py-3.5 font-bold tabular-nums">{formatMoney(item.payrollExpense)}</td>
                        <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.paid)}</td>
                        <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.advancesIssued)}</td>
                        <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.advanceRepayments + item.advanceRecoveries)}</td>
                        <td className="px-4 py-3.5 tabular-nums">{item.movementCount}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          <section className="ui-surface mt-7 min-w-0 overflow-hidden rounded-3xl">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--ds-line)] px-5 py-4">
              <div><h2 className="font-bold text-[#16324F] dark:text-slate-100">الكمية المباعة لكل صنف</h2><p className="mt-1 text-xs text-slate-500">الكميات المباعة بعد خصم المرتجعات؛ تفاصيل الخيارات تظهر في تحليل المقاسات والألوان والموديلات</p></div>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#EAF0F5] text-[#16324F] dark:bg-white/5 dark:text-slate-200"><Package size={19} aria-hidden="true"/></span>
            </div>
            {report.productQuantities.length === 0 ? (
              <p className="m-4 rounded-2xl border border-dashed border-[var(--ds-line)] p-8 text-center text-sm text-[var(--ds-muted)]">لا توجد مبيعات في هذه الفترة</p>
            ) : (
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول كميات المنتجات المباعة، قابل للتمرير أفقياً">
                <table className="min-w-full text-start text-sm">
                  <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]"><th scope="col" className="px-5 py-3 font-semibold">المنتج</th><th scope="col" className="px-5 py-3 font-semibold">الكمية الصافية</th></tr></thead>
                  <tbody>
                    {report.productQuantities.map((item) => (
                      <tr key={item.productId} className="border-t border-[var(--ds-line)]"><td className="px-5 py-3.5 font-medium text-slate-700 dark:text-slate-200">{item.name}</td><td className="px-5 py-3.5 font-bold tabular-nums text-[#16324F] dark:text-slate-100">{item.quantity}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {report.stockMovementAnalysis.length > 0 && (
            <section className="mt-7 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
              <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
                <h2 className="font-bold text-[#16324F] dark:text-slate-100">حركة المخزون حسب الصنف</h2>
                <p className="mt-1 text-xs leading-6 text-slate-500">صافي تغير الكمية والأثر المسجل في دفتر الحركة خلال الفترة؛ لا يمثل هذا الجدول رصيد المخزون الحالي.</p>
              </div>
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول حركة المخزون حسب الصنف، قابل للتمرير أفقياً">
                <table className="min-w-[1120px] w-full text-start text-sm">
                  <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]">
                    <th scope="col" className="px-3 py-3 font-semibold">الصنف</th><th scope="col" className="px-3 py-3 font-semibold">افتتاحي</th><th scope="col" className="px-3 py-3 font-semibold">شراء</th><th scope="col" className="px-3 py-3 font-semibold">بيع</th><th scope="col" className="px-3 py-3 font-semibold">مرتجع بيع</th><th scope="col" className="px-3 py-3 font-semibold">مرتجع شراء</th><th scope="col" className="px-3 py-3 font-semibold">تالف</th><th scope="col" className="px-3 py-3 font-semibold">جرد</th><th scope="col" className="px-3 py-3 font-semibold">إلغاء بيع</th><th scope="col" className="px-3 py-3 font-semibold">إلغاء شراء</th><th scope="col" className="px-3 py-3 font-semibold">صافي التغير</th><th scope="col" className="px-3 py-3 font-semibold">أثر التكلفة</th>
                  </tr></thead>
                  <tbody>{report.stockMovementAnalysis.map((item) => (
                    <tr key={item.productId} className="border-t border-[var(--ds-line)]">
                      <td className="px-3 py-3.5 font-bold">{item.productName}<span className="block text-[10px] font-normal text-slate-500">{item.movementCount} حركة</span></td>
                      <td className="px-3 py-3.5 tabular-nums">{item.byType.opening}</td><td className="px-3 py-3.5 tabular-nums">{item.byType.purchase}</td><td className="px-3 py-3.5 tabular-nums">{item.byType.sale}</td>
                      <td className="px-3 py-3.5 tabular-nums">{item.byType.sale_return}</td><td className="px-3 py-3.5 tabular-nums">{item.byType.purchase_return}</td><td className="px-3 py-3.5 tabular-nums">{item.byType.damage}</td>
                      <td className="px-3 py-3.5 tabular-nums">{item.byType.count}</td><td className="px-3 py-3.5 tabular-nums">{item.byType.sale_cancel}</td><td className="px-3 py-3.5 tabular-nums">{item.byType.purchase_cancel}</td>
                      <td className="px-3 py-3.5 font-bold tabular-nums">{item.quantityChange}</td><td className="px-3 py-3.5 tabular-nums">{formatMoney(item.costImpact)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </section>
          )}

          {report.variantStockMovementAnalysis.length > 0 && (
            <section className="mt-7 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
              <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
                <h2 className="font-bold text-[#16324F] dark:text-slate-100">حركة المخزون حسب المقاس واللون والموديل</h2>
                <p className="mt-1 text-xs leading-6 text-slate-500">تفصيل مستقل لكل خيار مسجل للمنتج؛ الأرقام تمثل الحركات خلال الفترة ولا تمثل الرصيد الحالي.</p>
              </div>
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول حركة المخزون حسب الخيارات، قابل للتمرير أفقياً">
                <table className="min-w-[980px] w-full text-start text-sm">
                  <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]">
                    <th scope="col" className="px-4 py-3 font-semibold">المنتج والخيار</th><th scope="col" className="px-4 py-3 font-semibold">شراء</th><th scope="col" className="px-4 py-3 font-semibold">بيع</th><th scope="col" className="px-4 py-3 font-semibold">مرتجع بيع</th><th scope="col" className="px-4 py-3 font-semibold">مرتجع شراء</th><th scope="col" className="px-4 py-3 font-semibold">تالف</th><th scope="col" className="px-4 py-3 font-semibold">جرد</th><th scope="col" className="px-4 py-3 font-semibold">صافي التغير</th><th scope="col" className="px-4 py-3 font-semibold">أثر التكلفة</th>
                  </tr></thead>
                  <tbody>{report.variantStockMovementAnalysis.map(item => (
                    <tr key={item.variantId} className="border-t border-[var(--ds-line)]">
                      <td className="px-4 py-3 font-bold">{item.productName}<span className="block text-xs font-normal text-slate-500">{item.variantLabel} · {item.movementCount} حركة</span></td>
                      <td className="px-4 py-3 tabular-nums">{item.byType.purchase}</td><td className="px-4 py-3 tabular-nums">{item.byType.sale}</td><td className="px-4 py-3 tabular-nums">{item.byType.sale_return}</td>
                      <td className="px-4 py-3 tabular-nums">{item.byType.purchase_return}</td><td className="px-4 py-3 tabular-nums">{item.byType.damage}</td><td className="px-4 py-3 tabular-nums">{item.byType.count}</td>
                      <td className="px-4 py-3 font-bold tabular-nums">{item.quantityChange}</td><td className="px-4 py-3 tabular-nums">{formatMoney(item.costImpact)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </section>
          )}

          <section className="mt-7 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
              <h2 className="font-bold text-[#16324F] dark:text-slate-100">الربحية حسب تصنيف المحل</h2>
              <p className="mt-1 text-xs leading-6 text-slate-500">تُحسب بعد خصم مرتجعات البيع وتكلفة البضاعة المرتجعة. الربح هنا قبل توزيع المصروفات العامة على التصنيفات.</p>
            </div>
            {report.categoryProfitability.length === 0 ? (
              <p className="m-4 rounded-2xl border border-dashed border-[var(--ds-line)] p-7 text-center text-sm text-[var(--ds-muted)]">لا توجد حركة أصناف في هذه الفترة</p>
            ) : (
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول الربحية حسب التصنيف، قابل للتمرير أفقياً">
                <table className="min-w-[760px] w-full text-start text-sm">
                  <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]">
                    <th scope="col" className="px-4 py-3 font-semibold">التصنيف</th><th scope="col" className="px-4 py-3 font-semibold">صافي الكمية</th><th scope="col" className="px-4 py-3 font-semibold">صافي المبيعات</th><th scope="col" className="px-4 py-3 font-semibold">صافي التكلفة</th><th scope="col" className="px-4 py-3 font-semibold">مجمل الربح</th>
                  </tr></thead>
                  <tbody>{report.categoryProfitability.map((item) => (
                    <tr key={item.key} className="border-t border-[var(--ds-line)]">
                      <td className="px-4 py-3.5 font-bold text-slate-800 dark:text-slate-100">{item.name}{item.unknownCostLines > 0 && <span className="mr-2 rounded-full bg-amber-100 px-2 py-1 text-[10px] text-amber-800 dark:bg-amber-400/10 dark:text-amber-200">تكلفة ناقصة</span>}</td>
                      <td className="px-4 py-3.5 tabular-nums">{item.netQuantity}</td>
                      <td className="px-4 py-3.5 font-semibold tabular-nums">{formatMoney(item.netSales)}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.netCost)}</td>
                      <td className="px-4 py-3.5 font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{item.unknownCostLines > 0 ? 'تقديري · ' : ''}{formatMoney(item.grossProfit)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="mt-7 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
              <h2 className="font-bold text-[#16324F] dark:text-slate-100">ربحية كل خيار / مقاس / لون / موديل</h2>
              <p className="mt-1 text-xs leading-6 text-slate-500">يعرض كل خيار بصورة مستقلة، ويجمع مبيعاته ومرتجعاته وتكلفته خلال الفترة المحددة. المنتجات التي ليس لها خيارات تظهر كسطر مستقل.</p>
            </div>
            {report.variantProfitability.length === 0 ? (
              <p className="m-4 rounded-2xl border border-dashed border-[var(--ds-line)] p-7 text-center text-sm text-[var(--ds-muted)]">لا توجد مبيعات أو مرتجعات أصناف في هذه الفترة</p>
            ) : (
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول ربحية الخيارات، قابل للتمرير أفقياً">
                <table className="min-w-[850px] w-full text-start text-sm">
                  <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]">
                    <th scope="col" className="px-4 py-3 font-semibold">المنتج والخيار</th><th scope="col" className="px-4 py-3 font-semibold">التصنيف</th><th scope="col" className="px-4 py-3 font-semibold">صافي الكمية</th><th scope="col" className="px-4 py-3 font-semibold">صافي المبيعات</th><th scope="col" className="px-4 py-3 font-semibold">صافي التكلفة</th><th scope="col" className="px-4 py-3 font-semibold">مجمل الربح</th>
                  </tr></thead>
                  <tbody>{report.variantProfitability.map((item) => (
                    <tr key={item.key} className="border-t border-[var(--ds-line)]">
                      <td className="px-4 py-3.5 font-semibold text-slate-800 dark:text-slate-100">{item.name}{item.unknownCostLines > 0 && <span className="mr-2 rounded-full bg-amber-100 px-2 py-1 text-[10px] text-amber-800 dark:bg-amber-400/10 dark:text-amber-200">تكلفة ناقصة</span>}</td>
                      <td className="px-4 py-3.5 text-slate-500">{item.category}</td>
                      <td className="px-4 py-3.5 tabular-nums">{item.netQuantity}</td>
                      <td className="px-4 py-3.5 font-semibold tabular-nums">{formatMoney(item.netSales)}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.netCost)}</td>
                      <td className="px-4 py-3.5 font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{item.unknownCostLines > 0 ? 'تقديري · ' : ''}{formatMoney(item.grossProfit)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="mt-7 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
              <h2 className="font-bold text-[#16324F] dark:text-slate-100">تحليل الموردين</h2>
              <p className="mt-1 text-xs leading-6 text-slate-500">قيمة الفواتير والمرتجعات والمدفوع والآجل خلال الفترة المحددة، مرتبة حسب صافي التوريد.</p>
            </div>
            {report.supplierPurchaseAnalysis.length === 0 ? (
              <p className="m-4 rounded-2xl border border-dashed border-[var(--ds-line)] p-7 text-center text-sm text-[var(--ds-muted)]">لا توجد فواتير شراء مرتبطة بموردين في هذه الفترة</p>
            ) : (
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول تحليل الموردين، قابل للتمرير أفقياً">
                <table className="min-w-[850px] w-full text-start text-sm">
                  <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]">
                    <th scope="col" className="px-4 py-3 font-semibold">المورد</th><th scope="col" className="px-4 py-3 font-semibold">الفواتير</th><th scope="col" className="px-4 py-3 font-semibold">إجمالي الشراء</th><th scope="col" className="px-4 py-3 font-semibold">المرتجعات</th><th scope="col" className="px-4 py-3 font-semibold">الصافي</th><th scope="col" className="px-4 py-3 font-semibold">نقداً</th><th scope="col" className="px-4 py-3 font-semibold">آجل</th>
                  </tr></thead>
                  <tbody>{report.supplierPurchaseAnalysis.map((item) => (
                    <tr key={item.supplierId} className="border-t border-[var(--ds-line)]">
                      <td className="px-4 py-3.5 font-bold text-slate-800 dark:text-slate-100">{item.name}</td>
                      <td className="px-4 py-3.5 tabular-nums">{item.invoiceCount}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.purchaseAmount)}</td>
                      <td className="px-4 py-3.5 tabular-nums text-amber-700">{formatMoney(item.returnedAmount)}</td>
                      <td className="px-4 py-3.5 font-bold tabular-nums">{formatMoney(item.netPurchaseAmount)}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.cashPaid)}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.creditPaid)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="mt-7 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
              <h2 className="font-bold text-[#16324F] dark:text-slate-100">تحليل العملاء والمبيعات الآجلة</h2>
              <p className="mt-1 text-xs leading-6 text-slate-500">المبيعات والمرتجعات تخص الفترة المحددة؛ الرصيد الحالي يعرض ما تبقى على العميل الآن، وليس رصيده التاريخي في نهاية الفترة.</p>
            </div>
            {report.customerSalesAnalysis.length === 0 ? (
              <p className="m-4 rounded-2xl border border-dashed border-[var(--ds-line)] p-7 text-center text-sm text-[var(--ds-muted)]">لا توجد مبيعات آجلة أو أرصدة عملاء مسجلة في هذه الفترة.</p>
            ) : (
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول تحليل العملاء والمبيعات الآجلة، قابل للتمرير أفقياً">
                <table className="min-w-[900px] w-full text-start text-sm">
                  <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]">
                    <th scope="col" className="px-4 py-3 font-semibold">العميل</th><th scope="col" className="px-4 py-3 font-semibold">الفواتير</th><th scope="col" className="px-4 py-3 font-semibold">إجمالي المبيعات</th><th scope="col" className="px-4 py-3 font-semibold">المرتجعات</th><th scope="col" className="px-4 py-3 font-semibold">الصافي</th><th scope="col" className="px-4 py-3 font-semibold">مبيعات آجلة</th><th scope="col" className="px-4 py-3 font-semibold">الرصيد الحالي</th>
                  </tr></thead>
                  <tbody>{report.customerSalesAnalysis.map((item) => (
                    <tr key={item.customerId} className="border-t border-[var(--ds-line)]">
                      <td className="px-4 py-3.5 font-bold">{item.name}{item.phone && <span className="block text-xs font-normal text-slate-500">{item.phone}</span>}</td>
                      <td className="px-4 py-3.5 tabular-nums">{item.invoiceCount}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.grossSales)}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.returnedSales)}</td>
                      <td className="px-4 py-3.5 font-bold tabular-nums">{formatMoney(item.netSales)}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.creditSales)}</td>
                      <td className="px-4 py-3.5 font-bold tabular-nums">{formatMoney(item.currentBalance)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="mt-7 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
              <h2 className="font-bold text-[#16324F] dark:text-slate-100">تكلفة شراء الأصناف ومقارنة الموردين</h2>
              <p className="mt-1 text-xs leading-6 text-slate-500">متوسط تكلفة الوحدة محسوب من إجمالي قيمة السطر على الكمية المخزنية، مع فصل كل مقاس أو لون أو موديل. المقارنة مبنية على الموردين الذين سُجلت فواتيرهم في الفترة.</p>
            </div>
            {report.productPurchaseAnalysis.length === 0 ? (
              <p className="m-4 rounded-2xl border border-dashed border-[var(--ds-line)] p-7 text-center text-sm text-[var(--ds-muted)]">لا توجد مشتريات أصناف في هذه الفترة</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-700">
                {report.productPurchaseAnalysis.map((item) => (
                  <article key={item.key} className="px-5 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-bold text-slate-800 dark:text-slate-100">{item.productName}</h3>
                        <p className="mt-1 text-xs text-slate-500">{item.category} · {item.variantLabel}</p>
                      </div>
                      <div className="text-left">
                        <p className="text-[11px] text-slate-500">صافي قيمة الشراء</p>
                        <p className="font-bold tabular-nums text-[#16324F] dark:text-slate-100">{formatMoney(item.netAmount)}</p>
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="rounded-xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-[11px] text-slate-500">كمية الشراء</p><p className="mt-1 font-bold tabular-nums">{item.quantity}</p></div>
                      <div className="rounded-xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-[11px] text-slate-500">المرتجع</p><p className="mt-1 font-bold tabular-nums">{item.returnedQuantity}</p></div>
                      <div className="rounded-xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-[11px] text-slate-500">متوسط صافي تكلفة الوحدة · {item.costUnitLabel}</p><p className="mt-1 font-bold tabular-nums">{item.netQuantity > 0 ? formatMoney(item.averageUnitCost) : 'غير متاح'}</p></div>
                      <div className="rounded-xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-[11px] text-slate-500">موردون بصافي كمية موجب</p><p className="mt-1 font-bold tabular-nums">{item.supplierComparison.length}</p></div>
                    </div>
                    {item.supplierComparison.length > 0 && (
                      <div className="mt-3 rounded-xl border border-slate-100 p-3 dark:border-slate-700">
                        <p className="mb-2 text-xs font-bold text-slate-600 dark:text-slate-300">مقارنة تكلفة الموردين · الأقل تكلفة أولاً</p>
                        <div className="space-y-2">
                          {item.supplierComparison.map((supplier, index) => (
                            <div key={supplier.supplierId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                              <span className="font-medium text-slate-700 dark:text-slate-200">{supplier.name}{index === 0 && <span className="mr-2 rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-bold text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-200">الأقل تكلفة</span>}</span>
                              <span className="tabular-nums text-slate-600 dark:text-slate-300">{formatMoney(supplier.averageUnitCost)} {item.costUnitLabel} · {supplier.invoiceCount} فاتورة</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="mt-7 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
              <h2 className="font-bold text-[#16324F] dark:text-slate-100">سجل تغيّر تكلفة الشراء</h2>
              <p className="mt-1 text-xs leading-6 text-slate-500">آخر 100 سطر شراء ضمن الفترة، من الأحدث إلى الأقدم، مع المورد والتكلفة الفعلية للوحدة المخزنية.</p>
            </div>
            {report.purchaseCostHistory.length === 0 ? (
              <p className="m-4 rounded-2xl border border-dashed border-[var(--ds-line)] p-7 text-center text-sm text-[var(--ds-muted)]">لا يوجد سجل تكلفة لهذه الفترة</p>
            ) : (
              <div className="report-table-scroll min-w-0 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="جدول سجل تغيّر تكلفة الشراء، قابل للتمرير أفقياً">
                <table className="min-w-[720px] w-full text-start text-sm">
                  <thead><tr className="bg-[var(--ds-surface-soft)] text-xs text-[var(--ds-muted)]">
                    <th scope="col" className="px-4 py-3 font-semibold">التاريخ</th><th scope="col" className="px-4 py-3 font-semibold">الصنف والخيار</th><th scope="col" className="px-4 py-3 font-semibold">المورد</th><th scope="col" className="px-4 py-3 font-semibold">الكمية</th><th scope="col" className="px-4 py-3 font-semibold">تكلفة الوحدة (تكلفة الكيلو عند الشراء بالجرام)</th><th scope="col" className="px-4 py-3 font-semibold">الإجمالي</th>
                  </tr></thead>
                  <tbody>{report.purchaseCostHistory.map((item) => (
                    <tr key={item.key} className="border-t border-[var(--ds-line)]">
                      <td className="px-4 py-3.5 tabular-nums">{item.dateKey}</td>
                      <td className="px-4 py-3.5 font-semibold text-slate-800 dark:text-slate-100">{item.productName}<span className="block text-xs font-normal text-slate-500">{item.variantLabel}</span></td>
                      <td className="px-4 py-3.5">{item.supplierName}</td>
                      <td className="px-4 py-3.5 tabular-nums">{item.enteredQuantity} {item.enteredUnit}</td>
                      <td className="px-4 py-3.5 tabular-nums">{formatMoney(item.unitCost)}{item.enteredUnit === 'gram' ? ' / كيلو' : ''}</td>
                      <td className="px-4 py-3.5 font-bold tabular-nums">{formatMoney(item.lineTotal)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
            </>
          )}
        </>
      ) : null}
    </main>
  )
}
