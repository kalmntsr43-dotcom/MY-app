import { ChevronRight, ChevronLeft, TrendingUp, Banknote, Wallet } from 'lucide-react'
import type { buildStoreReport } from '../../domain/reports'
import { formatMoney } from '../../domain/money'

type Point = Awaited<ReturnType<typeof buildStoreReport>>['dailyTrend'][number]
interface Props {
  points: readonly Point[]
  selectedIndex: number
  onSelect: (index: number) => void
  profitAvailable: boolean
}

/** Read-only exploration of the domain report: no financial calculation or fabricated series. */
export function ReportTrendInspector({ points, selectedIndex, onSelect, profitAvailable }: Props) {
  const point = points[selectedIndex]
  if (!point) return null
  const metrics = [
    { label: 'صافي المبيعات', value: formatMoney(point.netSales), Icon: TrendingUp, color: 'var(--report-sales)' },
    { label: 'المصروفات', value: formatMoney(point.expenses), Icon: Banknote, color: 'var(--report-expenses)' },
    { label: 'الربح التقديري قبل الأجور', value: profitAvailable && point.profitAvailable ? formatMoney(point.profit) : 'غير متاح', Icon: Wallet, color: 'var(--report-profit)' },
  ]
  return <div className="mt-4 min-w-0 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-black text-[var(--ds-ink)]">استكشف الفترة</h3>
      <span className="text-xs tabular-nums text-[var(--ds-muted)]">{selectedIndex + 1} / {points.length}</span>
    </div>
    <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 print:hidden">
      <button type="button" className="ui-button ui-button-secondary" aria-label="الفترة السابقة" disabled={selectedIndex === 0} onClick={() => onSelect(selectedIndex - 1)}><ChevronRight size={20} aria-hidden="true"/></button>
      <select className="ui-field min-w-0 text-sm" aria-label="اختر فترة الرسم" value={selectedIndex} onChange={event => onSelect(Number(event.target.value))}>
        {points.map((item,index) => <option key={item.key} value={index}>{item.start === item.end ? item.start : item.start + ' — ' + item.end}</option>)}
      </select>
      <button type="button" className="ui-button ui-button-secondary" aria-label="الفترة التالية" disabled={selectedIndex >= points.length - 1} onClick={() => onSelect(selectedIndex + 1)}><ChevronLeft size={20} aria-hidden="true"/></button>
    </div>
    {points.length > 1 && <label className="mt-3 block text-xs font-semibold text-[var(--ds-muted)] print:hidden">تحرك بين الفترات
      <input type="range" dir="rtl" min={0} max={points.length - 1} step={1} value={selectedIndex} onChange={event => onSelect(Number(event.target.value))} aria-valuetext={point.start + ' إلى ' + point.end} className="mt-1 block min-h-11 w-full accent-[var(--control-primary)]" />
    </label>}
    <div className="mt-3 grid gap-2 sm:grid-cols-3" aria-live="polite" aria-atomic="true">
      <p className="text-xs text-[var(--ds-muted)] sm:col-span-3">من {point.start} إلى {point.end}</p>
      {metrics.map(({label,value,Icon,color}) => <article key={label} className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface)] p-3">
        <div className="flex items-center gap-2"><span className="ui-depth-icon ui-depth-icon--metric" data-kind={color === "var(--report-sales)" ? "collect" : color === "var(--report-expenses)" ? "expense" : "menu"} aria-hidden="true"><Icon /></span><p className="text-xs font-semibold text-[var(--ds-muted)]">{label}</p></div>
        <p className="mt-2 break-words text-lg font-black tabular-nums text-[var(--ds-ink)]">{value}</p>
      </article>)}
    </div>
    <p className="mt-3 text-xs leading-6 text-[var(--ds-muted)]">الأرقام من سجلات الفترة المختارة، وليست رصيداً نقدياً أو توقعات مستقبلية.</p>
  </div>
}
