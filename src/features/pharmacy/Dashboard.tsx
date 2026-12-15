import { PagedItems } from '../../components/PagedItems'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ChevronLeft,
  Boxes,
  CalendarClock,
  ShieldAlert,
  BarChart3,
  RotateCcw,
  HandCoins,
  CalendarDays,
  PackagePlus,
  Pill,
  ScanBarcode,
  Truck,
  Wallet,
} from 'lucide-react'
import { useExpiryNoticeDays } from '../../components/pharmacyExpiryPreference'
import { useReportDetails } from '../../components/reportDetails'
import { formatMoney as money } from '../../domain/money'
import { filterLot, inventory, title, type Workspace } from './workspace'
import { canOpenWorkspaceRoute } from '../../domain/workspacePermissions'
import { ReportsScreen } from '../reports/ReportsScreen'

const links = [
  { to: '/products', label: 'إضافة صنف', Icon: PackagePlus },
  { to: '/purchases', label: 'المشتريات', Icon: Truck },
  { to: '/inventory?filter=30', label: 'الصلاحية', Icon: CalendarDays },
  { to: '/inventory', label: 'التشغيلات', Icon: Boxes },
  { to: '/debts', label: 'العملاء والديون', Icon: HandCoins },
  { to: '/reports', label: 'التقارير', Icon: BarChart3 },
  { to: '/returns', label: 'المرتجعات', Icon: RotateCcw },
  { to: '/cash', label: 'الصندوق', Icon: Wallet },
]
const reminders = [
  ['expired', 'منتهية'],
  ['30', 'خلال 30 يوماً'],
  ['60', 'خلال 60 يوماً'],
  ['90', 'خلال 90 يوماً'],
  ['held', 'محجوزة'],
  ['recalled', 'مسحوبة'],
]
export function Dashboard({ w }: { w: Workspace }) {
  const { lots, low } = inventory(w)
  const expiryDays = useExpiryNoticeDays(w.store.id)
  const [selected, pick] = useState(6)
  const trend = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(Date.parse(w.today) + (i - 6) * 86400000).toISOString().slice(0, 10)
    const amount =
      w.sales.filter((s) => s.dateKey === day).reduce((sum, s) => sum + s.total, 0) -
      w.returns.filter((s) => s.dateKey === day).reduce((sum, s) => sum + s.totalAmount, 0)
    return { day, amount }
  })
  const min = Math.min(0, ...trend.map(t => t.amount))
  const max = Math.max(0, ...trend.map(t => t.amount))
  const points = trend.map((t, i) => [8 + i * 47, 8 + (max - t.amount) / Math.max(max - min, 1) * 54])
  const zeroY = 8 + max / Math.max(max - min, 1) * 54
  const can = (to: string) => canOpenWorkspaceRoute(w.store.role, to.split('?')[0])
  const metrics = [
    { to: '/products', label: 'الأدوية المسجلة', value: w.products.filter(p => p.category === 'دواء').length, Icon: Pill, tone: 'medicine' },
    { to: '/inventory?filter=low', label: w.snapshot ? 'مخزون منخفض' : 'نواقص دفترية', value: low.length, Icon: Boxes, tone: 'stock' },
    { to: '/inventory?filter=' + expiryDays, label: 'قريبة الانتهاء · ' + expiryDays + ' يوماً', value: w.snapshot ? lots.filter(l => filterLot(l, w.today, String(expiryDays))).length : '—', Icon: CalendarClock, tone: 'expiry' },
    { to: '/inventory?filter=expired', label: 'منتهية الصلاحية', value: w.snapshot ? lots.filter(l => filterLot(l, w.today, 'expired')).length : '—', Icon: ShieldAlert, tone: 'danger' },
  ]
  const attention = reminders.map(([key, label]) => ({
    key,
    label,
    n: lots.filter((l) => filterLot(l, w.today, key)).length,
  }))
  return (
    <div className="ph-stack ph-home">
      <section className="ph-hero" aria-label="ملخص مبيعات الصيدلية">
        <div className="ph-stack">
          <span className="ph-eyebrow"><Activity size={19} aria-hidden="true" /> دفتر المحل الذكي</span>
          <h2 className="ph-store-name">{w.store.name}</h2>
          <span>صافي مبيعات اليوم</span>
          <strong className="ph-amount"><bdi>{w.stats ? money(w.stats.sales) : '—'}</bdi></strong>
          {!w.snapshot && <span className="ph-local-label">البيانات المالية من السجل المحلي</span>}
        </div>
        <div className="ph-trend">
          <div className="ph-row">
            <span>صافي المبيعات · {trend[selected].day.slice(5)}</span>
            <b><bdi>{money(trend[selected].amount)}</bdi></b>
          </div>
          <svg className="ph-trend-line" viewBox="0 0 298 70" role="img" aria-label="اتجاه صافي المبيعات في آخر سبعة أيام">
            <line x1="8" y1={zeroY} x2="290" y2={zeroY} stroke="currentColor" opacity=".4" strokeDasharray="4 4" />
            <line x1={points[selected][0]} y1="4" x2={points[selected][0]} y2="66" stroke="currentColor" strokeDasharray="3 4" opacity=".45" />
            <polyline points={points.map(p => p.join(',')).join(' ')} fill="none" stroke="var(--storefront-graphic)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
            {points.map(([x,y], i) => <circle key={i} cx={x} cy={y} r={i === selected ? 4 : 2.5} fill={i === selected ? 'white' : 'var(--storefront-graphic)'} />)}
          </svg>
          <div className="ph-bars ph-trend-days" dir="ltr">
            {trend.map(({ day, amount }, i) => (
              <button key={day} type="button" aria-label={day + ' ' + money(amount)} aria-pressed={i === selected} onClick={() => pick(i)}>
                {day.slice(-2)}
              </button>
            ))}
          </div>
        </div>
      </section>
      <section className="ph-home-metrics" aria-label="مؤشرات الصيدلية">
        {metrics.filter(m => can(m.to)).map(({to, label, value, Icon, tone}) => (
          <Link key={to} to={to} className="ph-home-metric" data-tone={tone}>
            <span className="ph-metric-icon"><Icon size={23} aria-hidden="true" /></span>
            <span>{label}</span>
            <strong>{value}</strong>
          </Link>
        ))}
      </section>

      {can('/pos') && <Link className="ph-home-sale" to="/pos">
        <span className="ph-sale-icon"><ScanBarcode size={27} aria-hidden="true" /></span>
        <span><strong>بيع سريع</strong><small>ابحث عن الدواء أو امسح الباركود</small></span>
        <ChevronLeft size={20} aria-hidden="true" />
      </Link>}
      <section aria-labelledby="ph-actions-title">
        <h2 id="ph-actions-title" className="ph-home-heading">العمليات اليومية</h2>
        <div className="ph-actions">
          {links.map(link=>link.to==='/inventory?filter=30'?{...link,to:'/inventory?filter='+expiryDays}:link).filter(link => can(link.to)).map(({to, label, Icon}) => (
            <Link key={to} to={to}><Icon size={23} aria-hidden="true" />{label}</Link>
          ))}
        </div>
      </section>
      <section className="ph-home-finances" aria-label="الملخص المالي">
        {can('/reports') && <Link to="/reports" className="ph-home-metric" data-tone="medicine">
          <span>ربح اليوم المسجل</span><strong><bdi>{w.stats ? money(w.stats.profit) : '—'}</bdi></strong>
        </Link>}
        {can('/cash') && <Link to="/cash" className="ph-home-metric" data-tone="stock">
          <span>رصيد الصندوق · {w.closed ? 'مغلق' : 'مفتوح'}</span><strong><bdi>{w.stats ? money(w.stats.cash) : '—'}</bdi></strong>
        </Link>}
      </section>
      <div className="ph-split">
        <section className="ph-panel">
          <h2>
            <Pill size={19} /> حالة المخزون
          </h2>
          <div className="ph-stats">
            <Link to="/products">
              <strong>{w.products.filter((p) => p.category === 'دواء').length}</strong>دواء مسجّل
            </Link>
            <Link to="/inventory?filter=low">
              <strong>{low.length}</strong>
              {w.snapshot ? 'نواقص المتاح' : 'نواقص دفترية'}
            </Link>
          </div>
          <div className="ph-row">
            <h3>الصلاحية والحجز</h3>
            <small>عدد التشغيلات</small>
          </div>
          {attention.map(({ key, label, n }) => (
            <Link key={key} className="ph-meter" to={'/inventory?filter=' + key}>
              <span>{label}</span>
              <span className="ph-track">
                <i
                  style={{ width: (n / Math.max(lots.filter((l) => l.quantity > 0).length, 1)) * 100 + '%' }}
                />
              </span>
              <b>{w.snapshot ? n : '—'}</b>
            </Link>
          ))}
        </section>
        <section className="ph-panel">
          <h2>
            <Truck size={19} /> آخر المشتريات
          </h2>
          {!w.purchases.length && <p>تظهر هنا الفواتير بعد تسجيل أول توريد.</p>}
          {w.purchases.slice(0, 5).map((p) => (
            <Link to="/inventory" className="ph-row" key={p.id}>
              <span>
                {w.suppliers.find((s) => s.id === p.supplierId)?.name}
                <small>
                  {p.dateKey} · {p.lines.length} أسطر · {lots.find((l) => l.purchaseId === p.id)?.invoice}
                </small>
              </span>
              <b>{money(p.total)}</b>
            </Link>
          ))}
          <Link className="ph-btn" to="/purchases">
            <PackagePlus size={18} /> فاتورة شراء جديدة
          </Link>
        </section>
      </div>
    </div>
  )
}

