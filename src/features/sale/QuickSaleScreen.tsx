import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../../data/db'
import { createSale } from '../../domain/operations'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Customer, Product, Sale, SaleQuantityUnit, Store, SuspendedCart } from '../../domain/types'
import { cartSubtotal, type CartLine } from './cart'
import { BarcodeScanner } from '../barcode/BarcodeScanner'
import { findProductBarcodeMatch } from './barcodeLookup'

function escapeHtml(value: string): string {
  const replacements: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }
  return value.replace(/[&<>"']/g, (character) => replacements[character] ?? character)
}

interface Props {
  store: Store
}

function saleUnitLabel(unit: SaleQuantityUnit): string {
  switch (unit) {
    case 'carton': return 'كرتون'
    case 'kilogram': return 'كيلو'
    case 'half_kilogram': return 'نصف كيلو'
    case 'quarter_kilogram': return 'ربع كيلو'
    case 'gram': return 'جرام'
    default: return 'حبة'
  }
}

export function QuickSaleScreen({ store }: Props) {
  const navigate = useNavigate()
  const [products, setProducts] = useState<Product[]>([])
  const [productsLoading, setProductsLoading] = useState(true)
  const [productsLoadError, setProductsLoadError] = useState('')
  const [visibleProductCount, setVisibleProductCount] = useState(24)
  const [customers, setCustomers] = useState<Customer[]>([])
  const [carts, setCarts] = useState<SuspendedCart[]>([])
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState<CartLine[]>([])
  const [discount, setDiscount] = useState('0')
  const [customerId, setCustomerId] = useState('')
  const [cashPaid, setCashPaid] = useState('')
  const [creditPaid, setCreditPaid] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState<Sale | null>(null)
  const [suspendedName, setSuspendedName] = useState('')
  const [saving, setSaving] = useState(false)
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(`favorites-${store.id}`) ?? '[]') as string[]
    } catch {
      return []
    }
  })

  useEffect(() => {
    let active = true
    setProductsLoading(true)
    setProductsLoadError('')
    setError('')
    Promise.all([
      db.products.where('storeId').equals(store.id).filter((product) => !product.archived).toArray(),
      db.customers.where('storeId').equals(store.id).toArray(),
      db.suspendedCarts.where('storeId').equals(store.id).reverse().sortBy('suspendedAt'),
    ]).then(([nextProducts, nextCustomers, nextCarts]) => {
      if (!active) return
      setProducts(nextProducts)
      setCustomers(nextCustomers)
      setCarts(nextCarts)
    }).catch((caught: unknown) => {
      if (active) setProductsLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل بيانات البيع')
    }).finally(() => {
      if (active) setProductsLoading(false)
    })
    try {
      setFavorites(JSON.parse(localStorage.getItem(`favorites-${store.id}`) ?? '[]') as string[])
    } catch {
      setFavorites([])
    }
    return () => { active = false }
  }, [store.id])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return products
    return products.filter((product) =>
      [product.name, product.barcode, product.unitBarcode, product.cartonBarcode, product.category]
        .some((value) => value?.toLowerCase().includes(needle)),
    )
  }, [products, search])

  const parsedDiscount = (() => {
    try { return parseIntegerAmount(discount || '0') } catch { return null }
  })()
  const discountValue = parsedDiscount ?? 0
  const total = cartSubtotal(lines, discountValue)

  function toggleFavorite(productId: string) {
    setFavorites((current) => {
      const next = current.includes(productId)
        ? current.filter((id) => id !== productId)
        : [...current, productId]
      localStorage.setItem(`favorites-${store.id}`, JSON.stringify(next))
      return next
    })
  }

  const addProduct = useCallback((product: Product, unit: SaleQuantityUnit = product.unit === 'gram' ? 'kilogram' : 'piece') => {
    const unitPrice = unit === 'carton'
      ? product.retailPrice * product.unitsPerCarton
      : product.retailPrice
    setLines((current) => {
      const existing = current.find((line) => line.product.id === product.id && line.unit === unit)
      if (existing) {
        return current.map((line) =>
          line.product.id === product.id && line.unit === unit
            ? { ...line, quantity: line.quantity + 1 }
            : line,
        )
      }
      return [...current, { product, quantity: 1, unit, unitPrice }]
    })
  }, [])

  function updateLine(index: number, patch: Partial<CartLine>) {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line))
  }

  const handleBarcode = useCallback((value: string) => {
    const match = findProductBarcodeMatch(products, value)
    if (!match) {
      setError(`الباركود غير معروف: ${value}`)
      return
    }
    addProduct(match.product, match.unit)
    setError('')
  }, [products, addProduct])

  async function suspendCart() {
    if (lines.length === 0) return
    const timestamp = new Date().toISOString()
    const cart: SuspendedCart = {
      id: crypto.randomUUID(),
      storeId: store.id,
      createdAt: timestamp,
      updatedAt: timestamp,
      name: suspendedName.trim() || `سلة ${carts.length + 1}`,
      lines: lines.map((line) => ({ productId: line.product.id, quantity: line.quantity, unit: line.unit, unitPrice: line.unitPrice })),
      discount: discountValue,
      customerId: customerId || undefined,
      suspendedAt: timestamp,
    }
    await db.suspendedCarts.put(cart)
    setCarts((current) => [cart, ...current])
    setLines([])
    setDiscount('0')
    setCustomerId('')
    setSuspendedName('')
  }

  async function restoreCart(cart: SuspendedCart) {
    const restored: CartLine[] = []
    for (const line of cart.lines) {
      const product = await db.products.get(line.productId)
      if (product) restored.push({ product, quantity: line.quantity, unit: line.unit, unitPrice: line.unitPrice })
    }
    setLines(restored)
    setDiscount(String(cart.discount))
    setCustomerId(cart.customerId ?? '')
    await db.suspendedCarts.delete(cart.id)
    setCarts((current) => current.filter((item) => item.id !== cart.id))
  }

  async function checkout() {
    setError('')
    setSuccess(null)
    if (lines.length === 0) {
      setError('السلة فارغة')
      return
    }
    try {
      setSaving(true)
      if (parsedDiscount === null) throw new Error('قيمة الخصم يجب أن تكون عدداً صحيحاً')
      const hasExplicitSplit = cashPaid !== '' || creditPaid !== ''
      const cash = hasExplicitSplit
        ? (cashPaid ? parseIntegerAmount(cashPaid) : 0)
        : total
      const credit = hasExplicitSplit
        ? (creditPaid ? parseIntegerAmount(creditPaid) : 0)
        : 0
      if (cash < 0 || credit < 0) throw new Error('قيمة الدفع لا يمكن أن تكون سالبة')

      const sale = await createSale({
        storeId: store.id,
        customerId: customerId || undefined,
        lines: lines.map((line) => ({
          productId: line.product.id,
          quantity: line.quantity,
          unit: line.unit,
          unitPrice: line.unitPrice,
        })),
        discount: discountValue,
        cashPaid: cash,
        creditPaid: credit,
        idempotencyKey: crypto.randomUUID(),
      })
      setSuccess(sale)
      const [updatedProducts, updatedCustomers] = await Promise.all([
        db.products.where('storeId').equals(store.id).filter((product) => !product.archived).toArray(),
        db.customers.where('storeId').equals(store.id).toArray(),
      ])
      setProducts(updatedProducts)
      setCustomers(updatedCustomers)
      setLines([])
      setDiscount('0')
      setCustomerId('')
      setCashPaid('')
      setCreditPaid('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تنفيذ البيع')
    } finally {
      setSaving(false)
    }
  }

  function printReceipt(sale: Sale) {
    const win = window.open('', '_blank', 'width=400,height=600')
    if (!win) {
      setError('المتصفح منع فتح نافذة الطباعة')
      return
    }
    const rows = sale.lines.map((line) => {
      const product = products.find((item) => item.id === line.productId)
      return `<tr><td>${escapeHtml(product?.name ?? line.productId)}</td><td>${line.enteredQuantity} ${saleUnitLabel(line.enteredUnit)}</td><td>${formatMoney(line.lineTotal)}</td></tr>`
    }).join('')
    win.document.write(`<html dir="rtl"><body><h2>${escapeHtml(store.name)}</h2><p>فاتورة بيع</p><table>${rows}</table><h3>الإجمالي: ${formatMoney(sale.total)}</h3><button onclick="print();close()">طباعة</button></body></html>`)
    win.document.close()
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-3 py-5 md:px-8">
      <h1 className="text-2xl font-bold text-[#0f2a47] dark:text-slate-100">البيع السريع</h1>
      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_380px]">
        <section>
          <div className="mb-3">
            <BarcodeScanner onResult={handleBarcode} onError={(message) => setError(message)} />
            {error.startsWith('الباركود غير معروف') && (
              <button type="button" className="mt-2 min-h-11 rounded-xl border border-amber-300 px-3 text-amber-900" onClick={() => navigate('/products')}>
                إضافة هذا الباركود كمنتج
              </button>
            )}
          </div>
          <input className="min-h-12 w-full rounded-2xl border border-slate-300 px-4 dark:border-emerald-700 dark:bg-[#0f2a47]" placeholder="بحث عن منتج أو باركود" aria-label="بحث المنتجات بالاسم أو الباركود" value={search} onChange={(event) => { setSearch(event.target.value); setVisibleProductCount(24) }} />
          <div className="mb-3 flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-slate-700">{search.trim() ? 'نتائج البحث' : 'منتجات المحل'} <span className="font-normal text-slate-500">({filtered.length})</span></p>
          </div>
          {productsLoading ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500" role="status">جارٍ تحميل المنتجات...</div>
          ) : productsLoadError ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800" role="alert">{productsLoadError}</div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="font-bold text-slate-800">{search.trim() ? 'لا توجد منتجات مطابقة' : 'لا توجد منتجات في هذا المحل بعد'}</p>
              <p className="mt-2 text-sm text-slate-500">{search.trim() ? 'جرّب اسماً آخر أو امسح البحث.' : 'أضف منتجاتك أولاً لتظهر هنا وتبدأ البيع.'}</p>
              {!search.trim() && <button type="button" className="mt-3 min-h-11 rounded-xl bg-[#0f2a47] px-4 text-sm font-bold text-white" onClick={() => navigate('/products')}>إضافة منتج</button>}
            </div>
          ) : (
          <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {filtered.slice(0, visibleProductCount).map((product) => (
              <article key={product.id} className="relative rounded-2xl border border-slate-200 bg-white p-3 shadow-sm transition hover:border-[#e8590c]/50 hover:shadow-md dark:border-slate-700 dark:bg-[#0b2035]">
                <button type="button" className="absolute left-2 top-2 text-lg" aria-label="مفضل" onClick={() => toggleFavorite(product.id)}>{favorites.includes(product.id) ? '★' : '☆'}</button>
                <button type="button" aria-label={`إضافة ${product.name} إلى السلة`} className="min-h-20 w-full rounded-xl text-right focus-visible:outline-offset-4" onClick={() => addProduct(product)}>
                  <span className="block font-bold">{product.name}</span>
                  <span className="mt-1 block text-sm text-slate-500">{formatMoney(product.retailPrice)}</span>
                  {product.quantity <= product.reorderLevel && <span className="mt-1 block text-xs text-amber-700">مخزون منخفض</span>}
                </button>
              </article>
            ))}
          </div>
          {filtered.length > visibleProductCount && <button type="button" className="mt-3 min-h-11 w-full rounded-xl border border-slate-300 bg-white text-sm font-bold text-[#0f2a47]" onClick={() => setVisibleProductCount((count) => count + 24)}>عرض المزيد من المنتجات ({filtered.length - visibleProductCount} متبقية)</button>}
          </>
          )}
        </section>

        <aside className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-[#0b2035]">
          <h2 className="font-bold">السلة</h2>
          {lines.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">السلة فارغة</p>
          ) : (
            <div className="mt-3 space-y-3">
              {lines.map((line, index) => (
                <div key={`${line.product.id}:${line.unit}`} className="rounded-2xl border border-slate-200 p-3 dark:border-slate-700">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold">{line.product.name}</span>
                    <button type="button" className="text-red-600" onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}>حذف</button>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <input type="number" min="1" className="min-h-11 rounded-xl border px-2" value={line.quantity} onChange={(event) => updateLine(index, { quantity: Math.max(1, Number(event.target.value) || 1) })} />
                    <select className="min-h-11 rounded-xl border px-1" value={line.unit} onChange={(event) => {
                      const unit = event.target.value as SaleQuantityUnit
                      const price = line.product.unit === 'gram'
                        ? unit === 'half_kilogram'
                          ? line.product.retailPriceHalfKg ?? Math.round(line.product.retailPrice / 2)
                          : unit === 'quarter_kilogram'
                            ? line.product.retailPriceQuarterKg ?? Math.round(line.product.retailPrice / 4)
                            : line.product.retailPrice
                        : unit === 'carton'
                          ? line.product.retailPrice * line.product.unitsPerCarton
                          : line.product.retailPrice
                      updateLine(index, { unit, unitPrice: price })
                    }}>
                      {line.product.unit === 'gram' ? (
                        <>
                          <option value="kilogram">كيلو</option>
                          <option value="half_kilogram">نصف كيلو</option>
                          <option value="quarter_kilogram">ربع كيلو</option>
                        </>
                      ) : (
                        <>
                          <option value="piece">حبة</option>
                          <option value="carton">كرتون</option>
                        </>
                      )}
                    </select>
                    <input inputMode="numeric" className="min-h-11 rounded-xl border px-2" value={line.unitPrice} onChange={(event) => updateLine(index, { unitPrice: (() => { try { return parseIntegerAmount(event.target.value) } catch { return 0 } })() })} />
                  </div>
                  {line.unit === (line.product.unit === 'gram' ? 'kilogram' : 'piece') && line.unitPrice < line.product.lastKnownCost && (
                    <p className="mt-2 text-xs font-bold text-red-700">تحذير: سعر البيع أقل من التكلفة المعروفة</p>
                  )}
                  {line.quantity * line.unitPrice === 0 && <p className="mt-1 text-xs text-amber-700">يجب التأكد من السعر والكمية</p>}
                </div>
              ))}
            </div>
          )}

          {lines.length > 0 && (
            <div className="mt-4 space-y-3">
              <input className="min-h-11 w-full rounded-xl border px-3" placeholder="خصم الفاتورة" value={discount} onChange={(event) => setDiscount(event.target.value)} />
              <select className="min-h-11 w-full rounded-xl border px-3" value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
                <option value="">عميل نقدي</option>
                {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input inputMode="numeric" className="min-h-11 rounded-xl border px-3" placeholder="نقداً" value={cashPaid} onChange={(event) => setCashPaid(event.target.value)} />
                <input inputMode="numeric" className="min-h-11 rounded-xl border px-3" placeholder="آجل" value={creditPaid} onChange={(event) => setCreditPaid(event.target.value)} />
              </div>
              <p className="text-lg font-bold">الإجمالي: {formatMoney(total)}</p>
              {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
              {success && (
                <div className="rounded-xl bg-emerald-50 px-3 py-2 text-sm">
                  تم حفظ الفاتورة
                  <button type="button" className="mr-3 underline" onClick={() => printReceipt(success)}>طباعة الإيصال</button>
                </div>
              )}
              <button type="button" disabled={saving} className="min-h-12 w-full rounded-2xl bg-emerald-900 font-bold text-white disabled:opacity-40" onClick={checkout}>{saving ? 'جارٍ الحفظ...' : 'حفظ البيع'}</button>
            </div>
          )}

          <div className="mt-5 border-t pt-4">
            <input className="min-h-11 w-full rounded-xl border px-3" placeholder="اسم السلة المعلقة" value={suspendedName} onChange={(event) => setSuspendedName(event.target.value)} />
            <button type="button" disabled={lines.length === 0} className="mt-2 min-h-11 w-full rounded-xl border border-[#e8590c] disabled:opacity-40" onClick={suspendCart}>تعليق السلة</button>
            {carts.map((cart) => (
              <button type="button" key={cart.id} className="mt-2 block min-h-11 w-full rounded-xl border px-3 text-right" onClick={() => void restoreCart(cart)}>
                {cart.name} · {cart.lines.length} أصناف
              </button>
            ))}
          </div>
        </aside>
      </div>
    </main>
  )
}
