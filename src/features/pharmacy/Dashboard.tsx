import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowUpLeft,
  CalendarDays,
  PackagePlus,
  Pill,
  ScanBarcode,
  Truck,
  Wallet,
} from 'lucide-react'
import { useReportDetails } from '../../components/reportDetails'
import { formatMoney as money } from '../../domain/money'
import { filterLot, inventory, title, type Workspace } from './workspace'
import { ReportsScreen } from '../reports/ReportsScreen'

const links = [
  { to: '/pos', label: 'بيع سريع', Icon: ScanBarcode },
  { to: '/products', label: 'إضافة صنف', Icon: PackagePlus },
  { to: '/purchases', label: 'توريد', Icon: Truck },
  { to: '/inventory', label: 'التشغيلات', Icon: CalendarDays },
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
  const [selected, pick] = useState(6)
  const trend = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(Date.parse(w.today) + (i - 6) * 86400000).toISOString().slice(0, 10)
    const amount =
      w.sales.filter((s) => s.dateKey === day).reduce((sum, s) => sum + s.total, 0) -
      w.returns.filter((s) => s.dateKey === day).reduce((sum, s) => sum + s.totalAmount, 0)
    return { day, amount }
  })
  const max = Math.max(...trend.map((t) => Math.abs(t.amount)), 1)
  const attention = reminders.map(([key, label]) => ({
    key,
    label,
    n: lots.filter((l) => filterLot(l, w.today, key)).length,
  }))
  return (
    <div className="ph-stack">
      <div className="ph-hero">
        <div className="ph-stack">
          <span className="ph-eyebrow">
            <Activity size={19} /> صافي مبيعات اليوم
          </span>
          <strong className="ph-amount">{money(w.stats!.sales)}</strong>
          <div className="ph-vitals">
            <Link to="/reports">
              ربح اليوم<b>{money(w.stats!.profit)}</b>
            </Link>
            <Link to="/cash">
              <Wallet size={15} /> الصندوق · {w.closed ? 'مغلق' : 'مفتوح'}
              <b>{money(w.stats!.cash)}</b>
            </Link>
          </div>
        </div>
        <div className="ph-trend">
          <div className="ph-row">
            <span>صافي المبيعات · {trend[selected].day.slice(5)}</span>
            <b>{money(trend[selected].amount)}</b>
          </div>
          <div className="ph-bars" dir="ltr">
            {trend.map(({ day, amount }, i) => (
              <button
                key={day}
                aria-label={day + ' ' + money(amount)}
                aria-pressed={i === selected}
                onClick={() => pick(i)}
              >
                <span>
                  <i
                    style={{ height: (Math.abs(amount) / max) * 100 + '%' }}
                    className={amount < 0 ? 'ph-negative' : ''}
                  />
                </span>
                {day.slice(-2)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="ph-actions">
        {links.map(({ to, label, Icon }) => (
          <Link key={to} to={to}>
            <Icon size={22} />
            {label}
            <ArrowUpLeft size={15} />
          </Link>
        ))}
      </div>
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
  const ranking = [...totals].sort((a, b) => b[1].quantity - a[1].quantity)
  return (
    <>
      <section className="ph-panel">
        <div className="ph-row">
          <h2>حركة الأدوية · كامل السجل المحلي</h2>
          <button className="ph-btn" aria-pressed={advanced} onClick={() => toggle(!advanced)}>
            {advanced ? 'إخفاء التفاصيل' : 'عرض التفاصيل'}
          </button>
        </div>
        <div className="ph-tabs">
          <Link to="/inventory">حسب التشغيلة</Link>
          <Link to="/inventory?filter=30">قريبة الانتهاء</Link>
          <Link to="/inventory?filter=expired">منتهية</Link>
          <Link to="/inventory?filter=low">النواقص</Link>
        </div>
        <p>
          صافي مبيعات الأدوية {money(ranking.reduce((sum, [, row]) => sum + row.amount, 0))} · خسائر إتلاف
          اليوم {money(w.stats!.damage)}
        </p>
        {(advanced ? ranking : ranking.filter((_, i) => i === 0 || i === ranking.length - 1)).map(
          ([id, row]) => (
            <div key={id} className="ph-row">
              <span>
                {id === ranking[0][0] ? 'الأكثر حركة · ' : id === ranking.at(-1)![0] ? 'الأقل حركة · ' : ''}
                {title(w.products.find((p) => p.id === id))}
              </span>
              <span>
                {row.quantity} وحدة · {money(row.amount)}
              </span>
            </div>
          ),
        )}
        {advanced && (
          <>
            <h3>توريدات الموردين وأرصدتهم</h3>
            {w.suppliers.map((s) => (
              <div key={s.id} className="ph-row">
                <span>{s.name}</span>
                <span>
                  {money(w.purchases.filter((p) => p.supplierId === s.id).reduce((a, p) => a + p.total, 0))} ·
                  الرصيد {money(s.balance)}
                </span>
              </div>
            ))}
          </>
        )}
      </section>
      <ReportsScreen store={w.store} />
    </>
  )
}
