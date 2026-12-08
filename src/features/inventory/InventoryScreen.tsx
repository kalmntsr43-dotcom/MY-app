import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { db } from '../../data/db'
import { recordDamage } from '../../domain/operations'
import { getStockMovements, recordStockCount } from '../../domain/inventory'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Product, StockMovement, Store } from '../../domain/types'

interface Props { store: Store }

function unitLabel(unit: Product['unit']): string {
  return unit === 'gram' ? 'جرام' : 'حبة'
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
  const [productId, setProductId] = useState('')
  const [actualQuantity, setActualQuantity] = useState('0')
  const [damageQuantity, setDamageQuantity] = useState('1')
  const [damageNote, setDamageNote] = useState('')
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingAction, setSavingAction] = useState<'count' | 'damage' | null>(null)

  async function reload() {
    setLoading(true)
    try {
      const items = await db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray()
      const stockMovements = await getStockMovements(store.id, productId || undefined)
      setProducts(items)
      setMovements(stockMovements)
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل بيانات المخزون')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void reload()
  }, [store.id, productId])

  const totalStockValue = products.reduce((sum, product) => sum + product.stockValue, 0)
  const lowStockCount = products.filter((product) => product.quantity <= product.reorderLevel).length

  async function count() {
    setError('')
    setSuccess('')
    if (savingAction) return
    setSavingAction('count')
    try {
      if (!productId) throw new Error('يرجى اختيار الصنف')
      const count = await recordStockCount(store.id, productId, parseIntegerAmount(actualQuantity))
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
      <h1 className="text-2xl font-black tracking-tight text-[#0f2a47] dark:text-slate-100">المخزون والجرد</h1><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">تابع الكميات، راقب النواقص، وسجّل الجرد والتالف بسهولة.</p>

      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status">جارٍ تحميل بيانات المخزون...</p>}
      <section className="mt-5 grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)] dark:border-slate-700 dark:bg-[#0b2035]">
          <p className="text-sm text-slate-500">عدد الأصناف النشطة</p>
          <p className="mt-1 text-2xl font-bold">{products.length.toLocaleString('en-US')}</p>
        </article>
        <article className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 dark:border-amber-900 dark:bg-amber-950">
          <p className="text-sm text-amber-800">أصناف تحتاج إعادة طلب</p>
          <p className="mt-1 text-2xl font-bold text-amber-800">{lowStockCount.toLocaleString('en-US')}</p>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_3px_12px_rgba(15,42,71,0.04)] dark:border-slate-700 dark:bg-[#0b2035]">
          <p className="text-sm text-slate-500">قيمة المخزون بالتكلفة</p>
          <p className="mt-1 text-xl font-bold">{formatMoney(totalStockValue)}</p>
        </article>
      </section>

      {products.length === 0 && !loading && (
        <div className="mt-5 rounded-3xl border border-dashed border-slate-300 bg-white p-7 text-center">
          <p className="font-extrabold text-slate-900">المخزون فارغ حالياً</p>
          <p className="mt-2 text-sm leading-6 text-slate-500">ابدأ بإضافة الأصناف، ثم سجّل فاتورة الشراء لتظهر الكميات وقيمة المخزون هنا.</p>
          <NavLink to="/products" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-[#0f2a47] px-5 font-bold text-white">إضافة صنف</NavLink>
        </div>
      )}
      <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {products.map((product) => (
          <article key={product.id} className={`rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 dark:border-slate-700 dark:bg-white/[0.02] ${product.quantity <= product.reorderLevel ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-[#0b2035]'}`}>
            <h2 className="font-bold">{product.name}</h2>
            <p className="mt-2 text-lg">{product.quantity.toLocaleString('en-US')} {unitLabel(product.unit)}</p>
            {product.quantity <= product.reorderLevel && <p className="mt-1 text-sm font-bold text-amber-700">تنبيه نقص المخزون</p>}
          </article>
        ))}
      </section>

      <section className="mt-6 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_4px_18px_rgba(15,34,56,0.035)] sm:p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">اختيار صنف للجرد أو التلف</h2>
        <select className="mt-3 min-h-12 w-full rounded-xl border px-3" value={productId} onChange={(event) => {
          const value = event.target.value
          setProductId(value)
          const product = products.find((item) => item.id === value)
          if (product) setActualQuantity(String(product.quantity))
        }}>
          <option value="">اختر الصنف</option>
          {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
        </select>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 p-4 shadow-sm dark:border-slate-700">
            <h3 className="font-bold">الجرد</h3>
            <input inputMode="numeric" className="mt-3 min-h-12 w-full rounded-xl border px-3" placeholder="الكمية الفعلية" value={actualQuantity} onChange={(event) => setActualQuantity(event.target.value)} />
            <button type="button" disabled={savingAction !== null || loading} className="mt-3 min-h-11 rounded-xl border border-[#e8590c] px-4 disabled:cursor-not-allowed disabled:opacity-50" onClick={count}>{savingAction === 'count' ? 'جارٍ حفظ الجرد...' : 'حفظ الجرد'}</button>
          </div>
          <div className="rounded-2xl border border-slate-200 p-4 shadow-sm dark:border-slate-700">
            <h3 className="font-bold">تسجيل تالف</h3>
            <input inputMode="numeric" className="mt-3 min-h-12 w-full rounded-xl border px-3" placeholder="الكمية التالفة" value={damageQuantity} onChange={(event) => setDamageQuantity(event.target.value)} />
            <input className="mt-3 min-h-12 w-full rounded-xl border px-3" placeholder="ملاحظة" value={damageNote} onChange={(event) => setDamageNote(event.target.value)} />
            <button type="button" disabled={savingAction !== null || loading} className="mt-3 min-h-11 rounded-xl border border-red-300 px-4 text-red-700 disabled:cursor-not-allowed disabled:opacity-50" onClick={damage}>{savingAction === 'damage' ? 'جارٍ تسجيل التلف...' : 'تسجيل التلف'}</button>
          </div>
        </div>
        {error && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
        {success && <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">{success}</p>}
      </section>

      <section className="mt-6">
        <h2 className="mb-3 font-bold">حركة الصنف</h2>
        {movements.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm leading-6 text-slate-500">ستظهر هنا حركات الشراء والبيع والجرد والتالف بعد تسجيل أول عملية على الصنف.</p>
        ) : movements.map((movement) => (
          <article key={movement.id} className="mb-2 rounded-xl border border-slate-200/80 bg-white p-3 dark:border-slate-700 dark:bg-[#0b2035]">
            <div className="flex justify-between gap-3">
              <span>{movementLabel(movement.type)}</span>
              <span>{movement.quantityChange > 0 ? '+' : ''}{movement.quantityChange.toLocaleString('en-US')} {products.find((product) => product.id === movement.productId) ? unitLabel(products.find((product) => product.id === movement.productId)!.unit) : ''}</span>
            </div>
            {movement.note && <p className="mt-1 text-sm text-slate-500">{movement.note}</p>}
          </article>
        ))}
      </section>
    </main>
  )
}
