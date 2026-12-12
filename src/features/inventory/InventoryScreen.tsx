import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { db } from '../../data/db'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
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

const CATEGORY_VISUALS: Record<string, { icon: string; color: string; iconBg: string; selected: string }> = {
  'مواد غذائية وبقالة': { icon: '🛒', color: 'text-emerald-800 dark:text-emerald-200', iconBg: 'bg-emerald-100 dark:bg-emerald-900/50', selected: 'border-emerald-500 ring-2 ring-emerald-100 dark:ring-emerald-900/60' },
  'ملابس': { icon: '👕', color: 'text-blue-800 dark:text-blue-200', iconBg: 'bg-blue-100 dark:bg-blue-900/50', selected: 'border-blue-500 ring-2 ring-blue-100 dark:ring-blue-900/60' },
  'ملابس وأحذية': { icon: '👕', color: 'text-blue-800 dark:text-blue-200', iconBg: 'bg-blue-100 dark:bg-blue-900/50', selected: 'border-blue-500 ring-2 ring-blue-100 dark:ring-blue-900/60' },
  'أحذية': { icon: '👟', color: 'text-violet-800 dark:text-violet-200', iconBg: 'bg-violet-100 dark:bg-violet-900/50', selected: 'border-violet-500 ring-2 ring-violet-100 dark:ring-violet-900/60' },
  'عطور وتجميل': { icon: '🧴', color: 'text-pink-800 dark:text-pink-200', iconBg: 'bg-pink-100 dark:bg-pink-900/50', selected: 'border-pink-500 ring-2 ring-pink-100 dark:ring-pink-900/60' },
  'جوالات وإلكترونيات': { icon: '📱', color: 'text-cyan-800 dark:text-cyan-200', iconBg: 'bg-cyan-100 dark:bg-cyan-900/50', selected: 'border-cyan-500 ring-2 ring-cyan-100 dark:ring-cyan-900/60' },
  'أدوات منزلية': { icon: '🏠', color: 'text-amber-800 dark:text-amber-200', iconBg: 'bg-amber-100 dark:bg-amber-900/50', selected: 'border-amber-500 ring-2 ring-amber-100 dark:ring-amber-900/60' },
  'إكسسوارات': { icon: '💍', color: 'text-violet-800 dark:text-violet-200', iconBg: 'bg-violet-100 dark:bg-violet-900/50', selected: 'border-violet-500 ring-2 ring-violet-100 dark:ring-violet-900/60' },
  'جملة وتوزيع': { icon: '📦', color: 'text-teal-800 dark:text-teal-200', iconBg: 'bg-teal-100 dark:bg-teal-900/50', selected: 'border-teal-500 ring-2 ring-teal-100 dark:ring-teal-900/60' },
  'غير مصنف': { icon: '🗂️', color: 'text-slate-700 dark:text-slate-200', iconBg: 'bg-slate-100 dark:bg-slate-800', selected: 'border-slate-500 ring-2 ring-slate-200 dark:ring-slate-700' },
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
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'empty'>('all')
  const [stockQuery, setStockQuery] = useState('')
  const [productId, setProductId] = useState('')
  const [variants, setVariants] = useState<ProductVariant[]>([])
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

  async function reload() {
    setLoading(true)
    setLoadError('')
    try {
      const [items, storeVariants, stockMovements] = await Promise.all([
        db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
        db.productVariants.where('storeId').equals(store.id).toArray(),
        getStockMovements(store.id, productId || undefined),
      ])
      setProducts(items)
      setAllVariants(storeVariants)
      setMovements(stockMovements)
      setError('')
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل بيانات المخزون')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    if (!productId) { setVariants([]); return () => { active = false } }
    db.productVariants.where('[storeId+productId]').equals([store.id, productId])
      .filter((variant) => !variant.archived)
      .toArray()
      .then((items) => { if (active) setVariants(items) })
      .catch(() => { if (active) setVariants([]) })
    return () => { active = false }
  }, [store.id, productId])

  useEffect(() => {
    void reload()
  }, [store.id, productId])

  useEffect(() => {
    let active = true
    async function restorePendingInventory() {
      const pending = (await listPendingOperationIntents(store.id)).filter((intent) => intent.operationType === 'stock-count' || intent.operationType === 'inventory-damage')
      if (!active) return
      setPendingIntents(pending)
      const latest = pending.filter((intent) => intent.executionState !== 'completed').slice(-1)[0]
      if (!latest) return
      const command = latest.payload as { productId: string; variantId?: string; actualQuantity?: number; quantity?: number; note?: string }
      const product = await db.products.get(command.productId)
      const variant = command.variantId ? await db.productVariants.get(command.variantId) : undefined
      const activeVariants = product ? await db.productVariants.where('productId').equals(product.id).filter((item) => !item.archived).toArray() : []
      if (!product || product.storeId !== store.id || product.archived ||
          (command.variantId && (!variant || variant.storeId !== store.id || variant.productId !== product.id || variant.archived)) ||
          (!command.variantId && activeVariants.length > 0)) {
        setError('تعذر التحقق من الصنف في مسودة المخزون. لا تنفذها قبل مراجعة الصنف أو حذف المسودة المحلية بعد التأكد من نتيجة المحاولة السابقة.')
        return
      }
      setPendingInventoryAction(latest.operationType === 'stock-count' ? 'count' : 'damage')
      setProductId(command.productId)
      setVariantId(command.variantId ?? '')
      if (latest.operationType === 'stock-count') setActualQuantity(String(command.actualQuantity ?? 0))
      else {
        setDamageQuantity(String(command.quantity ?? 1))
        setDamageNote(command.note ?? '')
      }
      setError('تمت استعادة مسودة مخزون غير مكتملة. راجعها ثم أعد المحاولة أو تجاهلها.')
    }
    void restorePendingInventory().catch((caught) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة المخزون')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision])

  async function acknowledgeCompleted(intent: OperationIntentRecord) {
    await acknowledgeCompletedOperationIntent(intent.id)
    const remaining = (await listPendingOperationIntents(store.id)).filter((item) => item.operationType === 'stock-count' || item.operationType === 'inventory-damage')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
  }

  async function discardPending(intent: OperationIntentRecord) {
    await discardPendingOperationIntent(intent.id)
    const remaining = (await listPendingOperationIntents(store.id)).filter((item) => item.operationType === 'stock-count' || item.operationType === 'inventory-damage')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
    else {
      setPendingInventoryAction(null)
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
  const countDifference = currentCountQuantity !== undefined && /^\d+$/.test(actualQuantity.trim()) && Number.isSafeInteger(Number(actualQuantity)) ? Number(actualQuantity) - currentCountQuantity : undefined
  const emptyStockCount = products.filter((product) => (inventorySummary.byProductId.get(product.id)?.quantity ?? product.quantity) <= 0).length
  const displayedProducts = store.activity === 'restaurant' ? visibleProducts : visibleProducts.filter((product) => {
    const stock = inventorySummary.byProductId.get(product.id)
    const quantity = stock?.quantity ?? product.quantity
    return product.name.toLocaleLowerCase().includes(stockQuery.trim().toLocaleLowerCase())
      && (stockFilter === 'all' || (stockFilter === 'low' && Boolean(stock?.isLowStock)) || (stockFilter === 'empty' && quantity <= 0))
  })

  async function count() {
    setError('')
    setSuccess('')
    if (savingAction) return
    if (pendingInventoryAction && pendingInventoryAction !== 'count') { setError('أكمل مسودة التلف المحفوظة أو تجاهلها أولاً'); return }
    setSavingAction('count')
    try {
      if (!productId) throw new Error('يرجى اختيار الصنف')
      const command = { productId, variantId: variantId || undefined, actualQuantity: parseIntegerAmount(actualQuantity) }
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
    } finally {
      setSavingAction(null)
    }
  }

  async function damage() {
    setError('')
    setSuccess('')
    if (savingAction) return
    if (pendingInventoryAction && pendingInventoryAction !== 'damage') { setError('أكمل مسودة الجرد المحفوظة أو تجاهلها أولاً'); return }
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
    } finally {
      setSavingAction(null)
    }
  }

  return (
    <main className={`page-inventory premium-inventory-page mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8 ${store.activity !== 'restaurant' ? 'retail-layout-refined' : ''}`}>
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      <header className="premium-page-header"><p className="text-xs font-bold text-[#0B6B65]">متابعة الأصناف والكميات</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-[#16324F] dark:text-slate-100">المخزون والجرد</h1><p className="mt-2 max-w-xl text-sm leading-7 text-slate-500 dark:text-slate-400">صورة واضحة لما تملكه في المحل، وما يحتاج إلى إعادة طلب أو مراجعة.</p></header>

      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status" aria-live="polite">جارٍ تحميل بيانات المخزون...</p>}
      {!loading && loadError && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200" role="alert"><span>تعذر تحميل بيانات المخزون: {loadError}. أعد المحاولة لتحديث الكميات والحركات.</span><button type="button" className="ui-button ui-button-secondary" onClick={() => void reload()}>إعادة تحميل المخزون</button></div>}
      <section className="inventory-overview-grid mt-5 grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
          <p className="text-sm text-slate-500">عدد الأصناف النشطة</p>
          <p className="mt-1 text-2xl font-bold">{products.length.toLocaleString('en-US')}</p>
        </article>
        <article className="inventory-overview-card inventory-overview-card--attention rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/30">
          <p className="text-sm text-amber-800">أصناف تحتاج إعادة طلب</p>
          <p className="mt-1 text-2xl font-bold text-amber-800">{lowStockCount.toLocaleString('en-US')}</p>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
          <p className="text-sm text-slate-500">قيمة المخزون بالتكلفة</p>
          <p className="mt-1 text-xl font-bold">{formatMoney(totalStockValue)}</p>
        </article>
      </section>

      {products.length === 0 && !loading && (store.activity === 'restaurant' || !loadError) && (
        <div className="mt-5 rounded-3xl border border-dashed border-slate-300 bg-white p-7 text-center">
          <p className="font-extrabold text-slate-900">المخزون فارغ حالياً</p>
          <p className="mt-2 text-sm leading-6 text-slate-500">ابدأ بإضافة الأصناف، ثم سجّل فاتورة الشراء لتظهر الكميات وقيمة المخزون هنا.</p>
          <NavLink to="/products" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-[#0B6B65] px-5 font-bold text-white shadow-sm transition hover:bg-[#075B56]">إضافة صنف</NavLink>
        </div>
      )}
      {products.length > 0 && (
        <section className="mt-5" aria-label="تصنيفات المخزون">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div><p className="text-xs font-bold text-[#0B6B65]">تصفح حسب النوع</p><h2 className="mt-1 text-lg font-extrabold text-[#16324F] dark:text-slate-100">تصنيفات المخزون</h2></div>
            <span className="text-xs text-slate-500">{categories.length} تصنيفات نشطة</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <button type="button" onClick={() => { setSelectedCategory('الكل'); setProductId('') }} aria-pressed={selectedCategory === 'الكل'} className={`inventory-category-card flex min-h-28 items-center gap-3 rounded-2xl border bg-white p-4 text-start shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:bg-[#10243A] ${selectedCategory === 'الكل' ? 'border-[#0B6B65] ring-2 ring-[#0B6B65]/15' : 'border-slate-200 dark:border-slate-700'}`}>
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-2xl dark:bg-slate-800">▦</span>
              <span className="min-w-0"><span className="block font-extrabold text-slate-900 dark:text-slate-100">كل المخزون</span><span className="mt-1 block text-sm text-slate-500">{products.length} صنف</span></span>
            </button>
            {categories.map((category) => {
              const visual = CATEGORY_VISUALS[category.name] ?? { icon: '🗂️', color: 'text-slate-700 dark:text-slate-200', iconBg: 'bg-slate-100 dark:bg-slate-800', selected: 'border-[#0B6B65] ring-2 ring-[#0B6B65]/15' }
              return (
                <button key={category.name} type="button" onClick={() => { setSelectedCategory(category.name); setProductId('') }} aria-pressed={selectedCategory === category.name} className={`inventory-category-card flex min-h-28 items-center gap-3 rounded-2xl border bg-white p-4 text-start shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:bg-[#10243A] ${selectedCategory === category.name ? visual.selected : 'border-slate-200 dark:border-slate-700'}`}>
                  <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-3xl ${visual.iconBg}`}>{visual.icon}</span>
                  <span className="min-w-0"><span className={`block font-extrabold ${visual.color}`}>{category.name}</span><span className="mt-1 block text-sm text-slate-500">{category.count} صنف</span></span>
                </button>
              )
            })}
          </div>
          {store.activity !== 'restaurant' && (
            <div className="mt-5 space-y-3 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-[#10243A]">
              <label className="block text-sm font-bold">البحث في المخزون
                <input type="search" value={stockQuery} onChange={(event) => setStockQuery(event.target.value)} placeholder="اسم الصنف" className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-transparent px-3 dark:border-slate-600" />
              </label>
              <div className="flex flex-wrap gap-2" aria-label="حالة المخزون">
                {([{ id: 'all', label: 'الكل' }, { id: 'low', label: 'تحتاج إعادة طلب' }, { id: 'empty', label: 'نفد المخزون' }] as const).map((filter) => (
                  <button key={filter.id} type="button" aria-pressed={stockFilter === filter.id} onClick={() => setStockFilter(filter.id)} className={`min-h-11 rounded-xl border px-3 text-sm font-bold ${stockFilter === filter.id ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-300 dark:border-slate-600'}`}>{filter.label}{filter.id === 'empty' ? ` · ${emptyStockCount}` : ''}</button>
                ))}
              </div>
              <p className="text-xs text-slate-500">يمكن الجمع بين التصنيف والبحث وحالة المخزون.</p>
            </div>
          )}
          <div className="mb-3 mt-6 flex items-center justify-between gap-3">
            <h2 className="font-bold text-[#16324F] dark:text-slate-100">{selectedCategory === 'الكل' ? 'جميع الأصناف' : `مخزون ${selectedCategory}`}</h2>
            <span className="text-xs text-slate-500">{displayedProducts.length} صنف</span>
          </div>
          {store.activity !== 'restaurant' && !loading && !loadError && displayedProducts.length === 0 && <p role="status" className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">لا توجد أصناف مطابقة. غيّر البحث أو حالة المخزون.</p>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {displayedProducts.map((product) => {
              const stock = inventorySummary.byProductId.get(product.id)
              const quantity = stock?.quantity ?? product.quantity
              const hasVariants = (stock?.variantCount ?? 0) > 0
              return (
                <article key={product.id} className={`inventory-product-card rounded-2xl border bg-white p-5 shadow-sm transition duration-150 hover:-translate-y-0.5 hover:shadow-md dark:bg-[#10243A] ${stock?.isLowStock ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/20' : 'border-slate-200 dark:border-slate-700'}`}>
                  <h3 className="font-bold">{product.name}</h3>
                  <p className="mt-2 text-lg">{quantity.toLocaleString('en-US')} {unitLabel(product.unit)}</p>
                  {hasVariants && <p className="mt-1 text-xs text-slate-500">{stock?.variantCount} خيار نشط · قيمة المخزون {formatMoney(stock?.stockValue ?? 0)}</p>}
                  {stock?.isLowStock && <p className="mt-1 text-sm font-bold text-amber-700">تنبيه نقص المخزون{hasVariants ? ` · ${stock.lowStockVariantCount} خيار يحتاج إعادة طلب` : ''}</p>}
                </article>
              )
            })}
          </div>
        </section>
      )}

      <section className="inventory-adjustment-panel mt-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-[#10243A]">
        <p className="text-xs font-bold text-[#0B6B65]">تحديث الكميات</p><h2 className="mt-1 font-bold text-[#16324F] dark:text-slate-100">اختيار صنف للجرد أو التلف</h2>
        <select className="mt-3 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" value={productId} onChange={(event) => {
          const value = event.target.value
          setVariantId('')
          setProductId(value)
          const product = products.find((item) => item.id === value)
          if (product) setActualQuantity(String(product.quantity))
        }}>
          <option value="">اختر الصنف</option>
          {visibleProducts.map((product) => <option key={product.id} value={product.id}>{product.name}{product.quantity > 0 ? ` · ${product.quantity}` : ''}</option>)}
        </select>
        {variants.some((variant) => !variant.archived) && (
          <label className="mt-3 block text-sm font-bold text-slate-700 dark:text-slate-200">المقاس / اللون / الموديل
            <select className="mt-2 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" value={variantId} onChange={(event) => {
              const id = event.target.value
              setVariantId(id)
              const variant = variants.find((item) => item.id === id)
              if (variant) setActualQuantity(String(variant.quantity))
            }}>
              <option value="">اختر الخيار</option>
              {variants.filter((variant) => !variant.archived).map((variant) => <option key={variant.id} value={variant.id}>{[variant.size, variant.color, variant.model, ...Object.entries(variant.attributes ?? {}).map(([key, value]) => `${key}: ${String(value)}`)].filter(Boolean).join(' / ')} · المتاح {variant.quantity}</option>)}
            </select>
          </label>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-[#F5F7FA] p-4 shadow-sm dark:border-slate-700 dark:bg-[#0B1D30]">
            <h3 className="font-bold">الجرد</h3>
            {store.activity !== 'restaurant' && <p className="mt-2 text-xs leading-6 text-slate-500 dark:text-slate-400">أدخل الكمية الموجودة فعلياً، وليس مقدار الزيادة أو النقص.</p>}
            <input inputMode="numeric" className="mt-3 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="الكمية الفعلية" value={actualQuantity} onChange={(event) => setActualQuantity(event.target.value)} />
            {store.activity !== 'restaurant' && currentCountQuantity !== undefined && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3 text-sm dark:border-slate-600 dark:bg-slate-800" aria-live="polite">
                <p>الرصيد المسجل: <strong>{currentCountQuantity.toLocaleString('en-US')}</strong></p>
                {countDifference !== undefined && <p className="mt-1 font-bold">{countDifference === 0 ? 'لا يوجد فرق' : countDifference > 0 ? 'زيادة: ' + countDifference.toLocaleString('en-US') : 'نقص: ' + Math.abs(countDifference).toLocaleString('en-US')}</p>}
              </div>
            )}
            <button type="button" disabled={savingAction !== null || loading || (store.activity !== 'restaurant' && !!loadError)} aria-busy={savingAction === 'count'} className="ui-button ui-button-primary mt-3 " onClick={count}>{savingAction === 'count' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'count' ? 'جارٍ حفظ الجرد...' : 'حفظ الجرد'}</button>
          </div>
          <div className="rounded-2xl border border-slate-200 p-4 shadow-sm dark:border-slate-700">
            <h3 className="font-bold">تسجيل تالف</h3>
            <input inputMode="numeric" className="mt-3 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="الكمية التالفة" value={damageQuantity} onChange={(event) => setDamageQuantity(event.target.value)} />
            <input className="mt-3 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="ملاحظة" value={damageNote} onChange={(event) => setDamageNote(event.target.value)} />
            <button type="button" disabled={savingAction !== null || loading} aria-busy={savingAction === 'damage'} className="ui-button mt-3 border border-red-300 text-red-700 dark:border-red-800 dark:text-red-300" onClick={damage}>{savingAction === 'damage' && <span className="ui-button-spinner" aria-hidden="true" />}{savingAction === 'damage' ? 'جارٍ تسجيل التلف...' : 'تسجيل التلف'}</button>
          </div>
        </div>
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">{success}</p>}
      </section>

      <section className="mt-6">
        <p className="text-xs font-bold text-[#0B6B65]">سجل التغييرات</p><h2 className="mb-3 mt-1 font-bold text-[#16324F] dark:text-slate-100">حركة الصنف</h2>
        {movements.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm leading-6 text-slate-500">ستظهر هنا حركات الشراء والبيع والجرد والتالف بعد تسجيل أول عملية على الصنف.</p>
        ) : movements.map((movement) => (
          <article key={movement.id} className="inventory-movement-card mb-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="flex justify-between gap-3">
              <span>{movementLabel(movement.type)}{movement.variantId && variants.find((variant) => variant.id === movement.variantId) ? <small className="mr-2 font-semibold text-teal-700">· {[variants.find((variant) => variant.id === movement.variantId)?.size, variants.find((variant) => variant.id === movement.variantId)?.color, variants.find((variant) => variant.id === movement.variantId)?.model].filter(Boolean).join(' / ')}</small> : null}</span>
              <span>{movement.quantityChange > 0 ? '+' : ''}{movement.quantityChange.toLocaleString('en-US')} {products.find((product) => product.id === movement.productId) ? unitLabel(products.find((product) => product.id === movement.productId)!.unit) : ''}</span>
            </div>
            {movement.note && <p className="mt-1 text-sm text-slate-500">{movement.note}</p>}
          </article>
        ))}
      </section>
    </main>
  )
}
