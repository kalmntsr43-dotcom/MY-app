import { InvoiceImport, type ImportedDraft } from './InvoiceImport'
import { InlinePurchaseProduct } from './InlinePurchaseProduct'
import { importedPurchaseKey, normalizeSupplierInvoiceReference } from './invoiceImport'
import { useReadSnapshot } from '../../components/useReadSnapshot'
import { loadPurchaseSnapshot, emptySnapshot } from './loadPurchaseSnapshot'
import { useScopedFlag } from '../../components/useScopedFlag'
import { FeatureTitle } from '../../components/ui'
import { useOperationTarget } from '../../components/useOperationTarget'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../../data/db'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'
import { createSupplier } from '../../domain/contacts'
import { createPurchase } from '../../domain/operations'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Product, ProductVariant, Purchase, SaleQuantityUnit, Store } from '../../domain/types'
import { NavLink } from 'react-router-dom'
import { BarcodeScanner } from '../barcode/BarcodeScanner'
import { createProductBarcodeLookup } from '../sale/barcodeLookup'
import { calculatePurchaseDraftTotal, calculatePurchaseSettlement, calculatePurchaseLineTotal, getPurchaseUnits, previewPurchaseDraft } from './purchaseDraft'
import { Package, Truck, Wallet } from 'lucide-react'
import { createArabicPdf, sharePdfViaSystem } from '../../domain/pdfShare'
import { buildReceiptPrintCss, getPrintPreferences } from '../../domain/printPreferences'


