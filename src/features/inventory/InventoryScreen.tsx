import { DepthIcon } from '../../components/ui'
import { Boxes, Package, AlertTriangle, Wallet } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NavLink, useSearchParams } from 'react-router-dom'
import { db } from '../../data/db'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, findPendingOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'
import { recordDamage } from '../../domain/operations'
import { getStockMovements, recordStockCount } from '../../domain/inventory'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Product, ProductVariant, StockMovement, Store } from '../../domain/types'
import { buildInventorySummary } from './inventorySummary'

interface Props { store: Store }

function unitLabel(unit: Product['unit']): string {
  return unit === 'gram' ? 'جرام' : 'حبة'
}

const CATEGORY_VISUALS: Record<string, { icon: string; color: string; iconBg: string }> = {
  'مواد غذائية وبقالة': { icon: '🛒', color: 'text-emerald-800 dark:text-emerald-200', iconBg: 'bg-emerald-100 dark:bg-emerald-900/50' },
  'ملابس': { icon: '👕', color: 'text-blue-800 dark:text-blue-200', iconBg: 'bg-blue-100 dark:bg-blue-900/50' },
  'ملابس وأحذية': { icon: '👕', color: 'text-blue-800 dark:text-blue-200', iconBg: 'bg-blue-100 dark:bg-blue-900/50' },
  'أحذية': { icon: '👟', color: 'text-violet-800 dark:text-violet-200', iconBg: 'bg-violet-100 dark:bg-violet-900/50' },
  'عطور وتجميل': { icon: '🧴', color: 'text-pink-800 dark:text-pink-200', iconBg: 'bg-pink-100 dark:bg-pink-900/50' },
  'جوالات وإلكترونيات': { icon: '📱', color: 'text-cyan-800 dark:text-cyan-200', iconBg: 'bg-cyan-100 dark:bg-cyan-900/50' },
  'أدوات منزلية': { icon: '🏠', color: 'text-amber-800 dark:text-amber-200', iconBg: 'bg-amber-100 dark:bg-amber-900/50' },
  'إكسسوارات': { icon: '💍', color: 'text-violet-800 dark:text-violet-200', iconBg: 'bg-violet-100 dark:bg-violet-900/50' },
  'جملة وتوزيع': { icon: '📦', color: 'text-teal-800 dark:text-teal-200', iconBg: 'bg-teal-100 dark:bg-teal-900/50' },
  'غير مصنف': { icon: '🗂️', color: 'text-slate-700 dark:text-slate-200', iconBg: 'bg-slate-100 dark:bg-slate-800' },
}

function movementLabel(type: StockMovement['type']): string {
  const labels: Record<StockMovement['type'], string> = {
    opening: 'رصيد افتتاحي',
    purchase: 'شراء',
    sale: 'بيع',
    sale_return: 'مرتجع بيع',
    purchase_return: 'مرتجع شراء',
    damage: 'تالف',
    count: 'تسوية جرد',
    sale_cancel: 'إلغاء بيع',
    purchase_cancel: 'إلغاء شراء',
  }
  return labels[type]
}

