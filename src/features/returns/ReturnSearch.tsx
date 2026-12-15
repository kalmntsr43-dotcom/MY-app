import { useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { formatMoney } from '../../domain/money'
import type { Purchase, Sale } from '../../domain/types'

// Search text is local to this panel. Only the chosen record id leaves it.
function fold(text: string) {
  return text.normalize('NFKC').toLowerCase().trim().replace(/[٠-٩۰-۹]/gu, digit => String(digit.charCodeAt(0) & 15))
}

export function ReturnSearch({ invoices, kind, choose }: {
  invoices: (Sale | Purchase)[]
  kind: 'sale' | 'purchase'
  choose: (id: string) => void
}) {
  const [value, setValue] = useState('')
  const panel = useRef<HTMLDetailsElement>(null)
  const term = fold(value)
  if (!invoices.length) return null
  const matches: (Sale | Purchase)[] = []
  if (term) {
    for (const item of invoices) {
      const reference = 'supplierInvoiceReference' in item ? item.supplierInvoiceReference : ''
      if ([item.id, item.dateKey, String(item.total), reference].some(field => field && fold(field).includes(term))) matches.push(item)
      if (matches.length > 6) break
    }
  }
  const label = kind === 'sale' ? 'بحث في فواتير البيع' : 'بحث في فواتير الشراء'
  return <details className="return-search" ref={panel}>
    <summary><Search aria-hidden="true" size={17} />{label}</summary>
    <input className="ui-field" type="search" autoComplete="off" aria-label={label}
      placeholder={kind === 'purchase' ? 'مرجع المورد أو التاريخ أو المبلغ' : 'معرّف الفاتورة أو التاريخ أو المبلغ'}
      value={value} onChange={event => setValue(event.target.value)} />
    {term && !matches.length && <p role="status">لم نجد فاتورة مؤكدة مطابقة.</p>}
    {matches.slice(0, 6).map(item => <button key={item.id} type="button" onClick={() => {
      choose(item.id)
      setValue('')
      if (panel.current) {
        panel.current.open = false
        panel.current.querySelector('summary')?.focus({ preventScroll: true })
      }
    }}>
      <strong><bdi>{'supplierInvoiceReference' in item && item.supplierInvoiceReference ? item.supplierInvoiceReference : item.id.slice(0, 8)}</bdi></strong>
      <span><bdi>{formatMoney(item.total)}</bdi> · <bdi>{item.dateKey}</bdi></span>
      <small dir="ltr">{item.id}</small>
    </button>)}
    {matches.length > 6 && <p role="status">نعرض أول ٦ نتائج. اكتب مزيداً من الرقم لتضييق البحث.</p>}
  </details>
}
