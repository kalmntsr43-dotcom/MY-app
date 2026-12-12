import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'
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
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [success, setSuccess] = useState('')
  const actionLock = useRef(false)
  const [savingAction, setSavingAction] = useState<'sale-return' | 'purchase-return' | 'sale-cancel' | 'purchase-cancel' | null>(null)
  const [audits, setAudits] = useState<AuditRecord[]>([])
  const [pendingIntents, setPendingIntents] = useState<OperationIntentRecord[]>([])
  const [recoveryRevision, setRecoveryRevision] = useState(0)
  const [pendingReturnAction, setPendingReturnAction] = useState<'sale-return' | 'purchase-return' | 'sale-cancel' | 'purchase-cancel' | null>(null)

  async function reload() {
    setLoading(true)
    setLoadError('')
    try {
      const [nextSales, nextPurchases, nextProducts, nextAudits] = await Promise.all([
        db.sales.where('storeId').equals(store.id).toArray(),
        db.purchases.where('storeId').equals(store.id).toArray(),
        db.products.where('storeId').equals(store.id).toArray(),
        db.audits.where('storeId').equals(store.id).reverse().sortBy('createdAt'),
      ])
      setSales(nextSales)
      setPurchases(nextPurchases)
      setProducts(nextProducts)
      setAudits(nextAudits)
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل فواتير المرتجعات وسجل التدقيق')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void reload() }, [store.id])

  useEffect(() => {
    let active = true
    async function restorePendingReturns() {
      const types = ['sale-return', 'purchase-return', 'sale-cancel', 'purchase-cancel']
      const all = (await listPendingOperationIntents(store.id)).filter((intent) => types.includes(intent.operationType))
      if (!active) return
      setPendingIntents(all)
      const latest = all.filter((intent) => intent.executionState !== 'completed').slice(-1)[0]
      if (!latest) return
      const command = latest.payload as Record<string, unknown>
      setPendingReturnAction(latest.operationType as 'sale-return' | 'purchase-return' | 'sale-cancel' | 'purchase-cancel')
      if (latest.operationType === 'sale-return') {
        const sale = await db.sales.get(String(command.saleId))
        if (!sale || sale.storeId !== store.id) { setError('فاتورة البيع المرتبطة بالمسودة غير متاحة لهذا المحل.'); return }
        const line = (command.lines as Array<{ saleLineId: string; quantity: number }> | undefined)?.[0]
        setSaleId(String(command.saleId ?? ''))
        const lineIndex = sale?.lines.findIndex((item) => item.lineId === line?.saleLineId) ?? -1
        if (lineIndex >= 0) setSaleProductId(String(lineIndex))
        else { setError('تعذر العثور على سطر فاتورة البيع للمسودة المحفوظة؛ تجاهل المسودة أو اختر السطر يدوياً.'); return }
        setSaleQuantity(String(line?.quantity ?? 1))
        setRefundMode(command.refundMode === 'credit' ? 'credit' : 'cash')
      } else if (latest.operationType === 'purchase-return') {
        const purchase = await db.purchases.get(String(command.purchaseId))
        if (!purchase || purchase.storeId !== store.id) { setError('فاتورة الشراء المرتبطة بالمسودة غير متاحة لهذا المحل.'); return }
        const line = (command.lines as Array<{ purchaseLineId: string; quantity: number }> | undefined)?.[0]
        setPurchaseId(String(command.purchaseId ?? ''))
        const lineIndex = purchase?.lines.findIndex((item) => item.lineId === line?.purchaseLineId) ?? -1
        if (lineIndex >= 0) setPurchaseProductId(String(lineIndex))
        else { setError('تعذر العثور على سطر فاتورة الشراء للمسودة المحفوظة؛ تجاهل المسودة أو اختر السطر يدوياً.'); return }
        setPurchaseQuantity(String(line?.quantity ?? 1))
      } else {
        setReason(String(command.reason ?? ''))
        if (latest.operationType === 'sale-cancel') {
          const sale = await db.sales.get(String(command.saleId))
          if (!sale || sale.storeId !== store.id) { setError('فاتورة البيع المرتبطة بمسودة الإلغاء غير متاحة لهذا المحل.'); return }
          setSaleId(sale.id)
        } else {
          const purchase = await db.purchases.get(String(command.purchaseId))
          if (!purchase || purchase.storeId !== store.id) { setError('فاتورة الشراء المرتبطة بمسودة الإلغاء غير متاحة لهذا المحل.'); return }
          setPurchaseId(purchase.id)
        }
      }
      if (active) setError('تمت استعادة مسودة مرتجع أو إلغاء غير مكتملة. راجع البيانات ثم أعد المحاولة أو تجاهلها.')
    }
    void restorePendingReturns().catch((caught) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة المرتجع')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision])

  async function refreshPendingReturns() {
    const types = ['sale-return', 'purchase-return', 'sale-cancel', 'purchase-cancel']
    const pending = (await listPendingOperationIntents(store.id)).filter((intent) => types.includes(intent.operationType))
    setPendingIntents(pending)
    if (pending.length === 0) setPendingReturnAction(null)
    if (pending.length > 0) setRecoveryRevision((value) => value + 1)
  }

  async function acknowledgeCompleted(intent: OperationIntentRecord) {
    await acknowledgeCompletedOperationIntent(intent.id)
    await refreshPendingReturns()
  }

  async function discardPending(intent: OperationIntentRecord) {
    await discardPendingOperationIntent(intent.id)
    await refreshPendingReturns()
    if (intent.operationType === 'sale-return' || intent.operationType === 'sale-cancel') {
      setSaleId('')
      setSaleProductId('')
      setSaleQuantity('1')
      if (intent.operationType === 'sale-cancel') setReason('')
    } else {
      setPurchaseId('')
      setPurchaseProductId('')
      setPurchaseQuantity('1')
      if (intent.operationType === 'purchase-cancel') setReason('')
    }
  }

  const selectedSale = sales.find((sale) => sale.id === saleId)
  const selectedPurchase = purchases.find((purchase) => purchase.id === purchaseId)
  const selectedSaleLine = saleProductId === '' ? undefined : selectedSale?.lines[Number(saleProductId)]
  const selectedPurchaseLine = purchaseProductId === '' ? undefined : selectedPurchase?.lines[Number(purchaseProductId)]

  async function saleReturn() {
    setError('')
    setSuccess('')
    if (actionLock.current) return
    if (pendingReturnAction && pendingReturnAction !== 'sale-return') { setError('أكمل المسودة المحفوظة أولاً أو تجاهلها قبل بدء نوع آخر'); return }
    actionLock.current = true
    setSavingAction('sale-return')
    try {
      if (!saleId || saleProductId === '' || !selectedSaleLine) throw new Error('اختر فاتورة البيع وسطر الصنف المرتجع')
      const command = {
        storeId: store.id,
        saleId,
        lines: [{ productId: selectedSaleLine.productId, saleLineId: selectedSaleLine.lineId, quantity: parseIntegerAmount(saleQuantity) }],
        refundMode,
      }
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'sale-return', payload: command },
        (idempotencyKey) => createSaleReturn({ ...command, idempotencyKey }),
      )
      await refreshPendingReturns()
      setSuccess('تم تنفيذ مرتجع البيع وإعادة المخزون')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر مرتجع البيع')
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  async function purchaseReturn() {
    setError('')
    setSuccess('')
    if (actionLock.current) return
    if (pendingReturnAction && pendingReturnAction !== 'purchase-return') { setError('أكمل المسودة المحفوظة أولاً أو تجاهلها قبل بدء نوع آخر'); return }
    actionLock.current = true
    setSavingAction('purchase-return')
    try {
      if (!purchaseId || purchaseProductId === '' || !selectedPurchaseLine) throw new Error('اختر فاتورة الشراء وسطر الصنف المرتجع')
      const command = {
        storeId: store.id,
        purchaseId,
        lines: [{ productId: selectedPurchaseLine.productId, purchaseLineId: selectedPurchaseLine.lineId, quantity: parseIntegerAmount(purchaseQuantity) }],
      }
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'purchase-return', payload: command },
        (idempotencyKey) => createPurchaseReturn({ ...command, idempotencyKey }),
      )
      await refreshPendingReturns()
      setSuccess('تم تنفيذ مرتجع الشراء')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر مرتجع الشراء')
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  async function cancelSelectedSale() {
    setError('')
    setSuccess('')
    if (actionLock.current) return
    if (pendingReturnAction && pendingReturnAction !== 'sale-cancel') { setError('أكمل المسودة المحفوظة أولاً أو تجاهلها قبل بدء نوع آخر'); return }
    if (!saleId) { setError('اختر فاتورة البيع'); return }
    if (!window.confirm('سيتم إنشاء قيد عكسي لإلغاء فاتورة البيع. هل تريد المتابعة؟')) return
    actionLock.current = true
    setSavingAction('sale-cancel')
    try {
      if (!saleId) throw new Error('اختر فاتورة البيع')
      const command = { saleId, reason }
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'sale-cancel', payload: command },
        (idempotencyKey) => cancelSale(store.id, saleId, idempotencyKey, reason),
      )
      await refreshPendingReturns()
      setSuccess('تم إلغاء فاتورة البيع بقيد عكسي')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إلغاء فاتورة البيع')
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  async function cancelSelectedPurchase() {
    setError('')
    setSuccess('')
    if (actionLock.current) return
    if (pendingReturnAction && pendingReturnAction !== 'purchase-cancel') { setError('أكمل المسودة المحفوظة أولاً أو تجاهلها قبل بدء نوع آخر'); return }
    if (!purchaseId) { setError('اختر فاتورة الشراء'); return }
    if (!window.confirm('سيتم إنشاء قيد عكسي لإلغاء فاتورة الشراء. هل تريد المتابعة؟')) return
    actionLock.current = true
    setSavingAction('purchase-cancel')
    try {
      if (!purchaseId) throw new Error('اختر فاتورة الشراء')
      const command = { purchaseId, reason }
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'purchase-cancel', payload: command },
        (idempotencyKey) => cancelPurchase(store.id, purchaseId, idempotencyKey, reason),
      )
      await refreshPendingReturns()
      setSuccess('تم إلغاء فاتورة الشراء بقيد عكسي')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إلغاء فاتورة الشراء')
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  return (
    <main className="page-returns premium-finance-page mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      <header className="premium-page-header flex flex-col gap-4 rounded-[1.6rem] border border-slate-200/80 bg-white p-5 shadow-[0_12px_32px_rgba(16,36,58,0.045)] sm:flex-row sm:items-end sm:justify-between sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div>
          <p className="text-xs font-extrabold tracking-wide text-[#0B6B65] dark:text-teal-300">تسويات موثّقة</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-[#16324F] dark:text-slate-100 sm:text-[1.75rem]">المرتجعات والإلغاء</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">نفّذ المرتجع من الفاتورة الأصلية، أو ألغِ الفاتورة كاملة مع الاحتفاظ بسجلها.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-600 dark:border-slate-700 dark:bg-[#0b2035] dark:text-slate-300">{sales.filter((sale) => sale.status === 'confirmed').length} فواتير بيع</span>
          <span className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-600 dark:border-slate-700 dark:bg-[#0b2035] dark:text-slate-300">{purchases.filter((purchase) => purchase.status === 'confirmed').length} فواتير شراء</span>
          <button type="button" onClick={() => void reload()} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-[#0b2035] dark:text-slate-200">تحديث الفواتير</button>
        </div>
      </header>
      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status" aria-live="polite">جارٍ تحميل فواتير البيع والشراء وسجل التدقيق...</p>}
      {loadError && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert"><span>تعذر تحديث بيانات المرتجعات. إذا ظهرت رسالة نجاح للعملية، فهي محفوظة ولم يتكرر تنفيذها.</span><button type="button" className="min-h-10 rounded-lg border border-red-300 px-3 font-bold" onClick={() => void reload()}>إعادة تحميل البيانات</button></div>}
      {!loading && !loadError && (sales.length === 0 || purchases.length === 0) && (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50/70 p-4 text-sm leading-6 text-blue-950">
          <strong>قبل تنفيذ المرتجع:</strong> اختر فاتورة مؤكدة أولاً، ثم اختر الصنف الموجود داخلها والكمية المراد إرجاعها. {sales.length === 0 ? 'لا توجد فواتير بيع مؤكدة حالياً. ' : ''}{purchases.length === 0 ? 'لا توجد فواتير شراء مؤكدة حالياً.' : ''}
        </div>
      )}
      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_10px_28px_rgba(16,36,58,0.045)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div className="mb-4">
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4 dark:border-slate-700"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-teal-50 text-lg text-[#0B6B65] dark:bg-teal-300/10 dark:text-teal-200" aria-hidden="true">↶</span><div><h2 className="font-extrabold text-[#16324F] dark:text-slate-100">اختيار الفواتير والأصناف</h2><p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">كل مرتجع مرتبط بسطر محدد من فاتورته الأصلية.</p></div></div>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">فاتورة البيع
          <select className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-600 dark:bg-[#102a40]" value={saleId} onChange={(event) => { setSaleId(event.target.value); setSaleProductId("") }}>
            <option value="">اختر فاتورة بيع</option>
            {sales.filter((sale) => sale.status === 'confirmed').map((sale) => <option key={sale.id} value={sale.id}>{sale.id.slice(0, 8)} · {formatMoney(sale.total)} · {sale.dateKey}</option>)}
          </select>
          </label>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">فاتورة الشراء
          <select className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-600 dark:bg-[#102a40]" value={purchaseId} onChange={(event) => { setPurchaseId(event.target.value); setPurchaseProductId("") }}>
            <option value="">اختر فاتورة شراء</option>
            {purchases.filter((purchase) => purchase.status === 'confirmed').map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.id.slice(0, 8)} · {formatMoney(purchase.total)} · {purchase.dateKey}</option>)}
          </select>
          </label>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">الصنف المرتجع من البيع
          <select className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-600 dark:bg-[#102a40]" value={saleProductId} onChange={(event) => setSaleProductId(event.target.value)} disabled={!selectedSale}>
            <option value="">اختر سطر البيع المرتجع</option>
            {(selectedSale?.lines ?? []).map((line, index) => {
              const product = products.find((item) => item.id === line.productId)
              return <option key={line.lineId ?? `sale-line-${index}`} value={String(index)}>{product?.name ?? 'صنف محذوف'}{line.variantLabelSnapshot ? ` · ${line.variantLabelSnapshot}` : ''} · {line.enteredQuantity} {line.enteredUnit} · {formatMoney(line.unitPrice)}</option>
            })}
          </select>
          </label>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">كمية مرتجع البيع
          <input inputMode="numeric" className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-600 dark:bg-[#102a40]" placeholder="أدخل الكمية" value={saleQuantity} onChange={(event) => setSaleQuantity(event.target.value)} />
          </label>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">الصنف المرتجع من الشراء
          <select className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-600 dark:bg-[#102a40]" value={purchaseProductId} onChange={(event) => setPurchaseProductId(event.target.value)} disabled={!selectedPurchase}>
            <option value="">اختر سطر الشراء المرتجع</option>
            {(selectedPurchase?.lines ?? []).map((line, index) => {
              const product = products.find((item) => item.id === line.productId)
              return <option key={line.lineId ?? `purchase-line-${index}`} value={String(index)}>{product?.name ?? 'صنف محذوف'}{line.variantLabelSnapshot ? ` · ${line.variantLabelSnapshot}` : ''} · {line.enteredQuantity} {line.enteredUnit} · {formatMoney(line.unitCost)}</option>
            })}
          </select>
          </label>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">كمية مرتجع الشراء
          <input inputMode="numeric" className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-600 dark:bg-[#102a40]" placeholder="أدخل الكمية" value={purchaseQuantity} onChange={(event) => setPurchaseQuantity(event.target.value)} />
          </label>
        </div>

        <div className="mt-5 rounded-2xl border border-teal-100 bg-teal-50/50 p-4 dark:border-teal-300/15 dark:bg-teal-300/[0.04]">
          <p className="text-xs font-extrabold text-slate-700 dark:text-slate-200">طريقة تسوية مرتجع البيع</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">حدد كيف تتم إعادة قيمة المرتجع للعميل.</p>
          <div className="mt-2 flex flex-wrap gap-2">
          <select className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-600 dark:bg-[#102a40]" value={refundMode} onChange={(event) => setRefundMode(event.target.value as 'cash' | 'credit')}>
            <option value="cash">رد نقدي بعد خصم الدين</option>
            <option value="credit">رصيد للعميل</option>
          </select>
          <button type="button" className="ui-button ui-button-secondary" aria-busy={savingAction === 'sale-return'} disabled={savingAction !== null || !selectedSaleLine} onClick={saleReturn}>{savingAction === 'sale-return' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'sale-return' ? 'جارٍ التنفيذ...' : 'مرتجع بيع'}</button>
          <button type="button" className="ui-button ui-button-secondary" aria-busy={savingAction === 'purchase-return'} disabled={savingAction !== null || !selectedPurchaseLine} onClick={purchaseReturn}>{savingAction === 'purchase-return' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'purchase-return' ? 'جارٍ التنفيذ...' : 'مرتجع شراء'}</button>
          </div>
        </div>

        <div className="mt-5 rounded-2xl border border-red-200/80 bg-red-50/60 p-4 dark:border-red-300/15 dark:bg-red-300/[0.04]">
          <p className="text-sm font-extrabold text-red-800 dark:text-red-200">إلغاء فاتورة بالكامل</p>
          <p className="mt-1 text-xs leading-5 text-red-700/80 dark:text-red-200/70">استخدم الإلغاء عند الحاجة لإبطال الفاتورة كاملة. سيُسجل التطبيق قيداً عكسياً مع الاحتفاظ بأثر العملية.</p>
          <label className="mt-3 block text-xs font-bold text-slate-600 dark:text-slate-300">سبب الإلغاء
          <input className="mt-1 min-h-11 w-full rounded-xl border border-red-200 bg-white px-3 dark:border-red-300/20 dark:bg-[#102a40]" placeholder="اكتب سبب الإلغاء" value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="mt-3 flex gap-2">
            <button type="button" className="min-h-11 rounded-xl border border-red-200 bg-white px-4 font-bold text-red-700 shadow-sm transition hover:bg-red-50 dark:border-red-300/20 dark:bg-[#102a40] disabled:opacity-50" disabled={savingAction !== null || !saleId} onClick={cancelSelectedSale}>{savingAction === 'sale-cancel' ? 'جارٍ الإلغاء...' : 'إلغاء فاتورة بيع'}</button>
            <button type="button" className="min-h-11 rounded-xl border border-red-200 bg-white px-4 font-bold text-red-700 shadow-sm transition hover:bg-red-50 dark:border-red-300/20 dark:bg-[#102a40] disabled:opacity-50" disabled={savingAction !== null || !purchaseId} onClick={cancelSelectedPurchase}>{savingAction === 'purchase-cancel' ? 'جارٍ الإلغاء...' : 'إلغاء فاتورة شراء'}</button>
          </div>
        </div>
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">{success}</p>}
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_8px_24px_rgba(16,36,58,0.035)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-extrabold text-[#16324F] dark:text-slate-100">سجل التدقيق</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">سجل محفوظ للمرتجعات والإلغاءات وأسبابها.</p>
          </div>
          <span className="rounded-lg bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">{audits.length} عملية</span>
        </div>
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
