import { createRoot } from 'react-dom/client'
import { Printer } from 'lucide-react'
import type { Receipt } from '../../data/pharmacyCloud'
import { buildReceiptPrintCss, getPrintPreferences, receiptFooter, defaultReceiptFooter, receiptContactLines, receiptLogo } from '../../domain/printPreferences'
import { formatMoney } from '../../domain/money'
import { title, type Workspace } from './workspace'

type Printable = {
  id: string
  day: string
  total: number
  cash: number
  lines: { label: string; quantity: number; amount: number }[]
}
function print(w: Workspace, bill: Printable) {
  const win = window.open('', '_blank', 'width=450,height=730')
  if (!win) {
    w.warn('تعذّر فتح نافذة الطباعة')
    return
  }
  win.document.documentElement.dir = 'rtl'
  win.document.documentElement.lang = 'ar'
  win.document.title = w.store.name
  const css = win.document.createElement('style')
  const preferences = getPrintPreferences(w.store.id)
  const footer = receiptFooter(preferences, defaultReceiptFooter(w.store.activity))
  css.textContent = buildReceiptPrintCss(preferences)
  win.document.head.append(css)
  createRoot(win.document.body).render(
    <>
      {receiptLogo(preferences) && <img className="receipt-logo" src={receiptLogo(preferences)} alt="شعار المحل" />}
      <h1>{w.store.name}</h1>
      {receiptContactLines(preferences).map((line,index)=><p key={index} className="muted">{line}</p>)}
      <p>
        فاتورة بيع · {bill.id.slice(0, 8)} · {bill.day}
      </p>
      <table>
        <thead>
          <tr>
            <th>الصنف</th>
            <th>الكمية</th>
            <th>المبلغ</th>
          </tr>
        </thead>
        <tbody>
          {bill.lines.map((l, i) => (
            <tr key={i}>
              <td>{l.label}</td>
              <td>{l.quantity}</td>
              <td>{formatMoney(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>الإجمالي {formatMoney(bill.total)}</p>
      <p>
        نقداً {formatMoney(bill.cash)} · آجل {formatMoney(bill.total - bill.cash)}
      </p>
      {footer && <p className="muted receipt-custom-footer">{footer}</p>}
      <div className="actions">
        <button onClick={() => win.print()}>طباعة / حفظ PDF</button>
      </div>
    </>,
  )
}

export function History({
  w,
  last,
}: {
  w: Workspace
  last?: { receipt: Receipt; day: string; credit: boolean }
}) {
  const label = (id: string, lot?: string) =>
    [title(w.products.find((p) => p.id === id)) || id, w.snapshot?.lots.find((l) => l.id === lot)?.number]
      .filter(Boolean)
      .join(' · ')
  const bills: Printable[] = w.sales.slice(0, 30).map((s) => ({
    id: s.id,
    day: s.dateKey,
    cash: s.cashPaid,
    total: s.total,
    lines: s.lines.map((l) => {
      const a = w.snapshot?.allocations.find((a) => a.line === l.lineId)
      return {
        label:
          label(l.productId, a?.lot) +
          ' ' +
          (a?.label || w.products.find((p) => p.id === l.productId)?.attributes?.base || ''),
        amount: l.lineTotal,
        quantity: l.quantity / (a?.factor || 1),
      }
    }),
  }))
  if (last?.receipt.kind === 'sale' && last.receipt.document) {
    const r = last.receipt
    const bill = {
      id: last.receipt.document,
      day: last.day,
      cash: last.credit ? 0 : r.total,
      total: r.total,
      lines: r.trace.map((t) => ({
        label: label(t.item.productId, t.picks?.[0].lot) + ' ' + t.label,
        quantity: t.quantity / t.item.factor,
        amount: t.quantity * t.item.price,
      })),
    }
    return (
      <button className="ph-btn" onClick={() => print(w, bill)}>
        <Printer size={16} />
        طباعة الفاتورة {bill.id.slice(0, 8)}
      </button>
    )
  }
  return (
    <details className="ph-panel">
      <summary>مراجعة وطباعة آخر الفواتير</summary>
      {bills.map((b) => (
        <details key={b.id}>
          <summary>
            {b.day} · {b.id.slice(0, 8)} · {formatMoney(b.total)}
          </summary>
          {b.lines.map((l, i) => (
            <p key={i}>
              {l.label} × {l.quantity} · {formatMoney(l.amount)}
            </p>
          ))}
          <button className="ph-btn" onClick={() => print(w, b)}>
            طباعة
          </button>
        </details>
      ))}
      {!bills.length && <p>لا توجد مبيعات مسجّلة.</p>}
    </details>
  )
}