function escapeHtml(value: string): string {
  const replacements: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return value.replace(/[&<>"']/g, (character) => replacements[character] ?? character)
}

interface Props { store: Store }
interface DraftLine {
  productId: string
  variantId?: string
  quantity: string
  unit: SaleQuantityUnit
  unitCost: string
  variantLabel?: string
}

function purchaseVariantLabel(variant?: ProductVariant): string {
  if (!variant) return 'خيار المنتج'
  const extra = Object.entries(variant.attributes ?? {})
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([key, value]) => `${key}: ${String(value)}`)
  return [variant.size, variant.color, variant.model, ...extra].filter(Boolean).join(' / ')
}

function tryParseAmount(value: string): number | null {
  try {
    return parseIntegerAmount(value)
  } catch {
    return null
  }
}

function defaultPurchaseUnit(product: Product): SaleQuantityUnit {
  return product.unit === 'gram' ? 'kilogram' : 'piece'
}

function defaultUnitCost(product: Product, unit: SaleQuantityUnit): number {
  if (product.unit === 'piece') {
    return unit === 'carton'
      ? product.lastKnownCost * product.unitsPerCarton
      : product.lastKnownCost
  }
  if (unit === 'half_kilogram') return Math.round(product.lastKnownCost / 2)
  if (unit === 'quarter_kilogram') return Math.round(product.lastKnownCost / 4)
  if (unit === 'gram') return product.lastKnownCost
  return product.lastKnownCost
}

function unitLabel(unit: SaleQuantityUnit): string {
  switch (unit) {
    case 'carton': return 'كرتون'
    case 'kilogram': return 'كيلو'
    case 'half_kilogram': return 'نصف كيلو'
    case 'quarter_kilogram': return 'ربع كيلو'
    case 'gram': return 'جرام'
    default: return 'حبة'
  }
}

export function PurchasesScreen({ store }: Props) {
  useOperationTarget('purchase-items')
  const navigate = useNavigate()
  const load = useCallback(() => loadPurchaseSnapshot(store.id), [store.id])
  const { data: { products, suppliers, purchases }, loading, loadError, reload } = useReadSnapshot(store.id, emptySnapshot, load, 'تعذر تحميل بيانات المشتريات')
  const [supplierId, setSupplierId] = useState('')
  const [invoiceSearch,setInvoiceSearch]=useState('')
  const invoiceQuery=normalizeSupplierInvoiceReference(invoiceSearch)
  const visiblePurchases=useMemo(()=>invoiceQuery?purchases.filter(p=>Boolean(p.supplierInvoiceReference)&&normalizeSupplierInvoiceReference(p.supplierInvoiceReference??'').includes(invoiceQuery)):purchases,[purchases,invoiceQuery])
  const productById=useMemo(()=>new Map(products.map(product=>[product.id,product])),[products])
  const productOptions=useMemo(()=>products.map(product=><option key={product.id} value={product.id}>{product.name} · المتوفر {product.quantity}</option>),[products])
  const lookupBarcode=useMemo(()=>createProductBarcodeLookup(products),[products])
  const [importReference,setImportReference]=useState('')
  const [importSupplier,setImportSupplier]=useState('')
  const [importTotal,setImportTotal]=useState<number|null>(null)
  // Only expose the variants read for this exact catalog; stale completions
  // cannot re-enable invoice import after a store change or a reload.
  const [variantSnapshot,setVariantSnapshot]=useState<{storeId:string;products:Product[];items:ProductVariant[]}|null>(null)
  const importReady=variantSnapshot?.storeId===store.id && variantSnapshot.products===products
  const importVariants=importReady ? variantSnapshot.items : []
  useEffect(() => {
    if (loading || loadError || store.role==='cashier') return
    let active = true
    void db.productVariants.where('storeId').equals(store.id).filter(v=>!v.archived).toArray()
      .then(items=>{if(active)setVariantSnapshot({storeId:store.id,products,items})})
      .catch(()=>{if(active)setVariantSnapshot(null)})
    return ()=>{active=false}
  }, [store.id, store.role, products, loading, loadError])
  const [supplierName, setSupplierName] = useState('')
  const [supplierPhone, setSupplierPhone] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [selectedVariantId, setSelectedVariantId] = useState('')
  const [selectedVariants, setSelectedVariants] = useState<ProductVariant[]>([])
  const [draftLines, setDraftLines] = useState<DraftLine[]>([])
  const [quantity, setQuantity] = useState('1')
  const [unit, setUnit] = useState<SaleQuantityUnit>('piece')
  const [unitCost, setUnitCost] = useState('0')
  const [cashPaid, setCashPaid] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const actionLock = useRef(false)
  const [savingSupplier, setSavingSupplier] = useState(false)
  const [pendingIntents, setPendingIntents] = useState<OperationIntentRecord[]>([])
  const [recoveryRevision, setRecoveryRevision] = useState(0)
  const recoveryScope = JSON.stringify([store.id, recoveryRevision])
  const [recoveryReady, setRecoveryReady] = useScopedFlag(recoveryScope)



  useEffect(() => {
    let active = true
    async function restorePendingPurchase() {
      const pending = await listPendingOperationIntents(store.id, 'purchase')
      if (!active) return
      setPendingIntents(pending)
      const latest = pending.filter((intent) => intent.executionState !== 'completed').at(-1)
      if (!latest) return
      const command = latest.payload as { supplierId?: string; lines: Array<{ productId: string; variantId?: string; quantity: number; unit: SaleQuantityUnit; unitCost: number }> ; cashPaid: number; importReference?: string; importTotal?: number }
      setSupplierId(command.supplierId ?? '')
      setImportReference(command.importReference ?? '')
      setImportSupplier(command.importReference ? command.supplierId ?? '' : '')
      setImportTotal(command.importReference ? command.importTotal ?? calculatePurchaseDraftTotal(command.lines) : null)
      const restoredLines = await Promise.all((command.lines ?? []).map(async (line) => {
        const product = await db.products.get(line.productId)
        const variant = line.variantId ? await db.productVariants.get(line.variantId) : undefined
        return {
          valid: Boolean(product && product.storeId === store.id && (!line.variantId || (variant && variant.storeId === store.id && variant.productId === line.productId))),
          draft: { productId: line.productId, variantId: line.variantId, quantity: String(line.quantity), unit: line.unit, unitCost: String(line.unitCost), variantLabel: line.variantId ? purchaseVariantLabel(variant) : undefined },
        }
      }))
      if (!active) return
      if (restoredLines.some((line) => !line.valid)) {
        setError('تعذر استعادة أحد أصناف مسودة الشراء. لا تحفظ فاتورة ناقصة؛ راجع الأصناف أو احذف المسودة المحلية بعد التأكد من نتيجة المحاولة السابقة.')
        return
      }
      setDraftLines(restoredLines.map((line) => line.draft))
      setCashPaid(String(command.cashPaid ?? ''))
      setError('تمت استعادة مسودة شراء غير مكتملة. راجعها ثم أعد المحاولة أو تجاهلها.')
    }
    void restorePendingPurchase().then(() => { if (active) setRecoveryReady(true) }).catch((caught) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة الشراء')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision, setRecoveryReady])

  async function acknowledgeCompleted(intent: OperationIntentRecord) {
    if (actionLock.current) throw new Error('توجد عملية قيد الحفظ')
    await acknowledgeCompletedOperationIntent(intent.id)
    const remaining = await listPendingOperationIntents(store.id, 'purchase')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
  }

  async function discardPending(intent: OperationIntentRecord) {
    if (actionLock.current) throw new Error('توجد عملية قيد الحفظ')
    await discardPendingOperationIntent(intent.id)
    const remaining = await listPendingOperationIntents(store.id, 'purchase')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
    else {
      setDraftLines([])
      setImportReference('');setImportSupplier('');setImportTotal(null)
      setSupplierId('')
      setCashPaid('')
    }
  }

  const selectedProduct = productById.get(selectedId) ?? null
  useEffect(() => {
    let active = true
    if (!selectedId) return () => { active = false }
    db.productVariants.where('[storeId+productId]').equals([store.id, selectedId])
      .filter((variant) => !variant.archived)
      .toArray()
      .then((items) => { if (active) setSelectedVariants(items) })
      .catch(() => { if (active) setSelectedVariants([]) })
    return () => { active = false }
  }, [store.id, selectedId])
  const preview = useMemo(() => previewPurchaseDraft(draftLines, cashPaid, Boolean(supplierId)), [draftLines, cashPaid, supplierId])
  const draftTotalLabel = preview.total === null ? '—' : formatMoney(preview.total)
  const purchaseBusy = saving || savingSupplier
  const supplierNames = useMemo(() => new Map(suppliers.map((supplier) => [supplier.id, supplier.name])), [suppliers])

  const addProductToDraft = useCallback((product: Product, chosenUnit = defaultPurchaseUnit(product), chosenQuantity = '1', chosenCost = defaultUnitCost(product, chosenUnit), variantId?: string, variantRecord?: ProductVariant) => {
    if(actionLock.current||importReference)return
    setDraftLines((current) => {
      const existing = current.find((line) => line.productId === product.id && line.variantId === variantId && line.unit === chosenUnit && line.unitCost === String(chosenCost))
      if (existing) {
        return current.map((line) => line === existing
          ? { ...line, quantity: String((Number(line.quantity) || 0) + (Number(chosenQuantity) || 1)) }
          : line)
      }
      return [...current, {
        productId: product.id,
        variantId,
        variantLabel: variantId ? purchaseVariantLabel(variantRecord ?? selectedVariants.find((item) => item.id === variantId)) : undefined,
        quantity: chosenQuantity,
        unit: chosenUnit,
        unitCost: String(chosenCost),
      }]
    })
    setError('')
    setSuccess('')
  }, [selectedVariants,importReference])

  function addSelectedProduct() {
    if (!selectedProduct) {
      setError('اختر الصنف أولاً')
      return
    }
    try {
      if (selectedVariants.length > 0 && !selectedVariantId) throw new Error('اختر المقاس أو اللون أولاً')
      const count = parseIntegerAmount(quantity)
      const cost = parseIntegerAmount(unitCost)
      addProductToDraft(selectedProduct, unit, String(count), cost, selectedVariantId || undefined)
      setQuantity('1')
      setUnitCost(String(defaultUnitCost(selectedProduct, unit)))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تحقق من الكمية والتكلفة')
    }
  }

  const handleBarcode = useCallback(async (value: string) => {
    const code = value.trim()
    if (!code || actionLock.current || importReference) return
    const variants = await db.productVariants.where('storeId').equals(store.id)
      .filter(item => !item.archived && item.barcode?.trim() === code).toArray()
    const matches = lookupBarcode(code)
    if (variants.length + matches.length > 1) {
      setError('الباركود مرتبط بأكثر من صنف أو وحدة؛ راجع بيانات المنتج قبل الشراء')
      return
    }
    if (variants.length === 1) {
      const variant = variants[0]
      const product = productById.get(variant.productId)
      if (!product) { setError('المنتج المرتبط بباركود الخيار غير موجود'); return }
      addProductToDraft(product, defaultPurchaseUnit(product), '1', variant.unitCost || defaultUnitCost(product, defaultPurchaseUnit(product)), variant.id, variant)
      return
    }
    const match = matches[0]
    if (!match) {
      setError(`الباركود غير مرتبط بصنف: ${value}`)
      return
    }
    addProductToDraft(match.product, match.unit, '1', defaultUnitCost(match.product, match.unit))
  }, [lookupBarcode, productById, store.id, addProductToDraft, importReference])

  async function addSupplier() {
    setError('')
    if (actionLock.current||importReference) return
    if (!supplierName.trim()) {
      setError('يرجى إدخال اسم المورد')
      return
    }
    try {
      actionLock.current = true
      setSavingSupplier(true)
      const supplier = await createSupplier({
        storeId: store.id,
        name: supplierName,
        phone: supplierPhone,
      })
      setSupplierId(supplier.id)
      setSupplierName('')
      setSupplierPhone('')
      await reload()
      setSuccess('تمت إضافة المورد وربطه بفاتورة الشراء')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذرت إضافة المورد')
    } finally {
      actionLock.current = false
      setSavingSupplier(false)
    }
  }

  async function applyImportedDraft(draft: ImportedDraft) {
    if(actionLock.current||loading||loadError||!recoveryReady||pendingIntents.some(i=>i.executionState!=='completed')||draftLines.length)throw new Error('أكمل الفاتورة الحالية أو المسودة المعلقة أولاً')
    if(!suppliers.some(s=>s.id===draft.supplierId)||!draft.retail.length)throw new Error('تعذر مطابقة الفاتورة')
    actionLock.current=true;setSaving(true)
    try {
      const key=await importedPurchaseKey(store.id,draft.supplierId,draft.reference)
      const duplicate=await db.purchases.where('storeId').equals(store.id).filter(p=>p.idempotencyKey===key||(p.supplierId===draft.supplierId&&p.supplierInvoiceReferenceNormalized===normalizeSupplierInvoiceReference(draft.reference))).first()
      if(duplicate)throw new Error('رقم فاتورة المورد مسجل بالفعل؛ راجع سجل الشراء')
    }finally{actionLock.current=false;setSaving(false)}
    setImportReference(draft.reference);setImportSupplier(draft.supplierId);setImportTotal(draft.total)
    setDraftLines(draft.retail.map(l=>({...l,variantLabel:l.variantId?purchaseVariantLabel(importVariants.find(v=>v.id===l.variantId)):undefined})))
    setSupplierId(draft.supplierId)
    setCashPaid(draft.cashPaid)
    setError('')
    setSuccess('نُقلت الفاتورة إلى المسودة. راجعها واحفظها من الزر المعتاد.')
  }

  async function savePurchase() {
    setError('')
    setSuccess('')
    if (actionLock.current || loading || loadError || !recoveryReady) return
    if (draftLines.length === 0) {
      setError('أضف صنفاً واحداً على الأقل إلى فاتورة الشراء')
      return
    }
    if (!preview.ready) { setError(preview.error || 'تحقق من بيانات الفاتورة'); return }
    if(importReference && (supplierId!==importSupplier||preview.total!==importTotal)){setError('المورد أو الإجمالي لا يطابق الفاتورة المستوردة. ألغِ المسودة وأعد مراجعتها.');return}
    try {
      actionLock.current = true
      setSaving(true)
      const lines = draftLines.map((line) => {
        const count = parseIntegerAmount(line.quantity)
        const cost = parseIntegerAmount(line.unitCost)
        const lineTotal = calculatePurchaseLineTotal(count, cost, line.unit)
        if (!Number.isSafeInteger(lineTotal)) throw new Error('إجمالي أحد الأصناف يتجاوز الحد المالي المسموح')
        return { productId: line.productId, variantId: line.variantId, quantity: count, unit: line.unit, unitCost: cost, lineTotal }
      })
      const total = calculatePurchaseDraftTotal(lines)
      const settlement = calculatePurchaseSettlement(
        total,
        cashPaid.trim() === '' ? null : parseIntegerAmount(cashPaid),
        Boolean(supplierId),
      )

      const invoiceKey=importReference?await importedPurchaseKey(store.id,supplierId,importReference):undefined
      const purchaseCommand = {
        ...(importReference?{importReference,importTotal}:{}),
        storeId: store.id,
        supplierId: supplierId || undefined,
        lines,
        cashPaid: settlement.cashPaid,
        creditPaid: settlement.creditPaid,
      }
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'purchase', payload: purchaseCommand },
        (idempotencyKey) => createPurchase({ ...purchaseCommand, idempotencyKey }),
        { requireOriginalPending: true, ...(invoiceKey?{purchaseInvoiceKey:invoiceKey}:{}) },
      )
      setSuccess(`تم حفظ فاتورة الشراء بقيمة ${formatMoney(total)} وتحديث المخزون`)
      setDraftLines([])
      setImportReference('');setImportSupplier('');setImportTotal(null)
      setCashPaid('')
      setSelectedId('')
      setSelectedVariantId('')
      setSelectedVariants([])
      setQuantity('1')
      setUnitCost('0')
      const remainingIntents = await listPendingOperationIntents(store.id, 'purchase')
      setPendingIntents(remainingIntents)
      if (remainingIntents.length > 0) setRecoveryRevision((value) => value + 1)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ فاتورة الشراء')
      setRecoveryReady(false); setRecoveryRevision(value => value + 1)
    } finally {
      actionLock.current = false
      setSaving(false)
    }
  }


  function createPurchasePdfFile(purchase: Purchase): File {
    const rows = purchase.lines.map((line) => {
      const product = productById.get(line.productId)
      return { label: `${product?.name ?? 'صنف غير موجود'}${line.variantLabelSnapshot ? ` · ${line.variantLabelSnapshot}` : ''}`, detail: `${line.enteredQuantity} ${unitLabel(line.enteredUnit)} · تكلفة ${formatMoney(line.unitCost)}`, amount: formatMoney(line.lineTotal) }
    })
    const title = purchase.status === 'cancelled' ? 'فاتورة شراء ملغاة' : 'فاتورة شراء'
    return createArabicPdf({
      storeName: store.name, title, reference: purchase.id.slice(0, 8), date: purchase.dateKey, rows,
      totals: [
        ...(purchase.supplierInvoiceReference?[{label:'رقم فاتورة المورد',value:purchase.supplierInvoiceReference}]:[]),
        { label: 'إجمالي الفاتورة', value: formatMoney(purchase.total), emphasis: true },
        { label: 'المدفوع نقداً', value: formatMoney(purchase.cashPaid) },
        { label: 'المتبقي للمورد', value: formatMoney(purchase.creditPaid), emphasis: true },
        ...(purchase.status === 'cancelled' ? [{ label: 'الحالة', value: 'ملغاة' }] : []),
      ],
    }, `فاتورة-شراء-${purchase.id.slice(0, 8)}.pdf`)
  }

  function printPurchase(purchase: Purchase) {
    const win = window.open('', '_blank', 'width=420,height=720')
    if (!win) { setError('المتصفح منع فتح نافذة طباعة فاتورة الشراء'); return }
    const printCss = buildReceiptPrintCss(getPrintPreferences(store.id))
    const supplierName = supplierNames.get(purchase.supplierId ?? '') ?? 'مورد غير مسجل'
    const rows = purchase.lines.map((line) => {
      const product = productById.get(line.productId)
      const name = `${product?.name ?? 'صنف غير موجود'}${line.variantLabelSnapshot ? ` · ${line.variantLabelSnapshot}` : ''}`
      return `<tr><td>${escapeHtml(name)}</td><td>${line.enteredQuantity} ${unitLabel(line.enteredUnit)}<br><span class="muted">تكلفة الوحدة: ${formatMoney(line.unitCost)}</span></td><td>${formatMoney(line.lineTotal)}</td></tr>`
    }).join('')
    const title = purchase.status === 'cancelled' ? 'فاتورة شراء ملغاة' : 'فاتورة شراء'
    win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${printCss}</style></head><body>
      <h1>${escapeHtml(store.name)}</h1><p class="muted">${title} · رقم ${escapeHtml(purchase.id.slice(0, 8))}</p>
      <p class="muted">المورد: ${escapeHtml(supplierName)} · التاريخ: ${escapeHtml(purchase.dateKey)}</p>
      ${purchase.supplierInvoiceReference?`<p class="muted">رقم فاتورة المورد: ${escapeHtml(purchase.supplierInvoiceReference)}</p>`:''}
      ${purchase.status === 'cancelled' ? '<p class="cancelled">هذه الفاتورة ملغاة ولا تمثل شراءً سارياً.</p>' : ''}
      <table><thead><tr><th>الصنف</th><th>الكمية / تكلفة الوحدة</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="totals"><div class="line grand"><span>إجمالي الفاتورة</span><strong>${formatMoney(purchase.total)}</strong></div><div class="line"><span>المدفوع نقداً</span><strong>${formatMoney(purchase.cashPaid)}</strong></div><div class="line"><span>المتبقي للمورد</span><strong>${formatMoney(purchase.creditPaid)}</strong></div></div>
      <div class="actions"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
    </body></html>`)
    win.document.close()
  }

  async function sharePurchasePdf(purchase: Purchase) {
    try {
      const result = await sharePdfViaSystem(createPurchasePdfFile(purchase), 'فاتورة شراء', `فاتورة شراء من ${store.name} · رقم ${purchase.id.slice(0, 8)} · ${formatMoney(purchase.total)}`)
      setSuccess(result === 'downloaded' ? 'تم تنزيل فاتورة الشراء PDF؛ يمكنك فتحها أو مشاركتها من ملفات الجهاز.' : 'تم فتح قائمة مشاركة فاتورة الشراء.')
      setError('')
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError(caught instanceof Error ? caught.message : 'تعذرت مشاركة فاتورة الشراء PDF')
    }
  }

  function updateLine(index: number, patch: Partial<DraftLine>) {
    if(actionLock.current||importReference)return
    setDraftLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line))
  }

  return (
    <main dir="rtl" className="page-purchases premium-finance-page mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      {!recoveryReady && <button type="button" disabled={saving} onClick={() => setRecoveryRevision(value => value + 1)} className="ui-button ui-button-secondary">إعادة التحقق من المسودات</button>}
      <div className="premium-page-header flex flex-wrap items-center justify-between gap-3">
        <FeatureTitle icon={Truck} kind="purchase" eyebrow="التوريد وإدارة تكلفة البضاعة" title="المشتريات والموردون">
          أنشئ فاتورة واضحة، راجع تكاليف الأصناف، ثم طابق المدفوع والمتبقي للمورد.
        </FeatureTitle>
        <div className="purchase-amount" aria-live="polite">
          <p className="text-xs font-semibold text-[var(--ds-muted)]">إجمالي الفاتورة الحالية</p>
          <p className="mt-1 break-words text-xl font-black tabular-nums text-[var(--ds-ink)]">{draftTotalLabel}</p>
        </div>
      </div>

      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status" aria-live="polite">جارٍ تحميل المنتجات والموردين وفواتير الشراء...</p>}
      {loadError && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200" role="alert"><span>تعذر تحديث بيانات المشتريات. لم يؤكد هذا الخطأ فشل عملية حفظ سابقة.</span><button type="button" className="ui-button ui-button-secondary" onClick={() => void reload()}>إعادة تحميل البيانات</button></div>}
      {products.length === 0 && !loading && !loadError && (
        <div className="mt-5 rounded-2xl border border-notice-200 bg-notice-50 p-4">
          <p className="font-bold text-notice-950">لا توجد أصناف لإضافتها إلى فاتورة الشراء</p>
          <p className="mt-1 text-sm leading-6 text-notice-900">أنشئ الصنف أولاً من قسم المنتجات، ثم ارجع لتسجيل الكمية وتكلفة الشراء.</p>
          <NavLink to="/products?create=1" className="mt-3 inline-flex min-h-10 items-center rounded-xl bg-notice-900 px-4 text-sm font-bold text-white">إضافة المنتجات</NavLink>
        </div>
      )}
      {store.activity !== 'restaurant' && (
        <nav aria-label="خطوات فاتورة الشراء" className="purchase-steps mt-5 grid grid-cols-3 gap-2 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-ds-surface-soft">
          <button type="button" onClick={() => { const target = document.getElementById('purchase-items'); target?.scrollIntoView({ block: 'start' }); target?.focus({ preventScroll: true }) }} className="ui-button min-w-0 flex-col gap-1 rounded-xl bg-[var(--control-soft)] p-3 text-xs text-[var(--ds-ink)]"><Package size={22} aria-hidden="true" /><span className="block text-lg tabular-nums">{draftLines.length}</span>١. الأصناف</button>
          <button type="button" onClick={() => { const target = document.getElementById('purchase-supplier'); target?.scrollIntoView({ block: 'start' }); target?.focus({ preventScroll: true }) }} className="ui-button ui-button-secondary min-w-0 flex-col gap-1 p-3 text-xs"><Truck size={22} aria-hidden="true" /><span className="block break-words text-sm">{supplierId ? 'محدد' : preview.requiresSupplier ? 'مطلوب' : 'اختياري'}</span>٢. المورد</button>
          <button type="button" onClick={() => { const target = document.getElementById('purchase-payment'); target?.scrollIntoView({ block: 'start' }); target?.focus({ preventScroll: true }) }} className="ui-button ui-button-secondary min-w-0 flex-col gap-1 p-3 text-xs"><Wallet size={22} aria-hidden="true" /><span className="block break-words text-sm tabular-nums">{draftTotalLabel}</span>٣. التسوية</button>
        </nav>
      )}
      <section id="purchase-items" tabIndex={-1} style={{ scrollMarginTop: 'calc(var(--workspace-header-height, 68px) + 16px)' }} className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-ds-surface-soft">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-xs font-bold text-ds-action">بنود الفاتورة</p><h2 className="mt-1 font-bold text-ds-ink dark:text-slate-100">إضافة أصناف للفاتورة</h2></div>
          <span className="text-xs text-slate-500">يمكنك جمع أكثر من صنف في فاتورة واحدة</span>
        </div>
        {importReference&&<div className="mt-3 rounded-xl border border-[var(--ds-line)] p-3 text-sm"><strong>مرجع فاتورة المورد: <bdi>{importReference}</bdi></strong><button type="button" className="ui-button ui-button-secondary ms-2 text-xs" disabled={purchaseBusy||pendingIntents.some(i=>i.executionState!=='completed')} onClick={()=>{if(actionLock.current)return;setDraftLines([]);setImportReference('');setImportSupplier('');setImportTotal(null);setCashPaid('')}}>إلغاء المسودة المستوردة</button></div>}
        {store.role !== 'cashier' && <InvoiceImport key={store.id} products={products} variants={importVariants} suppliers={suppliers} today={''} disabled={Boolean(importReference) || !importReady || purchaseBusy || loading || Boolean(loadError) || !recoveryReady || draftLines.length > 0 || pendingIntents.some(i=>i.executionState!=='completed')} onApply={applyImportedDraft} renderDefinition={(row,onSaved,onCancel)=><InlinePurchaseProduct store={store} row={row} disabled={purchaseBusy||!recoveryReady} onSaved={p=>{onSaved(p);void reload()}} onCancel={onCancel}/>}/>}
        {!importReference&&<div className="mt-3">
          <BarcodeScanner onResult={handleBarcode} onError={setError} label="مسح باركود الصنف" />
        </div>}
        <div className="purchase-line mt-4">
          <label className="block min-w-0 text-xs font-bold text-slate-600">الصنف
          <select className="ui-field mt-2 text-sm" value={selectedId} onChange={(event) => {
            const product = productById.get(event.target.value)
            setSelectedVariantId('')
            setSelectedVariants([])
            setSelectedId(event.target.value)
            if (product) {
              const nextUnit = defaultPurchaseUnit(product)
              setUnit(nextUnit)
              setUnitCost(String(defaultUnitCost(product, nextUnit)))
            }
          }}>
            <option value="">اختر الصنف</option>
            {productOptions}
          </select>
          </label>
          {selectedProduct?.attributes && Object.keys(selectedProduct.attributes).length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-white/[0.03]">
              <span className="font-bold">خصائص الصنف: </span>
              {Object.entries(selectedProduct.attributes).filter(([, value]) => String(value ?? '').trim()).map(([key, value]) => `${key}: ${value}`).join(' · ')}
            </div>
          )}
          {selectedVariants.length > 0 && (
            <label className="block min-w-0 text-xs font-bold text-slate-600">المقاس / اللون
              <select className="mt-2 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-600 dark:bg-ds-surface-soft dark:text-slate-100" value={selectedVariantId} onChange={(event) => {
                const id = event.target.value
                setSelectedVariantId(id)
                const variant = selectedVariants.find((item) => item.id === id)
                if (variant) setUnitCost(String(variant.unitCost || 0))
              }}>
                <option value="">اختر الخيار</option>
                {selectedVariants.map((variant) => <option key={variant.id} value={variant.id}>{purchaseVariantLabel(variant) || 'خيار المنتج'} · المخزون {variant.quantity}</option>)}
              </select>
            </label>
          )}
          <label className="block text-xs font-bold text-slate-600">الكمية
          <input inputMode="numeric" className="ui-field mt-2 text-sm" aria-label="الكمية" placeholder="أدخل الكمية" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          </label>
          <label className="block min-w-0 text-xs font-bold text-slate-600">وحدة الشراء
          <select className="ui-field mt-2 text-sm" aria-label="وحدة الشراء" value={unit} onChange={(event) => {
            const nextUnit = event.target.value as SaleQuantityUnit
            setUnit(nextUnit)
            if (selectedProduct) setUnitCost(String(defaultUnitCost(selectedProduct, nextUnit)))
          }}>
            {getPurchaseUnits(selectedProduct?.unit ?? 'piece').map((purchaseUnit) => (
              <option key={purchaseUnit} value={purchaseUnit}>{unitLabel(purchaseUnit)}</option>
            ))}
          </select>
          </label>
          <label className="block min-w-0 text-xs font-bold text-slate-600">{unit === 'gram' ? 'تكلفة الكيلو · ر.ي' : 'تكلفة الوحدة · ر.ي'}
          <input inputMode="numeric" className="ui-field mt-2 text-sm" aria-label={unit === 'gram' ? 'تكلفة الكيلو للشراء' : 'تكلفة وحدة الشراء'} placeholder="أدخل التكلفة" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} />
          </label>
          <button type="button" disabled={Boolean(importReference)||purchaseBusy} onClick={addSelectedProduct} className="ui-button ui-button-primary">إضافة الصنف</button>
        </div>
        {draftLines.length > 0 ? (
          <div className="mt-5 space-y-2">
            {draftLines.map((line, index) => {
              const product = productById.get(line.productId)
              const count = tryParseAmount(line.quantity)
              const cost = tryParseAmount(line.unitCost)
              const lineTotal = count !== null && cost !== null && count > 0 && cost >= 0 ? (() => { try { return calculatePurchaseLineTotal(count, cost, line.unit) } catch { return Number.NaN } })() : Number.NaN
              return (
                <article key={`${line.productId}-${line.unit}-${index}`} className="rounded-2xl border border-slate-200 bg-ds-surface-soft p-4 dark:border-slate-700 dark:bg-ds-surface-soft">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words font-bold text-[var(--ds-ink)]">{product?.name ?? 'صنف غير موجود'}</p>
                      {line.variantId && <p className="mt-1 break-words text-xs font-semibold text-[var(--control-focus)]">{line.variantLabel || 'خيار المنتج'}</p>}
                      <p className="mt-1 text-xs text-slate-500">المخزون الحالي: {product?.quantity ?? '—'}</p>
                    </div>
                    <button type="button" disabled={Boolean(importReference)||purchaseBusy} onClick={() => {if(!actionLock.current&&!importReference)setDraftLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}} className="ui-button ui-button-danger text-xs">إزالة</button>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <label className="text-xs text-slate-500">الكمية
                      <input inputMode="numeric" disabled={Boolean(importReference)||purchaseBusy} className="ui-field mt-1 text-sm" value={line.quantity} onChange={(event) => updateLine(index, { quantity: event.target.value })} />
                    </label>
                    <label className="text-xs text-slate-500">الوحدة
                      <select disabled={Boolean(line.variantId)||Boolean(importReference)||purchaseBusy} className="ui-field mt-1 text-sm" value={line.unit} onChange={(event) => {
                        const nextUnit = event.target.value as SaleQuantityUnit
                        updateLine(index, {
                          unit: nextUnit,
                          unitCost: product ? String(defaultUnitCost(product, nextUnit)) : line.unitCost,
                        })
                      }}>
                        {product && getPurchaseUnits(product.unit).map((purchaseUnit) => (
                          <option key={purchaseUnit} value={purchaseUnit}>{unitLabel(purchaseUnit)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs text-slate-500">{line.unit === 'gram' ? 'تكلفة الكيلو' : 'تكلفة الوحدة'}
                      <input inputMode="numeric" disabled={Boolean(importReference)||purchaseBusy} className="ui-field mt-1 text-sm" value={line.unitCost} onChange={(event) => updateLine(index, { unitCost: event.target.value })} />
                    </label>
                    <div className="min-w-0 flex flex-col justify-center rounded-lg bg-[var(--ds-surface)] px-3 py-2">
                      <span className="text-[11px] text-slate-500">إجمالي السطر</span>
                      <strong className="mt-1 break-words text-sm tabular-nums text-[var(--ds-ink)]">{Number.isSafeInteger(lineTotal) ? formatMoney(lineTotal) : '—'}</strong>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="mt-5 rounded-2xl border border-dashed border-slate-300 p-7 text-center">
            <p className="font-bold text-slate-700">فاتورة الشراء فارغة</p>
            <p className="mt-1 text-sm text-slate-500">اختر صنفاً أو امسح باركوده لإضافته هنا</p>
          </div>
        )}
      </section>

      <section className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div id="purchase-supplier" tabIndex={-1} style={{ scrollMarginTop: 'calc(var(--workspace-header-height, 68px) + 16px)' }} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-ds-surface-soft">
          <p className="text-xs font-bold text-ds-action">جهة التوريد</p><h2 className="mt-1 font-bold text-ds-ink dark:text-slate-100">بيانات المورد</h2>
          <select aria-label="المورد" className="ui-field mt-3 text-sm" disabled={purchaseBusy||Boolean(importReference)} value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
            <option value="">مورد غير مسجل / شراء نقدي</option>
            {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name} · رصيده {formatMoney(supplier.balance)}</option>)}
          </select>
          <details className="mt-3 rounded-xl border border-slate-200 p-3">
            <summary className="cursor-pointer text-sm font-bold text-slate-700">إضافة مورد جديد</summary>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <input aria-label="اسم المورد" className="ui-field text-sm" placeholder="اسم المورد" value={supplierName} onChange={(event) => setSupplierName(event.target.value)} />
              <input type="tel" aria-label="رقم هاتف المورد" className="ui-field text-sm" placeholder="رقم الهاتف (اختياري)" value={supplierPhone} onChange={(event) => setSupplierPhone(event.target.value)} />
            </div>
            <button type="button" disabled={savingSupplier || saving || Boolean(importReference)} aria-busy={savingSupplier} className="ui-button ui-button-secondary mt-2 " onClick={() => void addSupplier()}>{savingSupplier && <span className="ui-button-spinner" aria-hidden="true" />}{savingSupplier ? 'جارٍ حفظ المورد...' : 'حفظ المورد'}</button>
          </details>
        </div>

        <div id="purchase-payment" tabIndex={-1} style={{ scrollMarginTop: 'calc(var(--workspace-header-height, 68px) + 16px)' }} className="ui-surface min-w-0 rounded-3xl p-4 sm:p-5">
          <p className="text-xs font-bold text-[var(--control-focus)]">مراجعة المبلغ</p><h2 className="mt-1 font-bold text-ds-ink dark:text-slate-100">تسوية فاتورة الشراء</h2>
          {store.activity !== 'restaurant' && (
            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-600 dark:bg-slate-800">
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">طريقة الدفع</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" disabled={purchaseBusy} aria-pressed={cashPaid.trim() === ''} onClick={() => setCashPaid('')} className="ui-button ui-button-secondary min-h-11">نقداً بالكامل</button>
                <button type="button" disabled={purchaseBusy} aria-pressed={cashPaid.trim() === '0'} onClick={() => setCashPaid('0')} className="ui-button ui-button-secondary min-h-11">آجل بالكامل</button>
              </div>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">للدفع الجزئي، أدخل المبلغ المدفوع أدناه.</p>
            </div>
          )}
          <label className="mt-3 block text-sm text-slate-600">المدفوع نقداً
            <input inputMode="numeric" className="mt-2 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-base transition focus:border-ds-action focus:outline-none focus:ring-2 focus:ring-ds-action/10 dark:border-slate-600 dark:bg-ds-surface-soft dark:text-slate-100" placeholder="اتركه فارغاً إذا دفعت كامل الفاتورة" value={cashPaid} disabled={purchaseBusy} aria-invalid={preview.total !== null && preview.settlement === null} onChange={(event) => setCashPaid(event.target.value)} />
          </label>
          <div className="mt-4 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line)] pb-3">
              <span className="text-sm font-bold text-[var(--ds-muted)]">إجمالي الفاتورة</span>
              <strong className="min-w-0 break-words text-lg tabular-nums text-[var(--ds-ink)]">{draftTotalLabel}</strong>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="min-w-0 rounded-xl bg-[var(--ds-surface)] p-3">
                <p className="text-xs text-[var(--ds-muted)]">نقداً</p>
                <p className="mt-1 break-words font-black tabular-nums text-[var(--ds-ink)]">{preview.settlement ? formatMoney(preview.settlement.cashPaid) : '—'}</p>
              </div>
              <div className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface)] p-3">
                <p className="text-xs text-[var(--ds-muted)]">آجل للمورد</p>
                <p className="mt-1 break-words font-black tabular-nums text-[var(--ds-ink)]">{preview.settlement ? formatMoney(preview.settlement.creditPaid) : '—'}</p>
              </div>
            </div>
            {preview.error && <p className="mt-3 text-sm font-bold leading-6 text-[var(--danger)]" role="status">{preview.error}</p>}
            {!draftLines.length && <p className="mt-3 text-xs text-[var(--ds-muted)]">أضف الأصناف لعرض المبالغ.</p>}
          </div>
          <button type="button" disabled={purchaseBusy || loading || Boolean(loadError) || !recoveryReady || !preview.ready || Boolean(importReference && (supplierId!==importSupplier||preview.total!==importTotal))} onClick={() => void savePurchase()} aria-busy={saving} className="ui-button ui-button-primary w-full mt-4 ">{saving && <span className="ui-button-spinner" aria-hidden="true" />}{saving ? 'جارٍ حفظ الفاتورة...' : 'حفظ فاتورة الشراء وتحديث المخزون'}</button>
        </div>
      </section>

      {error && <p className="mt-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-bold text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200" role="alert">{error}</p>}
      {error.startsWith('الباركود غير مرتبط') && (
        <button type="button" onClick={() => navigate('/products')} className="mt-2 min-h-11 rounded-xl border border-notice-300 bg-white px-4 text-sm font-bold text-notice-900">
          إضافة الصنف والباركود إلى المنتجات
        </button>
      )}
      {success && <p className="mt-4 rounded-xl border border-slate-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800" role="status">{success}</p>}

      <section className="mt-7">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-bold text-ds-ink dark:text-slate-100">سجل فواتير الشراء</h2>
          <div className="flex items-center gap-2"><span className="text-xs text-slate-500">{purchases.length} فاتورة</span><button type="button" onClick={() => void reload()} className="ui-button ui-button-secondary text-xs">تحديث السجل</button></div>
        </div>
        <label className="mb-3 block text-sm text-[var(--ds-muted)]">بحث برقم فاتورة المورد<input type="search" aria-label="بحث برقم فاتورة المورد" className="ui-field mt-1 w-full" placeholder="رقم الفاتورة" value={invoiceSearch} onChange={event=>setInvoiceSearch(event.target.value)} /></label>
        {visiblePurchases.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
            <p className="font-bold text-slate-700">{invoiceQuery?'لا توجد فاتورة مطابقة للرقم':'لم تسجل أي فاتورة شراء بعد'}</p>
            {!invoiceQuery&&<p className="mt-1 text-sm text-slate-500">بعد إضافة الأصناف أعلاه، اجمعها في فاتورة واحدة لتحديث المخزون وحساب المورد والصندوق.</p>}
          </div>
        ) : (
          <div className="space-y-2">
            {visiblePurchases.slice(0, 20).map((purchase) => (
              <article key={purchase.id} className="purchase-record rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-ds-surface-soft">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">{supplierNames.get(purchase.supplierId ?? '') ?? 'مورد غير مسجل'}</p>
                    {purchase.supplierInvoiceReference&&<p className="text-xs">رقم فاتورة المورد: <bdi>{purchase.supplierInvoiceReference}</bdi></p>}
                    <p className="mt-1 text-xs text-slate-500">{purchase.dateKey} · {purchase.lines.length} سطر · {purchase.status === 'confirmed' ? 'مؤكدة' : 'ملغاة'}</p>
                  </div>
                  <strong className="text-lg tabular-nums text-slate-900">{formatMoney(purchase.total)}</strong>
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span>مدفوع: {formatMoney(purchase.cashPaid)}</span>
                  <span>آجل: {formatMoney(purchase.creditPaid)}</span>
                </div>
                <details className="mt-3 rounded-xl bg-slate-50 px-3 py-2">
                  <summary className="cursor-pointer text-xs font-bold text-slate-700">تفاصيل الأصناف</summary>
                  <div className="mt-2 space-y-2">
                    {purchase.lines.map((line, lineIndex) => {
                      const product = productById.get(line.productId)
                      return (
                        <div key={`${line.productId}-${lineIndex}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 text-xs last:border-0">
                          <span className="font-semibold text-slate-700">{product?.name ?? 'صنف غير موجود'}{line.variantLabelSnapshot ? ` · ${line.variantLabelSnapshot}` : ''} · {line.enteredQuantity} {unitLabel(line.enteredUnit)}</span>
                          <span className="tabular-nums text-slate-600">{formatMoney(line.lineTotal)}</span>
                        </div>
                      )
                    })}
                  </div>
                </details>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="ui-button ui-button-secondary" onClick={() => printPurchase(purchase)}>طباعة / حفظ PDF</button>
                  <button type="button" className="ui-button ui-button-secondary" onClick={() => void sharePurchasePdf(purchase)}>مشاركة PDF</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}
