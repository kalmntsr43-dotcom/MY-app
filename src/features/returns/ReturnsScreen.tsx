import { useScopedFlag } from '../../components/useScopedFlag'
import { FeatureTitle } from '../../components/ui'
import { useOperationTarget } from '../../components/useOperationTarget'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw, Package, Truck, AlertTriangle } from 'lucide-react'
import { db } from '../../data/db'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, findPendingOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import {
  cancelPurchase,
  cancelSale,
  createPurchaseReturn,
  createSaleReturn,
} from '../../domain/operations'
import type { AuditRecord, Product, Purchase, Sale, Store, SaleQuantityUnit } from '../../domain/types'

interface Props { store: Store }

const auditLabels: Record<AuditRecord['action'], string> = {
  sale_cancel: 'إلغاء فاتورة بيع', purchase_cancel: 'إلغاء فاتورة شراء',
  sale_return: 'مرتجع بيع', purchase_return: 'مرتجع شراء',
  damage: 'تسجيل تالف', stock_count: 'تسوية جرد',
}

function stockUnitLabel(unit: SaleQuantityUnit): string {
  return unit === 'piece' || unit === 'carton' ? 'حبة' : 'جرام'
}

function invoiceUnitLabel(unit: SaleQuantityUnit): string {
  const labels: Record<SaleQuantityUnit, string> = {
    piece: 'حبة', carton: 'كرتون', gram: 'جرام', kilogram: 'كيلو',
    half_kilogram: 'نصف كيلو', quarter_kilogram: 'ربع كيلو',
  }
  return labels[unit]
}

function validReturnQuantity(value: string, originalQuantity: number): boolean {
  try {
    const amount = parseIntegerAmount(value)
    return Number.isSafeInteger(originalQuantity) && amount > 0 && amount <= originalQuantity
  } catch { return false }
}

