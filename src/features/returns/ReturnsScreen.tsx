import { useEffect, useState } from 'react'
import { db } from '../../data/db'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import {
  cancelPurchase,
  cancelSale,
  createPurchaseReturn,
  createSaleReturn,
} from '../../domain/operations'
import type { AuditRecord, Product, Purchase, Sale, Store } from '../../domain/types'

interface Props { store: Store }

export function ReturnsScreen({ store }: Props) {
  const [sales, setSales] = useState<Sale[]>([])
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [saleId, setSaleId] = useState('')
  const [purchaseId, setPurchaseId] = useState('')
  const [saleProductId, setSaleProductId] = useState('')
  const [purchaseProductId, setPurchaseProductId] = useState('')
  const [saleQuantity, setSaleQuantity] = useState('1')
  const [purchaseQuantity, setPurchaseQuantity] = useState('1')
  const [refundMode, setRefundMode] = useState<'cash' | 'credit'>('cash')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [savingAction, setSavingAction] = useState<'sale-return' | 'purchase-return' | 'sale-cancel' | 'purchase-cancel' | null>(null)
  const [audits, setAudits] = useState<AuditRecord[]>([])

  async function reload() {
    setSales(await db.sales.where('storeId').equals(store.id).toArray())
    setPurchases(await db.purchases.where('storeId').equals(store.id).toArray())
    setProducts(await db.products.where('storeId').equals(store.id).toArray())
    setAudits(await db.audits.where('storeId').equals(store.id).reverse().sortBy('createdAt'))
  }

  useEffect(() => { void reload() }, [store.id])

  const selectedSale = sales.find((sale) => sale.id === saleId)
  const selectedPurchase = purchases.find((purchase) => purchase.id === purchaseId)
  const selectedSaleLine = selectedSale?.lines[Number(saleProductId)]
  const selectedPurchaseLine = selectedPurchase?.lines[Number(purchaseProductId)]

  async function saleReturn() {
    setError('')
    setSuccess('')
    if (savingAction) return
    setSavingAction('sale-return')
    try {
      if (!saleId || saleProductId === '' || !selectedSaleLine) throw new Error('اختر فاتورة البيع وسطر الصنف المرتجع')
      await createSaleReturn({
        storeId: store.id,
        saleId,
        lines: [{ productId: selectedSaleLine.productId, saleLineId: selectedSaleLine.lineId, quantity: parseIntegerAmount(saleQuantity) }],
        refundMode,
        idempotencyKey: crypto.randomUUID(),
      })
      setSuccess('تم تنفيذ مرتجع البيع وإعادة المخزون')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر مرتجع البيع')
    } finally {
      setSavingAction(null)
    }
  }

  async function purchaseReturn() {
    setError('')
    setSuccess('')
    if (savingAction) return
    setSavingAction('purchase-return')
    try {
      if (!purchaseId || purchaseProductId === '' || !selectedPurchaseLine) throw new Error('اختر فاتورة الشراء وسطر الصنف المرتجع')
      await createPurchaseReturn({
        storeId: store.id,
        purchaseId,
        lines: [{ productId: selectedPurchaseLine.productId, purchaseLineId: selectedPurchaseLine.lineId, quantity: parseIntegerAmount(purchaseQuantity) }],
        idempotencyKey: crypto.randomUUID(),
      })
      setSuccess('تم تنفيذ مرتجع الشراء')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر مرتجع الشراء')
    } finally {
      setSavingAction(null)
    }
  }

  async function cancelSelectedSale() {
    setError('')
    setSuccess('')
    if (savingAction) return
    if (!saleId) { setError('اختر فاتورة البيع'); return }
    if (!window.confirm('سيتم إنشاء قيد عكسي لإلغاء فاتورة البيع. هل تريد المتابعة؟')) return
    setSavingAction('sale-cancel')
    try {
      if (!saleId) throw new Error('اختر فاتورة البيع')
      await cancelSale(store.id, saleId, crypto.randomUUID(), reason)
      setSuccess('تم إلغاء فاتورة البيع بقيد عكسي')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إلغاء فاتورة البيع')
    } finally {
      setSavingAction(null)
    }
  }

  async function cancelSelectedPurchase() {
    setError('')
    setSuccess('')
    if (savingAction) return
    if (!purchaseId) { setError('اختر فاتورة الشراء'); return }
    if (!window.confirm('سيتم إنشاء قيد عكسي لإلغاء فاتورة الشراء. هل تريد المتابعة؟')) return
    setSavingAction('purchase-cancel')
    try {
      if (!purchaseId) throw new Error('اختر فاتورة الشراء')
      await cancelPurchase(store.id, purchaseId, crypto.randomUUID(), reason)
      setSuccess('تم إلغاء فاتورة الشراء بقيد عكسي')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إلغاء فاتورة الشراء')
    } finally {
      setSavingAction(null)
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
      <h1 className="text-2xl font-bold text-[#0f2a47] dark:text-slate-100">المرتجعات والإلغاء</h1>
      {(sales.length === 0 || purchases.length === 0) && (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50/70 p-4 text-sm leading-6 text-blue-950">
          <strong>قبل تنفيذ المرتجع:</strong> اختر فاتورة مؤكدة أولاً، ثم اختر الصنف الموجود داخلها والكمية المراد إرجاعها. {sales.length === 0 ? 'لا توجد فواتير بيع مؤكدة حالياً. ' : ''}{purchases.length === 0 ? 'لا توجد فواتير شراء مؤكدة حالياً.' : ''}
        </div>
      )}
      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">مرجع الفاتورة والصنف</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <select className="min-h-12 rounded-xl border px-3" value={saleId} onChange={(event) => { setSaleId(event.target.value); setSaleProductId("") }}>
            <option value="">اختر فاتورة بيع</option>
            {sales.filter((sale) => sale.status === 'confirmed').map((sale) => <option key={sale.id} value={sale.id}>{sale.id.slice(0, 8)} · {formatMoney(sale.total)} · {sale.dateKey}</option>)}
          </select>
          <select className="min-h-12 rounded-xl border px-3" value={purchaseId} onChange={(event) => { setPurchaseId(event.target.value); setPurchaseProductId("") }}>
            <option value="">اختر فاتورة شراء</option>
            {purchases.filter((purchase) => purchase.status === 'confirmed').map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.id.slice(0, 8)} · {formatMoney(purchase.total)} · {purchase.dateKey}</option>)}
          </select>
          <select className="min-h-12 rounded-xl border px-3" value={saleProductId} onChange={(event) => setSaleProductId(event.target.value)} disabled={!selectedSale}>
            <option value="">اختر سطر البيع المرتجع</option>
            {(selectedSale?.lines ?? []).map((line, index) => {
              const product = products.find((item) => item.id === line.productId)
              return <option key={line.lineId ?? `sale-line-${index}`} value={String(index)}>{product?.name ?? 'صنف محذوف'} · {line.enteredQuantity} {line.enteredUnit} · {formatMoney(line.unitPrice)}</option>
            })}
          </select>
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="كمية مرتجع البيع" value={saleQuantity} onChange={(event) => setSaleQuantity(event.target.value)} />
          <select className="min-h-12 rounded-xl border px-3" value={purchaseProductId} onChange={(event) => setPurchaseProductId(event.target.value)} disabled={!selectedPurchase}>
            <option value="">اختر سطر الشراء المرتجع</option>
            {(selectedPurchase?.lines ?? []).map((line, index) => {
              const product = products.find((item) => item.id === line.productId)
              return <option key={line.lineId ?? `purchase-line-${index}`} value={String(index)}>{product?.name ?? 'صنف محذوف'} · {line.enteredQuantity} {line.enteredUnit} · {formatMoney(line.unitCost)}</option>
            })}
          </select>
          <input inputMode="numeric" className="min-h-12 rounded-xl border px-3" placeholder="كمية مرتجع الشراء" value={purchaseQuantity} onChange={(event) => setPurchaseQuantity(event.target.value)} />
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <select className="min-h-11 rounded-xl border px-3" value={refundMode} onChange={(event) => setRefundMode(event.target.value as 'cash' | 'credit')}>
            <option value="cash">رد نقدي بعد خصم الدين</option>
            <option value="credit">رصيد للعميل</option>
          </select>
          <button type="button" className="min-h-11 rounded-xl border border-[#e8590c] px-4" disabled={savingAction !== null} onClick={saleReturn}>{savingAction === 'sale-return' ? 'جارٍ التنفيذ...' : 'مرتجع بيع'}</button>
          <button type="button" className="min-h-11 rounded-xl border border-[#e8590c] px-4" disabled={savingAction !== null} onClick={purchaseReturn}>{savingAction === 'purchase-return' ? 'جارٍ التنفيذ...' : 'مرتجع شراء'}</button>
        </div>

        <div className="mt-5 border-t pt-4">
          <input className="min-h-11 w-full rounded-xl border px-3" placeholder="سبب الإلغاء" value={reason} onChange={(event) => setReason(event.target.value)} />
          <div className="mt-3 flex gap-2">
            <button type="button" className="min-h-11 rounded-xl border border-red-300 px-4 text-red-700" disabled={savingAction !== null} onClick={cancelSelectedSale}>{savingAction === 'sale-cancel' ? 'جارٍ الإلغاء...' : 'إلغاء فاتورة بيع'}</button>
            <button type="button" className="min-h-11 rounded-xl border border-red-300 px-4 text-red-700" disabled={savingAction !== null} onClick={cancelSelectedPurchase}>{savingAction === 'purchase-cancel' ? 'جارٍ الإلغاء...' : 'إلغاء فاتورة شراء'}</button>
          </div>
        </div>
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">{success}</p>}
      </section>

      <section className="mt-5 rounded-3xl border border-slate-200 p-5">
        <h2 className="font-bold">سجل التدقيق</h2>
        {audits.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">لا توجد عمليات تدقيق مسجلة بعد.</p>
        ) : audits.map((audit) => (
          <article key={audit.id} className="mt-2 rounded-xl border p-3">
            <div className="flex justify-between gap-3"><strong>{audit.action}</strong><span className="text-xs text-slate-500">{audit.dateKey}</span></div>
            <p className="mt-1 text-sm">{audit.details}</p>
            {audit.reason && <p className="mt-1 text-xs text-red-700">السبب: {audit.reason}</p>}
          </article>
        ))}
      </section>
    </main>
  )
}
