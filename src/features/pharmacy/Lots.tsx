import { PagedItems } from '../../components/PagedItems'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Link } from 'react-router-dom'
import { CalendarClock, ShieldCheck } from 'lucide-react'
import type { Allocation } from '../../data/pharmacyCloud'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import { days, matches, type Lot } from '../../domain/pharmacy'
import { filterLot, filters, inventory, statusNames, title, type Workspace } from './workspace'

const actions = {
  hold: 'حجز',
  recall: 'سحب',
  damage: 'توثيق الإتلاف',
  count: 'تسوية الجرد',
  supplierReturn: 'إرجاع للمورد',
  return: 'مرتجع بيع إلى الحجز',
}
type Action = keyof typeof actions

function Adjustment({ w, lot, sale }: { w: Workspace; lot: Lot; sale?: Allocation }) {
  const [kind, setKind] = useState<Action>(sale ? 'return' : 'count')
  const [q, set] = useState('')
  const [note, reason] = useState('')
  const [credit, setCredit] = useState(false)
  const choices: Action[] = sale ? ['return'] : ['count', 'damage']
  if (!sale && lot.status !== 'damaged') {
    if (lot.status === 'active') choices.push('hold')
    if (lot.status !== 'recalled') choices.push('recall')
    if (!lot.original) choices.push('supplierReturn')
  }
  const fixed = kind === 'hold' || kind === 'recall'
  return (
    <form
      className="ph-focus ph-stack"
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          const quantity = fixed ? 0 : parseIntegerAmount(q)
          if (quantity < 0 || (!fixed && kind !== 'count' && !quantity) || !choices.includes(kind))
            throw new Error('تحقق من الكمية والإجراء')
          if (sale && (quantity > sale.quantity - sale.returned || quantity % sale.factor))
            throw new Error('راجع كمية المرتجع ووحدة البيع الأصلية')
          const done = await w.submit({
            kind,
            lot: lot.id,
            expected: lot.quantity,
            status: lot.status,
            quantity,
            note: note.trim(),
            today: w.today,
            payment: credit ? 'credit' : 'cash',
            line: sale?.line,
          })
          if (done) {
            set('')
            reason('')
          }
        } catch (err) {
          w.warn((err as Error).message)
        }
      }}
    >
      <div className="ph-fields">
        {!sale && (
          <label>
            الإجراء
            <select className="ui-field" value={kind} onChange={(e) => setKind(e.target.value as Action)}>
              {choices.map((c) => (
                <option key={c} value={c}>
                  {actions[c]}
                </option>
              ))}
            </select>
          </label>
        )}
        {!fixed && (
          <label>
            {kind === 'count' ? 'العدد الفعلي للتشغيلة' : 'الكمية بالوحدة الأساسية'}
            <input className="ui-field" inputMode="numeric" value={q} onChange={(e) => set(e.target.value)} />
          </label>
        )}
        {(sale || kind === 'supplierReturn') && (
          <label>
            التسوية
            <select
              className="ui-field"
              value={credit ? 'credit' : 'cash'}
              onChange={(e) => setCredit(e.target.value === 'credit')}
            >
              <option value="cash">نقداً</option>
              <option value="credit">خصم من الدين</option>
            </select>
          </label>
        )}
        <label>
          سبب الإجراء
          <input
            className="ui-field"
            required
            maxLength={300}
            value={note}
            onChange={(e) => reason(e.target.value)}
          />
        </label>
      </div>
      {(sale || kind === 'count') && <p>تُحجز المرتجعات وزيادات الجرد ولا تدخل في المتاح للصرف.</p>}
      <button className="ph-btn main" disabled={!w.ready || !note.trim() || (!fixed && !q)}>
        تأكيد {actions[kind]}
      </button>
    </form>
  )
}