export function InventoryScreen({ store }: Props) {
  const [products, setProducts] = useState<Product[]>([])
  const [allVariants, setAllVariants] = useState<ProductVariant[]>([])
  const [selectedCategory, setSelectedCategory] = useState('الكل')
  const [stockParams, setStockParams] = useSearchParams()
  const requestedFilter = stockParams.get('stock')
  const stockFilter = requestedFilter === 'low' || requestedFilter === 'empty' ? requestedFilter : 'all'
  function setStockFilter(filter: 'all' | 'low' | 'empty') {
    const next = new URLSearchParams(stockParams)
    if (filter === 'all') next.delete('stock')
    else next.set('stock', filter)
    setStockParams(next, { replace: true })
  }
  const [stockQuery, setStockQuery] = useState('')
  const [productId, setProductId] = useState('')
  const variants = allVariants.filter(variant => variant.productId === productId && !variant.archived)
  const [variantId, setVariantId] = useState('')
  const [actualQuantity, setActualQuantity] = useState('0')
  const [damageQuantity, setDamageQuantity] = useState('1')
  const [damageNote, setDamageNote] = useState('')
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingAction, setSavingAction] = useState<'count' | 'damage' | null>(null)
  const [pendingIntents, setPendingIntents] = useState<OperationIntentRecord[]>([])
  const [pendingInventoryAction, setPendingInventoryAction] = useState<'count' | 'damage' | null>(null)
  const [recoveryRevision, setRecoveryRevision] = useState(0)
  const [recoveryReady, setRecoveryReady] = useState(false)
  const [recoveryInvalid, setRecoveryInvalid] = useState(false)
  const actionLock = useRef(false)
  const loadRevision = useRef(0)

  async function reload() {
    const revision = ++loadRevision.current
    setLoading(true)
    setLoadError('')
    try {
      const [items, storeVariants, stockMovements] = await Promise.all([
        db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
        db.productVariants.where('storeId').equals(store.id).toArray(),
        getStockMovements(store.id, productId || undefined),
      ])
      if (revision !== loadRevision.current) return
      setProducts(items)
      setAllVariants(storeVariants)
      setMovements(stockMovements)
    } catch (caught) {
      if (revision === loadRevision.current) setLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل بيانات المخزون')
    } finally {
      if (revision === loadRevision.current) setLoading(false)
    }
  }

  useEffect(() => {
    void reload()
    return () => { loadRevision.current += 1 }
  }, [store.id, productId])

  useEffect(() => {
    let active = true
    setRecoveryReady(false)
    setRecoveryInvalid(false)
    async function restorePendingInventory() {
      const pending = (await listPendingOperationIntents(store.id)).filter((intent) => intent.operationType === 'stock-count' || intent.operationType === 'inventory-damage')
      if (!active) return
      setPendingIntents(pending)
      const latest = pending.filter((intent) => intent.executionState !== 'completed').slice(-1)[0]
      if (!latest) { setPendingInventoryAction(null); return }
      setPendingInventoryAction(latest.operationType === 'stock-count' ? 'count' : 'damage')
      const command = latest.payload as { productId: string; variantId?: string; actualQuantity?: number; quantity?: number; note?: string }
      const product = await db.products.get(command.productId)
      const variant = command.variantId ? await db.productVariants.get(command.variantId) : undefined
      const activeVariants = product ? await db.productVariants.where('productId').equals(product.id).filter((item) => !item.archived).toArray() : []
      if (!active) return
      if (!product || product.storeId !== store.id || product.archived ||
          (command.variantId && (!variant || variant.storeId !== store.id || variant.productId !== product.id || variant.archived)) ||
          (!command.variantId && activeVariants.length > 0)) {
        setRecoveryInvalid(true)
        setError('تعذر التحقق من الصنف في مسودة المخزون. لا تنفذها قبل مراجعة الصنف أو حذف المسودة المحلية بعد التأكد من نتيجة المحاولة السابقة.')
        return
      }
      setProductId(command.productId)
      setVariantId(command.variantId ?? '')
      if (latest.operationType === 'stock-count') setActualQuantity(String(command.actualQuantity ?? 0))
      else {
        setDamageQuantity(String(command.quantity ?? 1))
        setDamageNote(command.note ?? '')
      }
      setError('تمت استعادة مسودة مخزون غير مكتملة. راجعها ثم أعد المحاولة أو تجاهلها.')
    }
    void restorePendingInventory().then(() => { if (active) setRecoveryReady(true) }).catch((caught) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة المخزون')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision])

  async function acknowledgeCompleted(intent: OperationIntentRecord) {
    if (actionLock.current) throw new Error('توجد عملية قيد الحفظ')
    await acknowledgeCompletedOperationIntent(intent.id)
    const remaining = (await listPendingOperationIntents(store.id)).filter((item) => item.operationType === 'stock-count' || item.operationType === 'inventory-damage')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
  }

  async function discardPending(intent: OperationIntentRecord) {
    if (actionLock.current) throw new Error('توجد عملية قيد الحفظ')
    await discardPendingOperationIntent(intent.id)
    const remaining = (await listPendingOperationIntents(store.id)).filter((item) => item.operationType === 'stock-count' || item.operationType === 'inventory-damage')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
    else {
      setPendingInventoryAction(null)
      setRecoveryInvalid(false)
      setRecoveryReady(true)
      setProductId('')
      setVariantId('')
      setActualQuantity('0')
      setDamageQuantity('1')
      setDamageNote('')
    }
  }

  const categoryNames = Array.from(new Set(products.map((product) => product.category?.trim() || 'غير مصنف')))
  const categories = categoryNames.map((name) => ({ name, count: products.filter((product) => (product.category?.trim() || 'غير مصنف') === name).length }))
  const visibleProducts = selectedCategory === 'الكل' ? products : products.filter((product) => (product.category?.trim() || 'غير مصنف') === selectedCategory)
  const inventorySummary = buildInventorySummary(products, allVariants)
  const totalStockValue = inventorySummary.totalStockValue
  const lowStockCount = inventorySummary.lowStockProductCount
  const selectedStockProduct = products.find((product) => product.id === productId)
  const selectedStockVariant = allVariants.find((variant) => variant.id === variantId && variant.productId === productId && !variant.archived)
  const requiresStockVariant = allVariants.some((variant) => variant.productId === productId && !variant.archived)
  const currentCountQuantity = requiresStockVariant ? selectedStockVariant?.quantity : selectedStockProduct?.quantity
  function parseQuantity(value: string): number | null {
    try { return parseIntegerAmount(value) } catch { return null }
  }
  const parsedCount = parseQuantity(actualQuantity)
  const parsedDamage = parseQuantity(damageQuantity)
  const countDifference = currentCountQuantity !== undefined && parsedCount !== null && parsedCount >= 0 ? parsedCount - currentCountQuantity : undefined
  const busy = savingAction !== null
  const dataReady = !loading && !loadError
  const draftLocked = busy || !dataReady || !recoveryReady || Boolean(pendingInventoryAction)
  const selectedReady = Boolean(selectedStockProduct && (!requiresStockVariant || selectedStockVariant))
  const canCount = dataReady && recoveryReady && !recoveryInvalid && !busy && selectedReady && parsedCount !== null && parsedCount >= 0 && pendingInventoryAction !== 'damage'
  const canDamage = dataReady && recoveryReady && !recoveryInvalid && !busy && selectedReady && parsedDamage !== null && parsedDamage > 0 && (pendingInventoryAction === 'damage' || (currentCountQuantity !== undefined && parsedDamage <= currentCountQuantity)) && pendingInventoryAction !== 'count'

  async function assertOriginalInventoryIntent(operationType: string, payload: unknown) {
    const pending = (await listPendingOperationIntents(store.id)).filter(intent => intent.operationType === 'stock-count' || intent.operationType === 'inventory-damage')
    const latest = pending.filter(intent => intent.executionState !== 'completed').at(-1)
    if (!latest) return
    const original = await findPendingOperationIntent({ storeId: store.id, operationType, payload })
    if (original?.id !== latest.id) throw new Error('تختلف البيانات عن المسودة المحفوظة؛ استعدها قبل المتابعة')
  }

  function refreshRecovery() {
    setRecoveryReady(false)
    setRecoveryRevision(value => value + 1)
  }
  const emptyStockCount = products.filter((product) => (inventorySummary.byProductId.get(product.id)?.quantity ?? product.quantity) <= 0).length
  const displayedProducts = visibleProducts.filter((product) => {
    const stock = inventorySummary.byProductId.get(product.id)
    const quantity = stock?.quantity ?? product.quantity
    return product.name.toLocaleLowerCase().includes(stockQuery.trim().toLocaleLowerCase())
      && (stockFilter === 'all' || (stockFilter === 'low' && Boolean(stock?.isLowStock)) || (stockFilter === 'empty' && quantity <= 0))
  })

  async function count() {
    if (actionLock.current || !canCount) return
    setError('')
    setSuccess('')
    if (pendingInventoryAction && pendingInventoryAction !== 'count') { setError('أكمل مسودة التلف المحفوظة أو تجاهلها أولاً'); return }
    actionLock.current = true
    setSavingAction('count')
    try {
      if (!productId) throw new Error('يرجى اختيار الصنف')
      const command = { productId, variantId: variantId || undefined, actualQuantity: parseIntegerAmount(actualQuantity) }
      await assertOriginalInventoryIntent('stock-count', command)
      const count = await executeWithOperationIntent(
        { storeId: store.id, operationType: 'stock-count', payload: command },
        (idempotencyKey) => recordStockCount(store.id, productId, command.actualQuantity, undefined, idempotencyKey, undefined, variantId || undefined),
      )
      const remainingIntents = (await listPendingOperationIntents(store.id)).filter((intent) => intent.operationType === 'stock-count' || intent.operationType === 'inventory-damage')
      setPendingIntents(remainingIntents)
      if (remainingIntents.length > 0) setRecoveryRevision((value) => value + 1)
      setPendingInventoryAction(null)
      setSuccess(`فرق الجرد: ${count.difference}`)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الجرد')
      refreshRecovery()
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  async function damage() {
    if (actionLock.current || !canDamage) return
    setError('')
    setSuccess('')
    if (pendingInventoryAction && pendingInventoryAction !== 'damage') { setError('أكمل مسودة الجرد المحفوظة أو تجاهلها أولاً'); return }
    actionLock.current = true
    setSavingAction('damage')
    try {
      if (!productId) throw new Error('يرجى اختيار الصنف')
      const command = {
        storeId: store.id,
        productId,
        variantId: variantId || undefined,
        quantity: parseIntegerAmount(damageQuantity),
        note: damageNote,
      }
      await assertOriginalInventoryIntent('inventory-damage', command)
      await executeWithOperationIntent(
        { storeId: store.id, operationType: 'inventory-damage', payload: command },
        (idempotencyKey) => recordDamage({ ...command, idempotencyKey }),
      )
      const remainingIntents = (await listPendingOperationIntents(store.id)).filter((intent) => intent.operationType === 'stock-count' || intent.operationType === 'inventory-damage')
      setPendingIntents(remainingIntents)
      setPendingInventoryAction(null)
      if (remainingIntents.length > 0) setRecoveryRevision((value) => value + 1)
      setSuccess('تم تسجيل التلف وتحديث المخزون')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تسجيل التلف')
      refreshRecovery()
    } finally {
      actionLock.current = false
      setSavingAction(null)
    }
  }

  return (
    <main dir="rtl" className={`page-inventory premium-inventory-page mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 ${store.activity !== 'restaurant' ? 'retail-layout-refined' : ''}`}>
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      <header className="premium-page-header"><div className="flex min-w-0 items-start gap-3"><DepthIcon icon={Boxes} kind="stock" size="feature" /><div className="min-w-0"><p className="text-xs font-bold text-[#0B6B65]">متابعة الأصناف والكميات</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-[#16324F] dark:text-slate-100">المخزون والجرد</h1><p className="mt-2 max-w-xl text-sm leading-7 text-slate-500 dark:text-slate-400">صورة واضحة لما تملكه في المحل، وما يحتاج إلى إعادة طلب أو مراجعة.</p></div></div></header>

      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status" aria-live="polite">جارٍ تحميل بيانات المخزون...</p>}
      {!loading && loadError && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200" role="alert"><span>تعذر تحميل بيانات المخزون: {loadError}. أعد المحاولة لتحديث الكميات والحركات.</span><button type="button" className="ui-button ui-button-secondary" onClick={() => void reload()}>إعادة تحميل المخزون</button></div>}
      <section className="inventory-overview-grid mt-5 grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
          <div className="flex items-center gap-2"><DepthIcon icon={Package} kind="products" size="metric" /><p className="text-sm text-slate-500">عدد الأصناف النشطة</p></div>
          <p className="mt-1 text-2xl font-bold">{loading || loadError ? '—' : products.length.toLocaleString('en-US')}</p>
        </article>
        <article className="inventory-overview-card inventory-overview-card--attention rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/30">
          <div className="flex items-center gap-2"><DepthIcon icon={AlertTriangle} kind="credit" size="metric" /><p className="text-sm text-amber-800 dark:text-amber-200">أصناف تحتاج إعادة طلب</p></div>
          <p className="mt-1 text-2xl font-bold text-amber-800 dark:text-amber-200">{loading || loadError ? '—' : lowStockCount.toLocaleString('en-US')}</p>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
          <div className="flex items-center gap-2"><DepthIcon icon={Wallet} kind="stock" size="metric" /><p className="text-sm text-slate-500">قيمة المخزون بالتكلفة</p></div>
          <p className="mt-1 text-xl font-bold">{loading || loadError ? '—' : formatMoney(totalStockValue)}</p>
        </article>
      </section>

      {products.length === 0 && !loading && !loadError && (
        <div className="mt-5 rounded-3xl border border-dashed border-[var(--ds-line)] bg-[var(--ds-surface)] p-7 text-center">
          <p className="font-extrabold text-[var(--ds-ink)]">المخزون فارغ حالياً</p>
          <p className="mt-2 text-sm leading-6 text-[var(--ds-muted)]">ابدأ بإضافة الأصناف، ثم سجّل فاتورة الشراء لتظهر الكميات وقيمة المخزون هنا.</p>
          <NavLink to="/products" className="ui-button ui-button-primary mt-4">إضافة صنف</NavLink>
        </div>
      )}
      {dataReady && products.length > 0 && (
        <section className="mt-5" aria-label="تصنيفات المخزون">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div><p className="text-xs font-bold text-[#0B6B65]">تصفح حسب النوع</p><h2 className="mt-1 text-lg font-extrabold text-[#16324F] dark:text-slate-100">تصنيفات المخزون</h2></div>
            <span className="text-xs text-slate-500">{categories.length} تصنيفات نشطة</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <button type="button" disabled={draftLocked} onClick={() => { setSelectedCategory('الكل'); setProductId(''); setVariantId(''); setActualQuantity('0'); setDamageQuantity('1'); setDamageNote('') }} aria-pressed={selectedCategory === 'الكل'} className="inventory-category-card flex min-w-0 min-h-28 items-center gap-2 rounded-2xl border p-3 text-start sm:gap-3 sm:p-4">
              <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-2xl sm:size-14 dark:bg-slate-800">▦</span>
              <span className="min-w-0"><span className="block font-extrabold text-slate-900 dark:text-slate-100">كل المخزون</span><span className="mt-1 block text-sm text-slate-500">{products.length} صنف</span></span>
            </button>
            {categories.map((category) => {
              const visual = CATEGORY_VISUALS[category.name] ?? { icon: '🗂️', color: 'text-slate-700 dark:text-slate-200', iconBg: 'bg-slate-100 dark:bg-slate-800' }
              return (
                <button key={category.name} type="button" disabled={draftLocked} onClick={() => { setSelectedCategory(category.name); setProductId(''); setVariantId(''); setActualQuantity('0'); setDamageQuantity('1'); setDamageNote('') }} aria-pressed={selectedCategory === category.name} className="inventory-category-card flex min-w-0 min-h-28 items-center gap-2 rounded-2xl border p-3 text-start sm:gap-3 sm:p-4">
                  <span aria-hidden="true" className={`flex size-10 shrink-0 items-center justify-center rounded-2xl text-2xl sm:size-14 sm:text-3xl ${visual.iconBg}`}>{visual.icon}</span>
                  <span className="min-w-0"><span className={`block break-words font-extrabold ${visual.color}`}>{category.name}</span><span className="mt-1 block text-sm text-slate-500">{category.count} صنف</span></span>
                </button>
              )
            })}
          </div>
          <div className="ui-surface mt-5 space-y-3 rounded-2xl p-3">
              <label className="block text-sm font-bold">البحث في المخزون
                <input type="search" value={stockQuery} onChange={(event) => setStockQuery(event.target.value)} placeholder="اسم الصنف" className="ui-field mt-2" />
              </label>
              <div role="group" className="flex flex-wrap gap-2" aria-label="حالة المخزون">
                {([{ id: 'all', label: 'الكل' }, { id: 'low', label: 'تحتاج إعادة طلب' }, { id: 'empty', label: 'نفد المخزون' }] as const).map((filter) => (
                  <button key={filter.id} type="button" aria-pressed={stockFilter === filter.id} onClick={() => setStockFilter(filter.id)} className={`ui-button text-sm ${stockFilter === filter.id ? 'ui-button-primary' : 'ui-button-secondary'}`}>{filter.label}{filter.id === 'empty' ? ` · ${emptyStockCount}` : ''}</button>
                ))}
              </div>
              <p className="text-xs text-slate-500">يمكن الجمع بين التصنيف والبحث وحالة المخزون.</p>
          </div>
          <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-bold text-[#16324F] dark:text-slate-100">{selectedCategory === 'الكل' ? 'جميع الأصناف' : `مخزون ${selectedCategory}`}</h2>
            <span className="text-xs text-slate-500">{displayedProducts.length} صنف</span>
          </div>
          {!loading && !loadError && displayedProducts.length === 0 && <p role="status" className="rounded-xl border border-dashed border-[var(--ds-line)] p-4 text-sm text-[var(--ds-muted)]">لا توجد أصناف مطابقة. غيّر البحث أو حالة المخزون.</p>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {displayedProducts.map((product) => {
              const stock = inventorySummary.byProductId.get(product.id)
              const quantity = stock?.quantity ?? product.quantity
              const hasVariants = (stock?.variantCount ?? 0) > 0
              return (
                <article key={product.id} data-low-stock={stock?.isLowStock ? "true" : undefined} className="inventory-product-card min-w-0 rounded-2xl border p-5">
                  <h3 className="font-bold">{product.name}</h3>
                  <p className="mt-2 text-lg">{quantity.toLocaleString('en-US')} {unitLabel(product.unit)}</p>
                  {hasVariants && <p className="mt-1 text-xs text-slate-500">{stock?.variantCount} خيار نشط · قيمة المخزون {formatMoney(stock?.stockValue ?? 0)}</p>}
                  {stock?.isLowStock && <p className="mt-1 text-sm font-bold text-[var(--warning)]">تنبيه نقص المخزون{hasVariants ? ` · ${stock.lowStockVariantCount} خيار يحتاج إعادة طلب` : ''}</p>}
                </article>
              )
            })}
          </div>
        </section>
      )}

      {!recoveryReady && <div role="status" className="ui-surface mt-4 flex flex-wrap items-center gap-2 p-3"><span className="text-sm">تحقق من المسودات المحفوظة قبل تسجيل حركة جديدة.</span><button type="button" disabled={busy} className="ui-button ui-button-secondary" onClick={refreshRecovery}>إعادة تحميل المسودات</button></div>}
      <section className="inventory-adjustment-panel mt-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-[#10243A]">
        <p className="text-xs font-bold text-[#0B6B65]">تحديث الكميات</p><h2 className="mt-1 font-bold text-[#16324F] dark:text-slate-100">اختيار صنف للجرد أو التلف</h2>
        <select aria-label="اختيار صنف للجرد أو التلف" className="ui-field mt-3" disabled={draftLocked} value={productId} onChange={(event) => {
          const value = event.target.value
          setVariantId('')
          setActualQuantity('0'); setDamageQuantity('1'); setDamageNote(''); setSuccess(''); setError('')
          setProductId(value)
          const product = products.find((item) => item.id === value)
          if (product) setActualQuantity(String(product.quantity))
        }}>
          <option value="">اختر الصنف</option>
          {products.filter(product => product.id === productId || visibleProducts.includes(product)).map((product) => <option key={product.id} value={product.id}>{product.name}{product.quantity > 0 ? ` · ${product.quantity}` : ''}</option>)}
        </select>
        {variants.some((variant) => !variant.archived) && (
          <label className="mt-3 block text-sm font-bold text-slate-700 dark:text-slate-200">المقاس / اللون / الموديل
            <select className="ui-field mt-2" disabled={draftLocked} value={variantId} onChange={(event) => {
              const id = event.target.value
              setVariantId(id)
              setActualQuantity('0'); setDamageQuantity('1'); setDamageNote(''); setError(''); setSuccess('')
              const variant = variants.find((item) => item.id === id)
              if (variant) setActualQuantity(String(variant.quantity))
            }}>
              <option value="">اختر الخيار</option>
              {variants.filter((variant) => !variant.archived).map((variant) => <option key={variant.id} value={variant.id}>{[variant.size, variant.color, variant.model, ...Object.entries(variant.attributes ?? {}).map(([key, value]) => `${key}: ${String(value)}`)].filter(Boolean).join(' / ')} · المتاح {variant.quantity}</option>)}
            </select>
          </label>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-4">
            <h3 className="font-bold">الجرد</h3>
            {store.activity !== 'restaurant' && <p className="mt-2 text-xs leading-6 text-slate-500 dark:text-slate-400">أدخل الكمية الموجودة فعلياً، وليس مقدار الزيادة أو النقص.</p>}
            <input inputMode="numeric" className="ui-field mt-3" aria-label="الكمية الفعلية للجرد" placeholder="الكمية الفعلية" value={actualQuantity} disabled={draftLocked || !selectedReady} onChange={(event) => setActualQuantity(event.target.value)} />
            {dataReady && selectedReady && currentCountQuantity !== undefined && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3 text-sm dark:border-slate-600 dark:bg-slate-800" aria-live="polite">
                <p>الرصيد المسجل: <strong>{currentCountQuantity.toLocaleString('en-US')}</strong></p>
                {countDifference !== undefined && <p className="mt-1 font-bold">{countDifference === 0 ? 'لا يوجد فرق' : countDifference > 0 ? 'زيادة: ' + countDifference.toLocaleString('en-US') : 'نقص: ' + Math.abs(countDifference).toLocaleString('en-US')}</p>}
              </div>
            )}
            <button type="button" disabled={!canCount} aria-busy={savingAction === 'count'} className="ui-button ui-button-primary mt-3 " onClick={count}>{savingAction === 'count' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'count' ? 'جارٍ حفظ الجرد...' : 'حفظ الجرد'}</button>
          </div>
          <div className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface)] p-4">
            <h3 className="font-bold">تسجيل تالف</h3>
            <input inputMode="numeric" className="ui-field mt-3" aria-label="الكمية التالفة" placeholder="الكمية التالفة" value={damageQuantity} disabled={draftLocked || !selectedReady} onChange={(event) => setDamageQuantity(event.target.value)} />
            <input className="ui-field mt-3" aria-label="ملاحظة التلف" placeholder="ملاحظة" value={damageNote} disabled={draftLocked || !selectedReady} onChange={(event) => setDamageNote(event.target.value)} />
            <button type="button" disabled={!canDamage} aria-busy={savingAction === 'damage'} className="ui-button ui-button-danger mt-3" onClick={damage}>{savingAction === 'damage' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'damage' ? 'جارٍ تسجيل التلف...' : 'تسجيل التلف'}</button>
          </div>
        </div>
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200" role="status">{success}</p>}
      </section>

      <section className="mt-6">
        <p className="text-xs font-bold text-[#0B6B65]">سجل التغييرات</p><h2 className="mb-3 mt-1 font-bold text-[#16324F] dark:text-slate-100">حركة الصنف</h2>
        {!dataReady ? <p role="status" className="ui-surface p-4 text-sm text-[var(--ds-muted)]">سجل الحركات غير متاح حتى يكتمل التحميل.</p> : movements.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm leading-6 text-slate-500">ستظهر هنا حركات الشراء والبيع والجرد والتالف بعد تسجيل أول عملية على الصنف.</p>
        ) : movements.map((movement) => (
          <article key={movement.id} className="inventory-movement-card mb-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="flex flex-wrap justify-between gap-3">
              <span>{movementLabel(movement.type)}{movement.variantId && variants.find((variant) => variant.id === movement.variantId) ? <small className="ms-2 font-semibold text-[var(--control-primary)]">· {[variants.find((variant) => variant.id === movement.variantId)?.size, variants.find((variant) => variant.id === movement.variantId)?.color, variants.find((variant) => variant.id === movement.variantId)?.model].filter(Boolean).join(' / ')}</small> : null}</span>
              <span>{movement.quantityChange > 0 ? '+' : ''}{movement.quantityChange.toLocaleString('en-US')} {products.find((product) => product.id === movement.productId) ? unitLabel(products.find((product) => product.id === movement.productId)!.unit) : ''}</span>
            </div>
            {movement.note && <p className="mt-1 text-sm text-slate-500">{movement.note}</p>}
          </article>
        ))}
      </section>
    </main>
  )
}
