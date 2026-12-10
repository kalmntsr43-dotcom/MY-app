import { useEffect, useState } from 'react'
import { OperationsTrail } from '../../components/OperationsTrail'
import { NavLink } from 'react-router-dom'
import { db } from '../../data/db'
import { recordDamage } from '../../domain/operations'
import { getStockMovements, recordStockCount } from '../../domain/inventory'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Product, ProductVariant, StockMovement, Store } from '../../domain/types'

interface Props { store: Store }


function expiryDaysRemaining(value?: string): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const expiry = new Date(`${value}T00:00:00Z`)
  if (!Number.isFinite(expiry.getTime()) || expiry.toISOString().slice(0, 10) !== value) return null
  const today = new Date()
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.ceil((expiry.getTime() - todayUtc) / 86_400_000)
}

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
  'جملة وتوزيع': { icon: '📦', color: 'text-orange-800 dark:text-orange-200', iconBg: 'bg-orange-100 dark:bg-orange-900/50', selected: 'border-orange-500 ring-2 ring-orange-100 dark:ring-orange-900/60' },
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
  const [selectedCategory, setSelectedCategory] = useState('الكل')
  const [productId, setProductId] = useState('')
  const [variants, setVariants] = useState<ProductVariant[]>([])
  const [variantId, setVariantId] = useState('')
  const [actualQuantity, setActualQuantity] = useState('0')
  const [damageQuantity, setDamageQuantity] = useState('1')
  const [damageNote, setDamageNote] = useState('')
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [adjustmentLotLabels, setAdjustmentLotLabels] = useState<Record<string, string[]>>({})
  const [expiryLots, setExpiryLots] = useState<Array<{ key: string; stockKey: string; variantId?: string; product: Product; variantLabel?: string; expiryDate: string; quantity: number; days: number }>>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingAction, setSavingAction] = useState<'count' | 'damage' | null>(null)

  async function reload() {
    setLoading(true)
    try {
      const [items, stockMovements, purchases, sales, saleReturns, purchaseReturns, productVariants, damages, stockCounts] = await Promise.all([
        db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
        getStockMovements(store.id, productId || undefined),
        db.purchases.where('storeId').equals(store.id).toArray(),
        db.sales.where('storeId').equals(store.id).toArray(),
        db.saleReturns.where('storeId').equals(store.id).toArray(),
        db.purchaseReturns.where('storeId').equals(store.id).toArray(),
        db.productVariants.where('storeId').equals(store.id).toArray(),
        db.damages.where('storeId').equals(store.id).toArray(),
        db.stockCounts.where('storeId').equals(store.id).toArray(),
      ])
      const sold = new Map<string, number>()
      const restored = new Map<string, number>()
      const returnedToSupplier = new Map<string, number>()
      const adjustmentUsed = new Map<string, number>()
      for (const sale of sales) {
        if (sale.status !== 'confirmed') continue
        for (const line of sale.lines) for (const allocation of line.lotAllocations ?? []) {
          sold.set(allocation.purchaseLineId, (sold.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
        }
      }
      for (const returned of saleReturns) for (const line of returned.lines) {
        for (const allocation of line.lotAllocations ?? []) {
          restored.set(allocation.purchaseLineId, (restored.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
        }
      }
      for (const returned of purchaseReturns) for (const line of returned.lines) {
        if (line.purchaseLineId) returnedToSupplier.set(line.purchaseLineId, (returnedToSupplier.get(line.purchaseLineId) ?? 0) + line.quantity)
      }
      for (const damage of damages) for (const allocation of damage.lotAllocations ?? []) {
        adjustmentUsed.set(allocation.purchaseLineId, (adjustmentUsed.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
      }
      for (const count of stockCounts) if (count.difference < 0) for (const allocation of count.lotAllocations ?? []) {
        adjustmentUsed.set(allocation.purchaseLineId, (adjustmentUsed.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
      }
      const purchaseLineById = new Map(purchases.flatMap((purchase) =>
        purchase.lines.filter((line) => line.lineId).map((line) => [line.lineId!, { purchase, line }] as const),
      ))
      const nextAdjustmentLotLabels: Record<string, string[]> = {}
      for (const event of [
        ...damages.map((item) => ({ id: item.id, allocations: item.lotAllocations ?? [] })),
        ...stockCounts.filter((item) => item.difference < 0).map((item) => ({ id: item.id, allocations: item.lotAllocations ?? [] })),
      ]) {
        const labels = event.allocations.flatMap((allocation) => {
          const lot = purchaseLineById.get(allocation.purchaseLineId)
          if (!lot) return []
          const source = lot.line.expiryDate
            ? `صلاحية ${lot.line.expiryDate}`
            : `فاتورة شراء ${lot.purchase.dateKey}`
          return [`${source} — كمية ${allocation.quantity.toLocaleString('en-US')}`]
        })
        if (labels.length) nextAdjustmentLotLabels[event.id] = labels
      }
      const productById = new Map(items.map((product) => [product.id, product]))
      const nextExpiryLots = purchases.flatMap((purchase) => purchase.status === 'confirmed'
        ? purchase.lines.flatMap((line) => {
          if (!line.lineId || !line.expiryDate) return []
          const product = productById.get(line.productId)
          if (!product) return []
          const quantity = line.quantity - (sold.get(line.lineId) ?? 0) + (restored.get(line.lineId) ?? 0) - (returnedToSupplier.get(line.lineId) ?? 0) - (adjustmentUsed.get(line.lineId) ?? 0)
          if (!Number.isSafeInteger(quantity) || quantity <= 0) return []
          const days = expiryDaysRemaining(line.expiryDate)
          if (days === null) return []
          return [{ key: line.lineId, stockKey: line.variantId ?? product.id, variantId: line.variantId, product, variantLabel: line.variantLabelSnapshot, expiryDate: line.expiryDate, quantity, days }]
        })
        : [])
        .sort((a, b) => a.days - b.days)
      const trackedProductIds = new Set(purchases.filter((purchase) => purchase.status === 'confirmed').flatMap((purchase) => purchase.lines.filter((line) => line.lineId && line.expiryDate).map((line) => line.productId)))
      for (const product of items) {
        if (trackedProductIds.has(product.id) || product.quantity <= 0) continue
        const legacyDays = expiryDaysRemaining(product.attributes?.expiryDate)
        if (legacyDays !== null) nextExpiryLots.push({
          key: `legacy-${product.id}`, stockKey: product.id, variantId: undefined, product, variantLabel: undefined, expiryDate: product.attributes?.expiryDate ?? '',
          quantity: product.quantity, days: legacyDays,
        })
      }
      nextExpiryLots.sort((a, b) => a.days - b.days)
      const variantById = new Map(productVariants.map((variant) => [variant.id, variant]))
      const stockCaps = new Map<string, number>()
      const cappedExpiryLots = nextExpiryLots.flatMap((lot) => {
        const physicalStock = lot.variantId
          ? variantById.get(lot.variantId)?.quantity ?? 0
          : lot.product.quantity
        const remainingCap = stockCaps.get(lot.stockKey) ?? Math.max(0, physicalStock)
        const visibleQuantity = Math.min(lot.quantity, remainingCap)
        stockCaps.set(lot.stockKey, remainingCap - visibleQuantity)
        return visibleQuantity > 0 ? [{ ...lot, quantity: visibleQuantity }] : []
      })
      nextExpiryLots.splice(0, nextExpiryLots.length, ...cappedExpiryLots)
      setProducts(items)
      setMovements(stockMovements)
      setAdjustmentLotLabels(nextAdjustmentLotLabels)
      setExpiryLots(nextExpiryLots)
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل بيانات المخزون')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    setVariantId('')
    if (!productId) { setVariants([]); return () => { active = false } }
    db.productVariants.where('[storeId+productId]').equals([store.id, productId])
      .toArray()
      .then((items) => { if (active) setVariants(items) })
      .catch(() => { if (active) setVariants([]) })
    return () => { active = false }
  }, [store.id, productId])

  useEffect(() => {
    void reload()
  }, [store.id, productId])

  const categoryNames = Array.from(new Set(products.map((product) => product.category?.trim() || 'غير مصنف')))
  const categories = categoryNames.map((name) => ({ name, count: products.filter((product) => (product.category?.trim() || 'غير مصنف') === name).length }))
  const visibleProducts = selectedCategory === 'الكل' ? products : products.filter((product) => (product.category?.trim() || 'غير مصنف') === selectedCategory)
  const totalStockValue = products.reduce((sum, product) => sum + product.stockValue, 0)
  const lowStockCount = products.filter((product) => product.quantity <= product.reorderLevel).length
  const expiryAlertDays = Math.min(365, Math.max(1, Number.isInteger(store.expiryAlertDays) ? store.expiryAlertDays! : 30))
  const expiryAlerts = expiryLots.filter((lot) => lot.days <= expiryAlertDays)
  const expiredCount = expiryAlerts.filter((item) => item.days < 0).length

  async function count() {
    setError('')
    setSuccess('')
    if (savingAction) return
    setSavingAction('count')
    try {
      if (!productId) throw new Error('يرجى اختيار الصنف')
      const count = await recordStockCount(store.id, productId, parseIntegerAmount(actualQuantity), undefined, undefined, undefined, variantId || undefined)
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
    setSavingAction('damage')
    try {
      if (!productId) throw new Error('يرجى اختيار الصنف')
      await recordDamage({
        storeId: store.id,
        productId,
        variantId: variantId || undefined,
        quantity: parseIntegerAmount(damageQuantity),
        note: damageNote,
        idempotencyKey: crypto.randomUUID(),
      })
      setSuccess('تم تسجيل التلف وتحديث المخزون')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تسجيل التلف')
    } finally {
      setSavingAction(null)
    }
  }

  return (
    <main className="page-inventory mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <header><p className="text-xs font-bold text-[#0B6B65]">متابعة الأصناف والكميات</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-[#16324F] dark:text-slate-100">المخزون والجرد</h1><p className="mt-2 max-w-xl text-sm leading-7 text-slate-500 dark:text-slate-400">صورة واضحة لما تملكه في المحل، وما يحتاج إلى إعادة طلب أو مراجعة.</p></header>
      <OperationsTrail area="inventory" />

      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status">جارٍ تحميل بيانات المخزون...</p>}
      <section className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
          <p className="text-sm text-slate-500">عدد الأصناف النشطة</p>
          <p className="mt-1 text-2xl font-bold">{products.length.toLocaleString('en-US')}</p>
        </article>
        <article className="rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/30">
          <p className="text-sm text-amber-800">أصناف تحتاج إعادة طلب</p>
          <p className="mt-1 text-2xl font-bold text-amber-800">{lowStockCount.toLocaleString('en-US')}</p>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
          <p className="text-sm text-slate-500">قيمة المخزون بالتكلفة</p>
          <p className="mt-1 text-xl font-bold">{formatMoney(totalStockValue)}</p>
        </article>
        <article className={`rounded-2xl border p-5 shadow-sm ${expiredCount > 0 ? 'border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/30' : 'border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30'}`}>
          <p className="text-sm text-slate-600 dark:text-slate-300">تنبيهات الصلاحية</p>
          <p className="mt-1 text-2xl font-bold">{expiryAlerts.length.toLocaleString('en-US')}</p>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">منتهية: {expiredCount} · المهلة: {expiryAlertDays} يوم</p>
        </article>
      </section>

      {expiryAlerts.length > 0 && (
        <section className="mt-5 rounded-2xl border border-amber-200 bg-white p-4 shadow-sm dark:border-amber-900 dark:bg-[#10243A]" aria-label="تنبيهات انتهاء الصلاحية">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-extrabold text-[#16324F] dark:text-slate-100">أصناف قريبة من انتهاء الصلاحية</h2>
              <p className="mt-1 text-xs text-slate-500">تظهر وفق المهلة التي حددتها في الإعدادات: {expiryAlertDays} يوماً.</p>
            </div>
            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">{expiryAlerts.length} تنبيه</span>
          </div>
          <div className="mt-3 space-y-2">
            {expiryAlerts.slice(0, 12).map(({ key, product, variantLabel, expiryDate, quantity, days }) => (
              <div key={key} className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-3 ${days < 0 ? 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30' : days <= 7 ? 'border-orange-200 bg-orange-50 dark:border-orange-900 dark:bg-orange-950/30' : 'border-amber-100 bg-amber-50/60 dark:border-amber-900/60 dark:bg-amber-950/20'}`}>
                <div className="min-w-0">
                  <p className="font-bold text-slate-800 dark:text-slate-100">{product.name}{variantLabel ? ` · ${variantLabel}` : ''}</p>
                  <p className="mt-1 text-xs text-slate-500">الكمية المتبقية: {quantity} · تاريخ الانتهاء: {new Date(`${expiryDate}T00:00:00`).toLocaleDateString('ar-YE')}</p>
                </div>
                <span className={`text-sm font-extrabold ${days < 0 ? 'text-red-700 dark:text-red-300' : days <= 7 ? 'text-orange-700 dark:text-orange-300' : 'text-amber-700 dark:text-amber-300'}`}>
                  {days < 0 ? `منتهي منذ ${Math.abs(days)} يوم` : days === 0 ? 'ينتهي اليوم' : `متبقي ${days} يوم`}
                </span>
              </div>
            ))}
            {expiryAlerts.length > 12 && <p className="text-xs text-slate-500">ويظهر {expiryAlerts.length - 12} تنبيهاً إضافياً ضمن القائمة.</p>}
          </div>
        </section>
      )}

      {products.length === 0 && !loading && (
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
            <button type="button" onClick={() => { setSelectedCategory('الكل'); setProductId('') }} aria-pressed={selectedCategory === 'الكل'} className={`flex min-h-28 items-center gap-3 rounded-2xl border bg-white p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:bg-[#10243A] ${selectedCategory === 'الكل' ? 'border-[#0B6B65] ring-2 ring-[#0B6B65]/15' : 'border-slate-200 dark:border-slate-700'}`}>
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-2xl dark:bg-slate-800">▦</span>
              <span className="min-w-0"><span className="block font-extrabold text-slate-900 dark:text-slate-100">كل المخزون</span><span className="mt-1 block text-sm text-slate-500">{products.length} صنف</span></span>
            </button>
            {categories.map((category) => {
              const visual = CATEGORY_VISUALS[category.name] ?? { icon: '🗂️', color: 'text-slate-700 dark:text-slate-200', iconBg: 'bg-slate-100 dark:bg-slate-800', selected: 'border-[#0B6B65] ring-2 ring-[#0B6B65]/15' }
              return (
                <button key={category.name} type="button" onClick={() => { setSelectedCategory(category.name); setProductId('') }} aria-pressed={selectedCategory === category.name} className={`flex min-h-28 items-center gap-3 rounded-2xl border bg-white p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:bg-[#10243A] ${selectedCategory === category.name ? visual.selected : 'border-slate-200 dark:border-slate-700'}`}>
                  <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-3xl ${visual.iconBg}`}>{visual.icon}</span>
                  <span className="min-w-0"><span className={`block font-extrabold ${visual.color}`}>{category.name}</span><span className="mt-1 block text-sm text-slate-500">{category.count} صنف</span></span>
                </button>
              )
            })}
          </div>
          <div className="mb-3 mt-6 flex items-center justify-between gap-3">
            <h2 className="font-bold text-[#16324F] dark:text-slate-100">{selectedCategory === 'الكل' ? 'جميع الأصناف' : `مخزون ${selectedCategory}`}</h2>
            <span className="text-xs text-slate-500">{visibleProducts.length} صنف</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleProducts.map((product) => (
              <article key={product.id} className={`rounded-2xl border bg-white p-5 shadow-sm transition duration-150 hover:-translate-y-0.5 hover:shadow-md dark:bg-[#10243A] ${product.quantity <= product.reorderLevel ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/20' : 'border-slate-200 dark:border-slate-700'}`}>
                <h3 className="font-bold">{product.name}</h3>
                <p className="mt-2 text-lg">{product.quantity.toLocaleString('en-US')} {unitLabel(product.unit)}</p>
                {product.quantity <= product.reorderLevel && <p className="mt-1 text-sm font-bold text-amber-700">تنبيه نقص المخزون</p>}
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-[#10243A]">
        <p className="text-xs font-bold text-[#0B6B65]">تحديث الكميات</p><h2 className="mt-1 font-bold text-[#16324F] dark:text-slate-100">اختيار صنف للجرد أو التلف</h2>
        <select className="mt-3 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" value={productId} onChange={(event) => {
          const value = event.target.value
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
            <input inputMode="numeric" className="mt-3 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="الكمية الفعلية" value={actualQuantity} onChange={(event) => setActualQuantity(event.target.value)} />
            <button type="button" disabled={savingAction !== null || loading} className="mt-3 min-h-11 rounded-xl bg-[#0B6B65] px-4 font-bold text-white shadow-sm transition hover:bg-[#075B56] disabled:cursor-not-allowed disabled:opacity-50" onClick={count}>{savingAction === 'count' ? 'جارٍ حفظ الجرد...' : 'حفظ الجرد'}</button>
          </div>
          <div className="rounded-2xl border border-slate-200 p-4 shadow-sm dark:border-slate-700">
            <h3 className="font-bold">تسجيل تالف</h3>
            <input inputMode="numeric" className="mt-3 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="الكمية التالفة" value={damageQuantity} onChange={(event) => setDamageQuantity(event.target.value)} />
            <input className="mt-3 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus:border-[#0B6B65] focus:outline-none focus:ring-2 focus:ring-[#0B6B65]/10 dark:border-slate-600 dark:bg-[#0B1D30] dark:text-slate-100" placeholder="ملاحظة" value={damageNote} onChange={(event) => setDamageNote(event.target.value)} />
            <button type="button" disabled={savingAction !== null || loading} className="mt-3 min-h-11 rounded-xl border border-red-300 px-4 text-red-700 disabled:cursor-not-allowed disabled:opacity-50" onClick={damage}>{savingAction === 'damage' ? 'جارٍ تسجيل التلف...' : 'تسجيل التلف'}</button>
          </div>
        </div>
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">{success}</p>}
      </section>

      <section className="mt-6">
        <p className="text-xs font-bold text-[#0B6B65]">سجل التغييرات</p><h2 className="mb-3 mt-1 font-bold text-[#16324F] dark:text-slate-100">حركة الصنف</h2>
        {movements.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm leading-6 text-slate-500">ستظهر هنا حركات الشراء والبيع والجرد والتالف بعد تسجيل أول عملية على الصنف.</p>
        ) : movements.map((movement) => (
          <article key={movement.id} className="mb-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-[#10243A]">
            <div className="flex justify-between gap-3">
              <span>{movementLabel(movement.type)}{movement.variantId && variants.find((variant) => variant.id === movement.variantId) ? <small className="mr-2 font-semibold text-teal-700">· {[variants.find((variant) => variant.id === movement.variantId)?.size, variants.find((variant) => variant.id === movement.variantId)?.color, variants.find((variant) => variant.id === movement.variantId)?.model].filter(Boolean).join(' / ')}</small> : null}</span>
              <span>{movement.quantityChange > 0 ? '+' : ''}{movement.quantityChange.toLocaleString('en-US')} {products.find((product) => product.id === movement.productId) ? unitLabel(products.find((product) => product.id === movement.productId)!.unit) : ''}</span>
            </div>
            {movement.note && <p className="mt-1 text-sm text-slate-500">{movement.note}</p>}
            {adjustmentLotLabels[movement.referenceId]?.length ? (
              <p className="mt-2 text-xs font-medium text-teal-700 dark:text-teal-300">
                الدفعات المستهلكة: {adjustmentLotLabels[movement.referenceId].join(' · ')}
              </p>
            ) : null}
          </article>
        ))}
      </section>
    </main>
  )
}