export function Lots({ w }: { w: Workspace }) {
  const [params, setParams] = useSearchParams()
  const [query, set] = useState('')
  const key = params.get('filter') || 'all'
  const { products, today, snapshot } = w
  const { lots, low, risk, available } = useMemo(() => inventory({ products, today, snapshot }), [products, today, snapshot])
  const byId = useMemo(() => new Map(products.map(p => [p.id, p])), [products])
  const suppliers = useMemo(() => new Map(w.suppliers.map(s => [s.id, s])), [w.suppliers])
  const shown = lots.filter((l) => {
    const p = byId.get(l.productId)
    return (
      filterLot(l, w.today, key) &&
      (l.number.includes(query) || l.serial?.includes(query) || (!!p && matches(p, query)))
    )
  })
  return (
    <section className="ph-panel ph-stack">
      <div className="ph-row">
        <h2>
          <CalendarClock size={20} /> مراقبة الصلاحية
        </h2>
        <span>
          تكلفة التوريد المعرّضة للخسارة{' '}
          <strong>
            {w.snapshot ? formatMoney(risk.reduce((n, l) => n + l.quantity * (l.cost ?? 0), 0)) : '—'}
          </strong>
        </span>
      </div>
      <p>
        تشمل المنتهي والمحجوز والمسحوب وما ينتهي خلال 90 يوماً. يُحسب كل رصيد مرة واحدة. يتوقف الصرف مع بداية
        يوم الانتهاء بتوقيت عدن.
      </p>
      <div className="ph-tabs">
        {Object.entries(filters).map(([id, name]) => (
          <button key={id} aria-pressed={id === key} onClick={() => setParams({ filter: id })}>
            {name}{' '}
            {w.snapshot
              ? id === 'low'
                ? low.length
                : lots.filter((l) => filterLot(l, w.today, id)).length
              : '—'}
          </button>
        ))}
      </div>
      <input
        className="ui-field"
        type="search"
        value={query}
        onChange={(e) => set(e.target.value)}
        placeholder="الصنف أو رقم التشغيلة"
      />
      {key === 'low'
        ? <PagedItems key={JSON.stringify([key, query])} items={low.filter(p => matches(p, query))}>{p => (
              <div className="ph-row" key={p.id}>
                {title(p)}
                <span>
                  {w.snapshot ? available.get(p.id) || 0 : p.quantity} / حد {p.reorderLevel}
                </span>
                <Link className="ph-link" to="/purchases">
                  توريد
                </Link>
              </div>
            )}</PagedItems>
        : <PagedItems key={JSON.stringify([key, query])} items={shown}>{l => {
            const p = byId.get(l.productId)
            const left = days(l.expires, w.today)
            return (
              <details key={l.id}>
                <summary>
                  <span>
                    {title(p)} · <bdi>{l.number}</bdi> · {l.quantity} {p?.attributes?.base}
                  </span>
                  <span className="ph-tag">
                    {l.status === 'active' && (!l.quantity || left <= 0)
                      ? 'غير متاحة'
                      : statusNames[l.status]}{' '}
                    · {left <= 0 ? 'منتهية' : left + ' يوم'} · {l.expires}
                  </span>
                </summary>
                <p>
                  المورد {(l.supplierId ? suppliers.get(l.supplierId) : undefined)?.name} · فاتورة {l.invoice} · تكلفة
                  الوحدة {formatMoney(l.cost!)} · الإنتاج {l.made || 'غير مسجّل'} · الموقع{' '}
                  {l.location || p?.attributes?.shelf || 'غير محدد'}
                </p>
                {l.serial && (
                  <p>
                    الرقم التسلسلي <bdi>{l.serial}</bdi>
                  </p>
                )}
                {l.original && <p>رصيد معزول من التشغيلة {l.number}</p>}
                {l.status !== 'damaged' && <Adjustment w={w} lot={l} />}
              </details>
            )
          }}</PagedItems>}
      {key !== 'low' && !shown.length && (
        <p>{w.snapshot ? 'لا توجد تشغيلات مطابقة.' : 'اتصل بالخادم لعرض التشغيلات.'}</p>
      )}
    </section>
  )
}

export function Returns({ w }: { w: Workspace }) {
  const [q, set] = useState('')
  const lots = useMemo(() => new Map(w.snapshot?.lots.map(l => [l.id, l])), [w.snapshot])
  const products = useMemo(() => new Map(w.products.map(p => [p.id, p])), [w.products])
  const entries = w.snapshot?.allocations.filter(
    (a) =>
      a.returned < a.quantity &&
      [a.sale, lots.get(a.lot)?.number, title(products.get(lots.get(a.lot)?.productId ?? ''))]
        .join(' ')
        .toLowerCase()
        .includes(q.toLowerCase()),
  )
  return (
    <section className="ph-panel ph-stack">
      <h2>
        <ShieldCheck size={20} /> مراجعة مرتجعات البيع
      </h2>
      <p>
        طابق رقم الفاتورة والتشغيلة قبل الاسترجاع.{' '}
        <Link to="/inventory" className="ph-link">
          إرجاع تشغيلة للمورد
        </Link>
      </p>
      <input
        className="ui-field"
        type="search"
        placeholder="رقم الفاتورة أو التشغيلة أو الاسم"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      <PagedItems key={q} items={entries ?? []}>{a => {
        const l = lots.get(a.lot)
        if (!l) return null
        return (
          <details key={a.line}>
            <summary>
              {title(products.get(l.productId))} · {l.number} · فاتورة {a.sale.slice(0, 8)}
            </summary>
            <p>
              المتبقي {a.quantity - a.returned} وحدة أساسية · {a.label} × {a.factor} · {a.serial}
            </p>
            <Adjustment w={w} lot={l} sale={a} />
          </details>
        )
      }}</PagedItems>
      {!entries?.length && <p>لا توجد أسطر قابلة للاسترجاع ضمن البيانات المعروضة.</p>}
    </section>
  )
}
