import { SectionJump } from '../../components/SectionJump'
import { InvoiceImport, type ImportedDraft } from '../purchases/PurchaseInvoiceReview'
import { normalizeSupplierInvoiceReference } from '../purchases/invoiceImport'
import { useSaleLayout } from '../../components/saleLayoutPreference'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Search, ShoppingBag, X } from 'lucide-react'
import { createCustomer, createSupplier } from '../../domain/contacts'
import { formatMoney, sumSafeIntegers } from '../../domain/money'
import {
  allocate,
  decodeScan,
  eligible,
  pharmacySearch,
  multiply,
  positive,
  units,
  type Scan,
} from '../../domain/pharmacy'
import type { Product } from '../../domain/types'
import type { Line } from '../../data/pharmacyCloud'
import { BarcodeScanner } from '../barcode/BarcodeScanner'
import { Editor } from './PharmacyCatalog'
import { inventory, title, type Workspace } from './workspace'

export function Invoice({ w, buy }: { w: Workspace; buy: boolean }) {
  const saleLayout = useSaleLayout(w.store.id)
  const [params] = useSearchParams()
  const [cart, setCart] = useState<Line[]>([])
  const [imported,setImported]=useState<{reference:string;supplierId:string;total:number}|null>(null)
  const [query, setQuery] = useState('')
  const [selected, select] = useState<Product>()
  const [scan, setScan] = useState<Scan>()
  const [factor, setFactor] = useState(1)
  const [quantity, setQuantity] = useState('1')
  const [number, setNumber] = useState('')
  const [made, setMade] = useState('')
  const [expiry, setExpiry] = useState('')
  const [location, setLocation] = useState('')
  const [price, setPrice] = useState('')
  const [invoice, setInvoice] = useState('')
  const [credit, setCredit] = useState(params.get('payment') === 'credit')
  const [party, setParty] = useState('')
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const { products, today, snapshot } = w
  const { lots, available } = useMemo(() => inventory({ products, today, snapshot }), [products, today, snapshot])
  const byId = useMemo(() => new Map(products.map(p => [p.id, p])), [products])
  const byLot = useMemo(() => new Map(lots.map(l => [l.id, l])), [lots])
  const cartValid =
    buy ||
    cart.every(
      (l) =>
        l.price === byId.get(l.productId)?.retailPrice &&
        l.picks?.every((pick) => {
          const lot = byLot.get(pick.lot)
          return lot && eligible(lot, w.today) && lot.quantity >= pick.quantity
        }),
    )
  const parties = buy ? w.suppliers : w.customers
  const search = useMemo(() => pharmacySearch(products), [products])
  const found = useMemo(() => search(query, 40), [search, query])
  const product = selected && (byId.get(selected.id) || selected)
  const choices = product ? units(product.attributes || {}) : []
  const total = sumSafeIntegers(cart.map((l) => l.price * l.factor * l.quantity))
  function choose(p: Product, code?: Scan) {
    select(p)
    setScan(code)
    setNumber(code?.number || '')
    setExpiry(code?.expires || '')
    setMade('')
    setLocation('')
    setFactor(p.unitsPerCarton)
    setQuantity('1')
    setPrice('')
    setAdding(false)
  }
  function read(value: string) {
    const code = decodeScan(value)
    const p = w.products.find((p) => p.barcode === code.barcode)
    if (!p) {
      select(undefined)
      setQuery(code.barcode)
      throw new Error('لم يُسجّل هذا الباركود في الصيدلية')
    }
    choose(p, code)
    setQuery(code.barcode)
  }
  const remaining = useMemo(() => {
    const copies = lots.map((l) => ({ ...l }))
    const copiesById = new Map(copies.map((l) => [l.id, l]))
    for (const row of cart)
      for (const pick of row.picks || []) {
        const l = copiesById.get(pick.lot)
        if (l) l.quantity -= pick.quantity
      }
    return copies
  }, [cart, lots])
  function prepare(): Line {
    if (!product) throw new Error('اختر الصنف')
    const q = positive(quantity)
    const cost = buy ? positive(price) : product.retailPrice
    const subtotal = multiply(multiply(q, factor), cost)
    sumSafeIntegers([total, subtotal])
    const line = { productId: product.id, quantity: q, factor, price: cost }
    if (buy) {
      if (!number.trim() || !expiry || expiry <= w.today || (made && (made > w.today || made >= expiry)))
        throw new Error('أدخل رقم التشغيلة وتواريخ صحيحة')
      if ((scan?.expires && scan.expires !== expiry) || (scan?.number && scan.number !== number.trim()))
        throw new Error('التواريخ ورقم التشغيلة لا تطابق الرمز المقروء')
      if (scan?.serial && (q !== 1 || factor !== product.unitsPerCarton))
        throw new Error('يتطلب الرقم التسلسلي عبوة واحدة كاملة')
      return { ...line, number: number.trim(), expires: expiry, made, location, scan }
    }
    if (!w.snapshot) throw new Error('التخصيص متوقف حتى التحقق من الخادم')
    return { ...line, scan, picks: allocate(product, remaining, w.today, q, factor, scan) }
  }
  let planned: Line | undefined
  let issue = ''
  if (product)
    try {
      planned = prepare()
    } catch (e) {
      issue = e instanceof Error ? e.message : 'راجع بيانات السطر'
    }
  function describe(l: Line) {
    return (
      l.picks
        ?.map((p) => {
          const lot = byLot.get(p.lot)
          return (lot?.number || '؟') + ' · ' + lot?.expires + ' × ' + p.quantity
        })
        .join(' / ') || l.number + ' · ' + l.expires
    )
  }
  function applyImportedDraft(draft:ImportedDraft){
    if(!buy||w.busy||!w.ready||w.pending||cart.length||!draft.pharmacy.length||!w.suppliers.some(s=>s.id===draft.supplierId))throw new Error('أكمل الفاتورة أو الطلب المعلق أولاً')
    if(lots.some(l=>normalizeSupplierInvoiceReference(l.invoice??'')===normalizeSupplierInvoiceReference(draft.reference)&&l.supplierId===draft.supplierId))throw new Error('رقم فاتورة المورد مسجل بالفعل في التشغيلات')
    setImported({reference:draft.reference,supplierId:draft.supplierId,total:draft.total})
    setCart(draft.pharmacy)
    setInvoice(draft.reference)
    setParty(draft.supplierId)
    setCredit(draft.credit)
    select(undefined);setQuery('')
  }
  async function complete() {
    if(imported&&(total!==imported.total||invoice.trim()!==imported.reference||party!==imported.supplierId)){w.warn('الفاتورة لا تطابق المستند المستورد');return}
    const receipt = await w.submit({
      kind: buy ? 'purchase' : 'sale',
      today: w.today,
      party: buy || credit ? party : undefined,
      invoice: buy ? invoice.trim() : undefined,
      lines: cart,
      payment: credit ? 'credit' : 'cash',
    })
    if (receipt) {
      setCart([])
      setImported(null)
      setInvoice('')
      setParty('')
      setCredit(false)
    }
  }
  return (
    <div className="ph-split" data-sale-layout={buy ? undefined : saleLayout}>
      <div className="ph-stack">
        <section className="ph-panel ph-stack">
          <h2>
            <Search size={19} /> {buy ? 'أضف سطر توريد' : 'اختر الصنف'}
          </h2>
          {cart.length > 0 && <SectionJump target="market-ph-bill">مراجعة الفاتورة · {cart.length}</SectionJump>}
          {buy && w.store.role !== 'cashier' && <InvoiceImport key={w.store.id} products={w.products} suppliers={w.suppliers} pharmacy today={w.today} disabled={w.busy||!w.ready||Boolean(w.pending)||cart.length>0||Boolean(imported)} onApply={applyImportedDraft} renderDefinition={(row,onSaved,onCancel)=><div className="mt-3"><p>تحقق من تعريف الدواء ووحداته وضابط الصرف. لا يضاف رصيد حتى اعتماد التوريد.</p><Editor w={w} initial={{name:row.name,barcode:row.barcode}} onSaved={onSaved}/><button type="button" disabled={w.busy} className="ph-btn" onClick={onCancel}>رجوع</button></div>}/>}
          <input id="market-ph-search"
            className="ui-field"
            type="search"
            value={query}
            placeholder="ابحث بالاسم أو التركيز أو امسح الرمز"
            onChange={(e) => {
              setQuery(e.target.value)
              select(undefined)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter')
                try {
                  if (
                    found.length === 1 &&
                    found[0].barcode !== query &&
                    !/^(\]d2|\(01\)|01\d{14})/.test(query)
                  )
                    choose(found[0])
                  else read(query)
                } catch (err) {
                  w.warn((err as Error).message)
                }
            }}
          />
          <BarcodeScanner onResult={read} onError={w.warn} />
          {buy && (
            <>
              <button className="ph-btn" onClick={() => setAdding(!adding)}>
                {adding ? 'إغلاق التعريف' : 'تعريف صنف أثناء الشراء'}
              </button>
              {adding && (
                <Editor
                  w={w}
                  onSaved={(p) => {
                    choose(p)
                    setQuery('')
                  }}
                />
              )}
            </>
          )}
          {product && (
            <div className="ph-focus ph-stack">
              <div className="ph-row">
                <strong>
                  {title(product)}
                  <small>
                    {product.attributes?.maker} · {product.attributes?.rule}
                  </small>
                </strong>
                <button className="ph-btn" aria-label="إلغاء الاختيار" onClick={() => select(undefined)}>
                  <X size={16} />
                </button>
              </div>
              {!buy && (
                <p>
                  المتاح بعد السلة{' '}
                  {remaining
                    .filter((l) => l.productId === product.id && eligible(l, w.today))
                    .reduce((n, l) => n + l.quantity, 0)}{' '}
                  {product.attributes?.base} · الرف {product.attributes?.shelf || 'غير محدد'}
                </p>
              )}
              {scan?.serial && <p>الرقم التسلسلي {scan.serial}</p>}
              <div className="ph-fields">
                <label>
                  الوحدة
                  <select
                    className="ui-field"
                    value={factor}
                    onChange={(e) => setFactor(Number(e.target.value))}
                  >
                    {choices.map((u) => (
                      <option key={u.factor} value={u.factor}>
                        {u.label} × {u.factor}
                        {buy ? '' : ' · ' + formatMoney(u.factor * product.retailPrice)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  الكمية
                  <input
                    className="ui-field"
                    inputMode="numeric"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                  />
                </label>
                {buy && (
                  <>
                    <label>
                      تكلفة الوحدة الأساسية ({product.attributes?.base})
                      <input
                        className="ui-field"
                        inputMode="numeric"
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                      />
                    </label>
                    <label>
                      رقم التشغيلة
                      <input
                        className="ui-field"
                        value={number}
                        maxLength={100}
                        onChange={(e) => setNumber(e.target.value)}
                      />
                    </label>
                    <label>
                      الصلاحية
                      <input
                        className="ui-field"
                        type="date"
                        value={expiry}
                        onChange={(e) => setExpiry(e.target.value)}
                      />
                    </label>
                    <label>
                      الإنتاج (اختياري)
                      <input
                        className="ui-field"
                        type="date"
                        value={made}
                        onChange={(e) => setMade(e.target.value)}
                      />
                    </label>
                    <label>
                      موقع التخزين
                      <input
                        className="ui-field"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                      />
                    </label>
                  </>
                )}
              </div>
              {issue ? (
                <p>{issue}</p>
              ) : (
                planned && (
                  <p>
                    التشغيلة {describe(planned)} ·{' '}
                    {formatMoney(planned.price * planned.factor * planned.quantity)}
                  </p>
                )
              )}
              <button
                className="ph-btn main"
                disabled={!planned || cart.length >= 100 || w.busy || Boolean(imported)}
                onClick={() => {
                  if (planned&&!imported&&!w.busy) {
                    setCart([...cart, planned])
                    select(undefined)
                    setQuery('')
                  }
                }}
              >
                <Plus size={18} />
                إضافة للفاتورة
              </button>
            </div>
          )}
          <div className="ph-scroll">
            {found.map((p) => (
              <button className="ph-row" key={p.id} onClick={() => choose(p)}>
                <span>
                  <b>{title(p)}</b>
                  <small>
                    {p.attributes?.maker} · {p.attributes?.scientific} {p.attributes?.shelf}
                  </small>
                </span>
                <span>
                  {formatMoney(p.retailPrice)}
                  <small>
                    {w.snapshot ? (available.get(p.id) || 0) + ' ' + p.attributes?.base : 'بانتظار التحقق'}
                  </small>
                </span>
              </button>
            ))}
            {!found.length && <p>لا توجد نتائج. راجع الاسم أو دليل الأصناف.</p>}
          </div>
        </section>
      </div>
      <section id="market-ph-bill" tabIndex={-1} className="ph-panel ph-stack ph-bill">
        <h2>
          <ShoppingBag size={20} /> فاتورة {buy ? 'شراء' : 'بيع'} · {cart.length}
        </h2>
        <SectionJump target="market-ph-search">العودة إلى البحث عن دواء</SectionJump>
        {imported&&<div className="ph-panel"><p>فاتورة مستوردة تمت مطابقة إجماليها. للتعديل، ألغ المسودة وأعد مراجعة المستند.</p><button type="button" className="ph-btn" disabled={w.busy||Boolean(w.pending)} onClick={()=>{if(w.busy||w.pending)return;setCart([]);setImported(null);setInvoice('');setParty('')}}>إلغاء المسودة المستوردة</button></div>}
        {buy && (
          <label>
            رقم فاتورة المورد
            <input
              className="ui-field"
              value={invoice}
              disabled={Boolean(imported)||w.busy}
              maxLength={100}
              onChange={(e) => setInvoice(e.target.value)}
            />
          </label>
        )}
        {!cart.length && <p>ستظهر هنا الأصناف والكميات والتشغيلات قبل التأكيد.</p>}
        {cart.map((l, i) => (
          <div className="ph-row" key={i}>
            <span>
              {title(byId.get(l.productId))}
              <small>
                {l.quantity} × {l.factor} · {describe(l)}
              </small>
            </span>
            <b>{formatMoney(l.price * l.factor * l.quantity)}</b>
            <button
              aria-label="حذف السطر"
              disabled={Boolean(imported)||w.busy}
              className="ph-btn"
              onClick={() => setCart(cart.filter((_, j) => j !== i))}
            >
              <X size={16} />
            </button>
          </div>
        ))}
        <div className="ph-row">
          <b>الإجمالي</b>
          <strong>{formatMoney(total)}</strong>
        </div>
        <div className="ph-tabs">
          {[false, true].map((c) => (
            <button key={String(c)} aria-pressed={c === credit} onClick={() => setCredit(c)}>
              {c ? 'آجل' : 'نقدي'}
            </button>
          ))}
        </div>
        {(credit || buy) && (
          <>
            <label>
              {buy ? 'المورد' : 'العميل'}
              <select className="ui-field" value={party} disabled={Boolean(imported)||w.busy} onChange={(e) => setParty(e.target.value)}>
                <option value="">اختر من الدليل</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.phone}
                  </option>
                ))}
              </select>
            </label>
            <details>
              <summary>إضافة {buy ? 'مورد' : 'عميل'}</summary>
              <input
                className="ui-field"
                placeholder="الاسم"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button
                className="ph-btn"
                disabled={!name.trim() || w.busy || Boolean(imported)}
                onClick={() =>
                  w.update(async () => {
                    const p = await (buy ? createSupplier : createCustomer)({ storeId: w.store.id, name })
                    setParty(p.id)
                    setName('')
                  }, 'حُفظ الاسم محلياً')
                }
              >
                حفظ الاسم
              </button>
            </details>
          </>
        )}
        <button
          className="ph-btn main"
          disabled={
            !cartValid || !w.ready || !cart.length || ((buy || credit) && !party) || (buy && !invoice.trim()) || Boolean(imported&&(total!==imported.total||invoice.trim()!==imported.reference||party!==imported.supplierId))
          }
          onClick={complete}
        >
          {buy ? 'تأكيد التوريد' : 'إتمام البيع'} · {formatMoney(total)}
        </button>
        {!cartValid && <p>تغيّر السعر أو المتاح. أزل السطر المتأثر وأعد اختياره.</p>}
        {!w.ready && <small>يلزم اتصال موثوق ويوم مفتوح دون طلبات معلّقة.</small>}
      </section>
    </div>
  )
}