export function ReturnsScreen({ store }: Props) {
  useOperationTarget('record-return')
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
  const [loading, setLoading] = useScopedFlag(store.id, true)
  const [success, setSuccess] = useState('')
  const actionLock = useRef(false)
  const loadRevision = useRef(0)
  const [savingAction, setSavingAction] = useState<'sale-return' | 'purchase-return' | 'sale-cancel' | 'purchase-cancel' | null>(null)
  const [audits, setAudits] = useState<AuditRecord[]>([])
  const [pendingIntents, setPendingIntents] = useState<OperationIntentRecord[]>([])
  const [recoveryRevision, setRecoveryRevision] = useState(0)
  const recoveryScope = JSON.stringify([store.id, recoveryRevision])
  const [recoveryReady, setRecoveryReady] = useScopedFlag(recoveryScope)
  const [pendingReturnAction, setPendingReturnAction] = useState<'sale-return' | 'purchase-return' | 'sale-cancel' | 'purchase-cancel' | null>(null)

  const read = useCallback(async () => {
    const revision = ++loadRevision.current
    try {
      const [nextSales, nextPurchases, nextProducts, nextAudits] = await db.transaction('r', [db.sales, db.purchases, db.products, db.audits], () => Promise.all([
        db.sales.where('storeId').equals(store.id).toArray(),
        db.purchases.where('storeId').equals(store.id).toArray(),
        db.products.where('storeId').equals(store.id).toArray(),
        db.audits.where('storeId').equals(store.id).reverse().sortBy('createdAt'),
      ]))
      if (revision !== loadRevision.current) return
      setLoadError('')
      setSales(nextSales)
      setPurchases(nextPurchases)
      setProducts(nextProducts)
      setAudits(nextAudits)
    } catch (caught) {
      if (revision === loadRevision.current) setLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل فواتير المرتجعات وسجل التدقيق')
    } finally {
      if (revision === loadRevision.current) setLoading(false)
    }
  }, [store.id, setLoading])

  async function reload() {
    setLoading(true)
    setLoadError('')
    await read()
  }

  useEffect(() => { void read(); return () => { loadRevision.current += 1 } }, [read])

  useEffect(() => {
    let active = true
    async function restorePendingReturns() {
      const types = ['sale-return', 'purchase-return', 'sale-cancel', 'purchase-cancel']
      const all = (await listPendingOperationIntents(store.id)).filter((intent) => types.includes(intent.operationType))
      if (!active) return
      setPendingIntents(all)
      const latest = all.filter((intent) => intent.executionState !== 'completed').slice(-1)[0]
      if (!latest) { setPendingReturnAction(null); return }
      const command = latest.payload as Record<string, unknown>
      setPendingReturnAction(latest.operationType as 'sale-return' | 'purchase-return' | 'sale-cancel' | 'purchase-cancel')
      if (latest.operationType === 'sale-return') {
        const sale = await db.sales.get(String(command.saleId))
        if (!active) return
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
        if (!active) return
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
        if (!active) return
          if (!sale || sale.storeId !== store.id) { setError('فاتورة البيع المرتبطة بمسودة الإلغاء غير متاحة لهذا المحل.'); return }
          setSaleId(sale.id)
        } else {
          const purchase = await db.purchases.get(String(command.purchaseId))
        if (!active) return
          if (!purchase || purchase.storeId !== store.id) { setError('فاتورة الشراء المرتبطة بمسودة الإلغاء غير متاحة لهذا المحل.'); return }
          setPurchaseId(purchase.id)
        }
      }
      if (active) setError('تمت استعادة مسودة مرتجع أو إلغاء غير مكتملة. راجع البيانات ثم أعد المحاولة أو تجاهلها.')
    }
    void restorePendingReturns().then(() => { if (active) setRecoveryReady(true) }).catch((caught) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة المرتجع')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision, setRecoveryReady])

  async function refreshPendingReturns() {
    setRecoveryReady(false)
    const types = ['sale-return', 'purchase-return', 'sale-cancel', 'purchase-cancel']
    const pending = (await listPendingOperationIntents(store.id)).filter((intent) => types.includes(intent.operationType))
    setPendingIntents(pending)
    const latest = pending.filter(intent => intent.executionState !== 'completed').at(-1)
    setPendingReturnAction(latest ? latest.operationType as 'sale-return' | 'purchase-return' | 'sale-cancel' | 'purchase-cancel' : null)
    if (latest) setRecoveryRevision((value) => value + 1)
    else setRecoveryReady(true)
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
  const dataReady = !loading && !loadError
  const canSubmit = dataReady && recoveryReady
  const busy = savingAction !== null
  const confirmedSales = sales.filter(sale => sale.status === 'confirmed')
  const confirmedPurchases = purchases.filter(purchase => purchase.status === 'confirmed')
  const saleQuantityValid = Boolean(selectedSaleLine && validReturnQuantity(saleQuantity, selectedSaleLine.quantity))
  const purchaseQuantityValid = Boolean(selectedPurchaseLine && validReturnQuantity(purchaseQuantity, selectedPurchaseLine.quantity))
  const saleCanCancel = selectedSale?.status === 'confirmed' || (pendingReturnAction === 'sale-cancel' && Boolean(selectedSale))
  const purchaseCanCancel = selectedPurchase?.status === 'confirmed' || (pendingReturnAction === 'purchase-cancel' && Boolean(selectedPurchase))

  function changeSaleInvoice(id: string) {
    if (id === saleId) return
    const invoice = confirmedSales.find(sale => sale.id === id)
    setSaleId(id); setSaleProductId(!pendingReturnAction && recoveryReady && invoice?.lines.length === 1 ? '0' : ''); setSaleQuantity('1'); setRefundMode('cash'); setReason(''); setError(''); setSuccess('')
  }
  function changePurchaseInvoice(id: string) {
    if (id === purchaseId) return
    const invoice = confirmedPurchases.find(purchase => purchase.id === id)
    setPurchaseId(id); setPurchaseProductId(!pendingReturnAction && recoveryReady && invoice?.lines.length === 1 ? '0' : ''); setPurchaseQuantity('1'); setReason(''); setError(''); setSuccess('')
  }

  // Never create a second intent from edited data while an uncertain return exists.
  async function assertOriginalIntent(operationType: string, payload: unknown) {
    const latest = pendingIntents.filter(intent => intent.executionState !== 'completed').at(-1)
    if (!latest) return
    const original = await findPendingOperationIntent({ storeId: store.id, operationType, payload })
    if (original?.id !== latest.id || original.executionState === 'completed') {
      throw new Error('تختلف البيانات عن المسودة المحفوظة. استعد البيانات الأصلية أو احذف المسودة بعد التحقق قبل بدء عملية جديدة.')
    }
  }

  async function refreshAfterFailure() {
    await refreshPendingReturns().catch(() => {
      setRecoveryReady(false)
      setError('تعذر التحقق من حالة المسودات. أعد تحميل المسودات قبل متابعة العمليات.')
    })
  }

  async function saleReturn() {
    setError('')
    setSuccess('')
    if (actionLock.current || !canSubmit) return
    if (pendingReturnAction && pendingReturnAction !== 'sale-return') { setError('أكمل المسودة المحفوظة أولاً أو تجاهلها قبل بدء نوع آخر'); return }
    actionLock.current = true
    setSavingAction('sale-return')
    try {
      if (!saleId || saleProductId === '' || !selectedSaleLine) throw new Error('اختر فاتورة البيع وسطر الصنف المرتجع')
      if (!saleQuantityValid) throw new Error('أدخل كمية صحيحة لا تتجاوز الكمية الأصلية بوحدة المخزون')
      const command = {
        storeId: store.id,
        saleId,
        lines: [{ productId: selectedSaleLine.productId, saleLineId: selectedSaleLine.lineId, quantity: parseIntegerAmount(saleQuantity) }],
        refundMode,
      }
      await assertOriginalIntent('sale-return', command)
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'sale-return', payload: command },
        (idempotencyKey) => createSaleReturn({ ...command, idempotencyKey }),
      )
      setSaleProductId(''); setSaleQuantity('1')
      setSuccess('تم تنفيذ مرتجع البيع وإعادة المخزون')
      await refreshPendingReturns().catch(() => setError('حُفظت العملية، لكن تعذر تحديث حالة المسودات. أعد فتح الشاشة قبل إعادة المحاولة.'))
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر مرتجع البيع')
      await refreshAfterFailure()
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  async function purchaseReturn() {
    setError('')
    setSuccess('')
    if (actionLock.current || !canSubmit) return
    if (pendingReturnAction && pendingReturnAction !== 'purchase-return') { setError('أكمل المسودة المحفوظة أولاً أو تجاهلها قبل بدء نوع آخر'); return }
    actionLock.current = true
    setSavingAction('purchase-return')
    try {
      if (!purchaseId || purchaseProductId === '' || !selectedPurchaseLine) throw new Error('اختر فاتورة الشراء وسطر الصنف المرتجع')
      if (!purchaseQuantityValid) throw new Error('أدخل كمية صحيحة لا تتجاوز الكمية الأصلية بوحدة المخزون')
      const command = {
        storeId: store.id,
        purchaseId,
        lines: [{ productId: selectedPurchaseLine.productId, purchaseLineId: selectedPurchaseLine.lineId, quantity: parseIntegerAmount(purchaseQuantity) }],
      }
      await assertOriginalIntent('purchase-return', command)
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'purchase-return', payload: command },
        (idempotencyKey) => createPurchaseReturn({ ...command, idempotencyKey }),
      )
      setPurchaseProductId(''); setPurchaseQuantity('1')
      setSuccess('تم تنفيذ مرتجع الشراء')
      await refreshPendingReturns().catch(() => setError('حُفظت العملية، لكن تعذر تحديث حالة المسودات. أعد فتح الشاشة قبل إعادة المحاولة.'))
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر مرتجع الشراء')
      await refreshAfterFailure()
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  async function cancelSelectedSale() {
    setError('')
    setSuccess('')
    if (actionLock.current || !canSubmit) return
    if (pendingReturnAction && pendingReturnAction !== 'sale-cancel') { setError('أكمل المسودة المحفوظة أولاً أو تجاهلها قبل بدء نوع آخر'); return }
    if (!saleId || !saleCanCancel) { setError('اختر فاتورة البيع المؤكدة'); return }
    if (!window.confirm('سيتم إنشاء قيد عكسي لإلغاء فاتورة البيع. هل تريد المتابعة؟')) return
    actionLock.current = true
    setSavingAction('sale-cancel')
    try {
      if (!saleId) throw new Error('اختر فاتورة البيع')
      const command = { saleId, reason }
      await assertOriginalIntent('sale-cancel', command)
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'sale-cancel', payload: command },
        (idempotencyKey) => cancelSale(store.id, saleId, idempotencyKey, reason),
      )
      setSaleId(''); setSaleProductId(''); setSaleQuantity('1'); setReason('')
      setSuccess('تم إلغاء فاتورة البيع بقيد عكسي')
      await refreshPendingReturns().catch(() => setError('حُفظت العملية، لكن تعذر تحديث حالة المسودات. أعد فتح الشاشة قبل إعادة المحاولة.'))
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إلغاء فاتورة البيع')
      await refreshAfterFailure()
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  async function cancelSelectedPurchase() {
    setError('')
    setSuccess('')
    if (actionLock.current || !canSubmit) return
    if (pendingReturnAction && pendingReturnAction !== 'purchase-cancel') { setError('أكمل المسودة المحفوظة أولاً أو تجاهلها قبل بدء نوع آخر'); return }
    if (!purchaseId || !purchaseCanCancel) { setError('اختر فاتورة الشراء المؤكدة'); return }
    if (!window.confirm('سيتم إنشاء قيد عكسي لإلغاء فاتورة الشراء. هل تريد المتابعة؟')) return
    actionLock.current = true
    setSavingAction('purchase-cancel')
    try {
      if (!purchaseId) throw new Error('اختر فاتورة الشراء')
      const command = { purchaseId, reason }
      await assertOriginalIntent('purchase-cancel', command)
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'purchase-cancel', payload: command },
        (idempotencyKey) => cancelPurchase(store.id, purchaseId, idempotencyKey, reason),
      )
      setPurchaseId(''); setPurchaseProductId(''); setPurchaseQuantity('1'); setReason('')
      setSuccess('تم إلغاء فاتورة الشراء بقيد عكسي')
      await refreshPendingReturns().catch(() => setError('حُفظت العملية، لكن تعذر تحديث حالة المسودات. أعد فتح الشاشة قبل إعادة المحاولة.'))
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إلغاء فاتورة الشراء')
      await refreshAfterFailure()
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  return (
    <main dir="rtl" className="page-returns premium-finance-page mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      <header className="premium-page-header flex flex-col gap-4 rounded-[1.6rem] border border-slate-200/80 bg-white p-5 shadow-[0_12px_32px_rgba(16,36,58,0.045)] sm:flex-row sm:items-end sm:justify-between sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        <FeatureTitle icon={RotateCcw} kind="return" eyebrow="تسويات موثّقة" title="المرتجعات والإلغاء">
          نفّذ المرتجع من الفاتورة الأصلية، أو ألغِ الفاتورة كاملة مع الاحتفاظ بسجلها.
        </FeatureTitle>
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-600 dark:border-slate-700 dark:bg-ds-surface dark:text-slate-300">{dataReady ? confirmedSales.length : '—'} فواتير بيع</span>
          <span className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-600 dark:border-slate-700 dark:bg-ds-surface dark:text-slate-300">{dataReady ? confirmedPurchases.length : '—'} فواتير شراء</span>
          <button type="button" disabled={busy || loading} onClick={() => void reload()} className="ui-button ui-button-secondary text-xs">تحديث الفواتير</button>
        </div>
      </header>
      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status" aria-live="polite">جارٍ تحميل فواتير البيع والشراء وسجل التدقيق...</p>}
      {loadError && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200" role="alert"><span>تعذر تحديث بيانات المرتجعات. إذا ظهرت رسالة نجاح للعملية، فهي محفوظة ولم يتكرر تنفيذها.</span><button type="button" className="ui-button ui-button-secondary" onClick={() => void reload()}>إعادة تحميل البيانات</button></div>}
      {dataReady && (confirmedSales.length === 0 || confirmedPurchases.length === 0) && (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50/70 p-4 text-sm leading-6 text-blue-950">
          <strong>قبل تنفيذ المرتجع:</strong> اختر فاتورة مؤكدة أولاً، ثم اختر الصنف الموجود داخلها والكمية المراد إرجاعها. {confirmedSales.length === 0 ? 'لا توجد فواتير بيع مؤكدة حالياً. ' : ''}{confirmedPurchases.length === 0 ? 'لا توجد فواتير شراء مؤكدة حالياً.' : ''}
        </div>
      )}
      {!recoveryReady && <div role="status" className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--ds-line)] p-3 text-sm text-[var(--ds-muted)]"><span className="flex-1">يلزم التحقق من المسودات المحفوظة قبل تنفيذ العمليات.</span><button type="button" disabled={busy} className="ui-button ui-button-secondary" onClick={() => setRecoveryRevision(value => value + 1)}>إعادة تحميل المسودات</button></div>}
      <nav aria-label="نوع المرتجع" className="mt-3 grid grid-cols-2 gap-2">
        {([{ id: 'sale-return-panel', label: 'مرتجع من عميل' }, { id: 'purchase-return-panel', label: 'مرتجع إلى مورد' }]).map(item => <button key={item.id} type="button" className="ui-button ui-button-secondary" onClick={() => { const target = document.getElementById(item.id); target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'start', behavior: 'instant' }) }}>{item.label}</button>)}
      </nav>
      <section id="record-return" tabIndex={-1} aria-labelledby="record-return-title" style={{ scrollMarginTop: 'calc(var(--workspace-header-height, 68px) + 16px)' }} className="ui-surface mt-5 min-w-0 rounded-2xl p-4 sm:p-6">
        <div className="mb-4">
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4 dark:border-slate-700"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-teal-50 text-lg text-ds-action dark:bg-teal-300/10 dark:text-teal-200" aria-hidden="true"><RotateCcw size={21} /></span><div><h2 id="record-return-title" className="font-extrabold text-[var(--ds-ink)]">سجّل مرتجعاً</h2><p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">كل مرتجع مرتبط بسطر محدد من فاتورته الأصلية.</p></div></div>
        </div>
        <div className="return-options grid min-w-0 gap-4">
          <div id="sale-return-panel" tabIndex={-1} style={{ scrollMarginTop: "calc(var(--workspace-header-height, 68px) + 16px)" }} className="min-w-0 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-4" aria-labelledby="sale-return-title">
            <h3 id="sale-return-title" className="flex items-center gap-2 font-extrabold text-[var(--ds-ink)]"><Package size={20} className="shrink-0 text-[var(--control-focus)]" aria-hidden="true" />مرتجع من عميل</h3>
            <p className="mt-1 text-xs leading-6 text-[var(--ds-muted)]">اختر فاتورة البيع والصنف والكمية، ثم طريقة رد القيمة.</p>
            <div className="mt-3 grid gap-3">
              <label className="block text-xs font-bold text-[var(--ds-ink)]">فاتورة البيع
          <select className="ui-field mt-1 text-sm" value={saleId} disabled={busy || !dataReady || (pendingReturnAction !== null && pendingReturnAction !== 'sale-return' && pendingReturnAction !== 'sale-cancel')} onChange={(event) => changeSaleInvoice(event.target.value)}>
            <option value="">اختر فاتورة بيع</option>
            {sales.filter(sale => sale.status === 'confirmed' || (pendingReturnAction === 'sale-cancel' && sale.id === saleId)).map((sale) => <option key={sale.id} value={sale.id}>{sale.id.slice(0, 8)} · {formatMoney(sale.total)} · {sale.dateKey}</option>)}
          </select>
          </label>
              <label className="block text-xs font-bold text-[var(--ds-ink)]">الصنف المرتجع من البيع
          <select className="ui-field mt-1 text-sm" value={saleProductId} onChange={(event) => { setSaleProductId(event.target.value); setSaleQuantity('1') }} disabled={busy || !dataReady || !selectedSale || (pendingReturnAction !== null && pendingReturnAction !== 'sale-return')}>
            <option value="">اختر سطر البيع المرتجع</option>
            {(selectedSale?.lines ?? []).map((line, index) => {
              const product = products.find((item) => item.id === line.productId)
              return <option key={line.lineId ?? `sale-line-${index}`} value={String(index)}>{product?.name ?? 'صنف محذوف'}{line.variantLabelSnapshot ? ` · ${line.variantLabelSnapshot}` : ''} · {line.enteredQuantity} {invoiceUnitLabel(line.enteredUnit)} · {formatMoney(line.unitPrice)}</option>
            })}
          </select>
          </label>
              {selectedSale?.lines.length === 1 && selectedSaleLine && !pendingReturnAction && <p className="text-xs leading-6 text-[var(--ds-muted)]">الصنف الوحيد في الفاتورة محدد. راجع الكمية وطريقة التسوية قبل التنفيذ.</p>}
              <label className="block text-xs font-bold text-[var(--ds-ink)]">كمية مرتجع البيع
          <input inputMode="numeric" className="ui-field mt-1 text-sm" placeholder="أدخل الكمية" value={saleQuantity} disabled={busy || !dataReady || !selectedSaleLine || (pendingReturnAction !== null && pendingReturnAction !== 'sale-return')} aria-invalid={Boolean(selectedSaleLine && !saleQuantityValid)} onChange={(event) => setSaleQuantity(event.target.value)} />
            {selectedSaleLine && <span className="mt-2 block rounded-lg bg-[var(--ds-surface)] p-2 text-xs leading-6 text-[var(--ds-muted)]">أدخل الكمية بوحدة المخزون: <strong className="text-[var(--ds-ink)]">{stockUnitLabel(selectedSaleLine.enteredUnit)}</strong>. الكمية الأصلية: {selectedSaleLine.quantity} {stockUnitLabel(selectedSaleLine.enteredUnit)}. يحدد النظام المتبقي القابل للإرجاع عند التنفيذ.</span>}
            {selectedSaleLine && !saleQuantityValid && <span className="mt-1 block text-xs text-[var(--danger)]">الكمية يجب أن تكون موجبة ولا تتجاوز الكمية الأصلية.</span>}
          </label>
              <label className="block text-xs font-bold text-[var(--ds-ink)]">طريقة تسوية مرتجع البيع
                <select className="ui-field mt-1 text-sm" value={refundMode} disabled={busy || !dataReady || (pendingReturnAction !== null && pendingReturnAction !== 'sale-return')} onChange={(event) => setRefundMode(event.target.value as 'cash' | 'credit')}>
            <option value="cash">رد نقدي بعد خصم الدين</option>
            <option value="credit">رصيد للعميل</option>
          </select>
              </label>
              <button type="button" className="ui-button ui-button-primary w-full" aria-busy={savingAction === 'sale-return'} disabled={busy || !canSubmit || !saleQuantityValid || (pendingReturnAction !== null && pendingReturnAction !== 'sale-return')} onClick={saleReturn}>{savingAction === 'sale-return' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'sale-return' ? 'جارٍ التنفيذ...' : 'مرتجع بيع'}</button>
            </div>
          </div>
          <div id="purchase-return-panel" tabIndex={-1} style={{ scrollMarginTop: "calc(var(--workspace-header-height, 68px) + 16px)" }} className="min-w-0 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-4" aria-labelledby="purchase-return-title">
            <h3 id="purchase-return-title" className="flex items-center gap-2 font-extrabold text-[var(--ds-ink)]"><Truck size={20} className="shrink-0 text-[var(--control-focus)]" aria-hidden="true" />مرتجع إلى مورد</h3>
            <p className="mt-1 text-xs leading-6 text-[var(--ds-muted)]">اختر فاتورة الشراء والصنف والكمية المراد إرجاعها.</p>
            <div className="mt-3 grid gap-3">
              <label className="block text-xs font-bold text-[var(--ds-ink)]">فاتورة الشراء
          <select className="ui-field mt-1 text-sm" value={purchaseId} disabled={busy || !dataReady || (pendingReturnAction !== null && pendingReturnAction !== 'purchase-return' && pendingReturnAction !== 'purchase-cancel')} onChange={(event) => changePurchaseInvoice(event.target.value)}>
            <option value="">اختر فاتورة شراء</option>
            {purchases.filter(purchase => purchase.status === 'confirmed' || (pendingReturnAction === 'purchase-cancel' && purchase.id === purchaseId)).map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.id.slice(0, 8)} · {formatMoney(purchase.total)} · {purchase.dateKey}</option>)}
          </select>
          </label>
              <label className="block text-xs font-bold text-[var(--ds-ink)]">الصنف المرتجع من الشراء
          <select className="ui-field mt-1 text-sm" value={purchaseProductId} onChange={(event) => { setPurchaseProductId(event.target.value); setPurchaseQuantity('1') }} disabled={busy || !dataReady || !selectedPurchase || (pendingReturnAction !== null && pendingReturnAction !== 'purchase-return')}>
            <option value="">اختر سطر الشراء المرتجع</option>
            {(selectedPurchase?.lines ?? []).map((line, index) => {
              const product = products.find((item) => item.id === line.productId)
              return <option key={line.lineId ?? `purchase-line-${index}`} value={String(index)}>{product?.name ?? 'صنف محذوف'}{line.variantLabelSnapshot ? ` · ${line.variantLabelSnapshot}` : ''} · {line.enteredQuantity} {invoiceUnitLabel(line.enteredUnit)} · {formatMoney(line.unitCost)}</option>
            })}
          </select>
          </label>
              {selectedPurchase?.lines.length === 1 && selectedPurchaseLine && !pendingReturnAction && <p className="text-xs leading-6 text-[var(--ds-muted)]">الصنف الوحيد في الفاتورة محدد. راجع الكمية قبل التنفيذ.</p>}
              <label className="block text-xs font-bold text-[var(--ds-ink)]">كمية مرتجع الشراء
          <input inputMode="numeric" className="ui-field mt-1 text-sm" placeholder="أدخل الكمية" value={purchaseQuantity} disabled={busy || !dataReady || !selectedPurchaseLine || (pendingReturnAction !== null && pendingReturnAction !== 'purchase-return')} aria-invalid={Boolean(selectedPurchaseLine && !purchaseQuantityValid)} onChange={(event) => setPurchaseQuantity(event.target.value)} />
            {selectedPurchaseLine && <span className="mt-2 block rounded-lg bg-[var(--ds-surface)] p-2 text-xs leading-6 text-[var(--ds-muted)]">أدخل الكمية بوحدة المخزون: <strong className="text-[var(--ds-ink)]">{stockUnitLabel(selectedPurchaseLine.enteredUnit)}</strong>. الكمية الأصلية: {selectedPurchaseLine.quantity} {stockUnitLabel(selectedPurchaseLine.enteredUnit)}. يحدد النظام المتبقي القابل للإرجاع عند التنفيذ.</span>}
            {selectedPurchaseLine && !purchaseQuantityValid && <span className="mt-1 block text-xs text-[var(--danger)]">الكمية يجب أن تكون موجبة ولا تتجاوز الكمية الأصلية.</span>}
          </label>
              <button type="button" className="ui-button ui-button-primary w-full" aria-busy={savingAction === 'purchase-return'} disabled={busy || !canSubmit || !purchaseQuantityValid || (pendingReturnAction !== null && pendingReturnAction !== 'purchase-return')} onClick={purchaseReturn}>{savingAction === 'purchase-return' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'purchase-return' ? 'جارٍ التنفيذ...' : 'مرتجع شراء'}</button>
            </div>
          </div>
        </div>

        <div className="mt-5 rounded-2xl border border-red-200/80 bg-red-50/60 p-4 dark:border-red-300/15 dark:bg-red-300/[0.04]">
          <p className="flex items-center gap-2 text-sm font-extrabold text-red-800 dark:text-red-200"><AlertTriangle size={19} aria-hidden="true" />إلغاء فاتورة بالكامل</p>
          <p className="mt-1 text-xs leading-5 text-red-700/80 dark:text-red-200/70">استخدم الإلغاء عند الحاجة لإبطال الفاتورة كاملة. سيُسجل التطبيق قيداً عكسياً مع الاحتفاظ بأثر العملية.</p>
          <label className="mt-3 block text-xs font-bold text-slate-600 dark:text-slate-300">سبب الإلغاء
          <input className="ui-field mt-1 text-sm" placeholder="اكتب سبب الإلغاء" value={reason} disabled={busy || !dataReady || (pendingReturnAction !== null && !pendingReturnAction.endsWith('-cancel'))} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button type="button" className="ui-button ui-button-danger" disabled={busy || !canSubmit || !saleCanCancel || (pendingReturnAction !== null && pendingReturnAction !== 'sale-cancel')} aria-busy={savingAction === 'sale-cancel'} onClick={cancelSelectedSale}>{savingAction === 'sale-cancel' ? 'جارٍ الإلغاء...' : 'إلغاء فاتورة بيع'}</button>
            <button type="button" className="ui-button ui-button-danger" disabled={busy || !canSubmit || !purchaseCanCancel || (pendingReturnAction !== null && pendingReturnAction !== 'purchase-cancel')} aria-busy={savingAction === 'purchase-cancel'} onClick={cancelSelectedPurchase}>{savingAction === 'purchase-cancel' ? 'جارٍ الإلغاء...' : 'إلغاء فاتورة شراء'}</button>
          </div>
        </div>
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100" role="status">{success}</p>}
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_8px_24px_rgba(16,36,58,0.035)] sm:p-6 dark:border-slate-700 dark:bg-ds-surface">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-extrabold text-ds-ink dark:text-slate-100">سجل التدقيق</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">سجل محفوظ للمرتجعات والإلغاءات وأسبابها.</p>
          </div>
          <span className="rounded-lg bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">{dataReady ? audits.length : '—'} عملية</span>
        </div>
        {!dataReady ? <p className="mt-2 text-sm text-[var(--ds-muted)]">سجل التدقيق غير متاح حتى يكتمل تحميل البيانات.</p> : audits.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">لا توجد عمليات تدقيق مسجلة بعد.</p>
        ) : audits.map((audit) => (
          <article key={audit.id} className="return-entry mt-2 rounded-xl border p-3">
            <div className="flex justify-between gap-3"><strong className="min-w-0 break-words text-[var(--ds-ink)]">{auditLabels[audit.action] ?? audit.action}</strong><span className="text-xs text-slate-500">{audit.dateKey}</span></div>
            <p className="mt-1 text-sm">{audit.details}</p>
            {audit.reason && <p className="mt-1 text-xs text-red-700">السبب: {audit.reason}</p>}
          </article>
        ))}
      </section>
    </main>
  )
}