export function PharmacyReports({ w }: { w: Workspace }) {
  const [advanced, toggle] = useReportDetails(w.store.id)
  const expiryDays = useExpiryNoticeDays(w.store.id)
  const byId = useMemo(() => new Map(w.products.map(p => [p.id, p])), [w.products])
  const purchasesBySupplier = useMemo(() => {
    const amounts = new Map<string, number>()
    for (const p of w.purchases) {
      if (p.supplierId !== undefined) amounts.set(p.supplierId, (amounts.get(p.supplierId) ?? 0) + p.total)
    }
    return amounts
  }, [w.purchases])
  const ranking = useMemo(() => {
    const totals = new Map<string, { quantity: number; amount: number }>()
    for (const p of w.products) if (p.category === 'دواء') totals.set(p.id, { quantity: 0, amount: 0 })
    for (const s of w.sales)
      for (const l of s.lines) {
        const row = totals.get(l.productId)
        if (row) {
          row.quantity += l.quantity
          row.amount += l.lineTotal
        }
      }
    for (const s of w.returns)
      for (const l of s.lines) {
        const row = totals.get(l.productId)
        if (row) {
          row.quantity -= l.quantity
          row.amount -= l.amount
        }
      }
    return [...totals].sort((a, b) => b[1].quantity - a[1].quantity)
  }, [w.products, w.sales, w.returns])
  return (
    <>
      <section className="ph-panel ph-report-summary">
        <div className="ph-row">
          <h2>حركة الأدوية · كامل السجل المحلي</h2>
          <button className="ph-btn" aria-pressed={advanced} onClick={() => toggle(!advanced)}>
            {advanced ? 'إخفاء التفاصيل' : 'عرض التفاصيل'}
          </button>
        </div>
        <div className="ph-tabs">
          <Link to="/inventory">حسب التشغيلة</Link>
          <Link to={'/inventory?filter='+expiryDays}>قريبة الانتهاء</Link>
          <Link to="/inventory?filter=expired">منتهية</Link>
          <Link to="/inventory?filter=low">النواقص</Link>
        </div>
        <div className="ph-report-metrics">
          <div><small>صافي مبيعات الأدوية · كامل السجل المحلي</small><b>{money(ranking.reduce((sum, [, row]) => sum + row.amount, 0))}</b></div>
          <div><small>خسائر إتلاف اليوم</small><b>{money(w.stats!.damage)}</b></div>
        </div>
        <PagedItems key={String(advanced)} items={advanced ? ranking : ranking.filter((_, i) => i === 0 || i === ranking.length - 1)}>
          {([id, row]) => (
            <div key={id} className="ph-row">
              <span>
                {id === ranking[0][0] ? 'الأكثر حركة · ' : id === ranking.at(-1)![0] ? 'الأقل حركة · ' : ''}
                {title(byId.get(id))}
              </span>
              <span>
                {row.quantity} وحدة · {money(row.amount)}
              </span>
            </div>
          )}
        </PagedItems>
        {advanced && (
          <>
            <h3>توريدات الموردين وأرصدتهم</h3>
            <PagedItems items={w.suppliers}>{s => (
              <div key={s.id} className="ph-row">
                <span>{s.name}</span>
                <span>
                  {money(purchasesBySupplier.get(s.id) ?? 0)} ·
                  الرصيد {money(s.balance)}
                </span>
              </div>
            )}</PagedItems>
          </>
        )}
      </section>
      <ReportsScreen store={w.store} />
    </>
  )
}
