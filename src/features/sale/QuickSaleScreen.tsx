import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../../data/db'
import { enqueueSyncEvent } from '../../data/syncOutbox'
import { createSale } from '../../domain/operations'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Customer, Product, ProductVariant, Sale, SaleQuantityUnit, Store, SuspendedCart } from '../../domain/types'
import { cartSubtotal, type CartLine } from './cart'
import { BarcodeScanner } from '../barcode/BarcodeScanner'
import { findProductBarcodeMatch } from './barcodeLookup'
import { filterPosProducts } from './posSearch'
import { normalizeYemenPhone } from '../../domain/phone'
import { createArabicPdf, sharePdfViaWhatsApp } from '../../domain/pdfShare'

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

function formatAttributeEntries(attributes?: Record<string, unknown>): string[] {
  if (!attributes) return []
  return Object.entries(attributes)
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([key, value]) => `${key}: ${String(value)}`)
}

function variantDisplayLabel(variant: ProductVariant): string {
  return [
    variant.size,
    variant.color,
    variant.model,
    ...formatAttributeEntries(variant.attributes),
  ].filter(Boolean).join(' / ')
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
  const [productVariants, setProductVariants] = useState<ProductVariant[]>([])
  const [variantPickerProduct, setVariantPickerProduct] = useState<Product | null>(null)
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
  const [restoredCartId, setRestoredCartId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Synchronous guard prevents two checkout calls before React renders the disabled button.
  const checkoutInFlight = useRef(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const cartPanelRef = useRef<HTMLElement>(null)
  const variantDialogRef = useRef<HTMLDivElement>(null)
  const variantCloseRef = useRef<HTMLButtonElement>(null)
  const checkoutAttempt = useRef<{ signature: string; key: string } | null>(null)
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
      db.productVariants.where('storeId').equals(store.id).filter((variant) => !variant.archived).toArray(),
    ]).then(([nextProducts, nextCustomers, nextCarts, nextVariants]) => {
      if (!active) return
      setProducts(nextProducts)
      setCustomers(nextCustomers)
      setCarts(nextCarts)
      setProductVariants(nextVariants)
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

  const filtered = useMemo(() => filterPosProducts(products, search), [products, search])

  // F2 returns the cashier to product search; Escape clears only that search field.
  useEffect(() => {
    const handlePosShortcut = (event: KeyboardEvent) => {
      if (event.key === 'F2' && !variantPickerProduct) {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
      if (event.key === 'Escape' && variantPickerProduct) {
        event.preventDefault()
        setVariantPickerProduct(null)
        return
      }
      if (event.key === 'Escape' && document.activeElement === searchInputRef.current && search) {
        event.preventDefault()
        setSearch('')
        setVisibleProductCount(24)
      }
    }
    window.addEventListener('keydown', handlePosShortcut)
    return () => window.removeEventListener('keydown', handlePosShortcut)
  }, [search, variantPickerProduct])

  useEffect(() => {
    if (!variantPickerProduct) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    variantCloseRef.current?.focus()

    const keepFocusInsideDialog = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const focusable = variantDialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      if (!focusable?.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', keepFocusInsideDialog)
    return () => {
      window.removeEventListener('keydown', keepFocusInsideDialog)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [variantPickerProduct])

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

  const addVariant = useCallback((product: Product, variant: ProductVariant, unit: SaleQuantityUnit = product.unit === 'gram' ? 'kilogram' : 'piece') => {
    setSuccess(null)
    const unitPrice = unit === 'carton' ? variant.retailPrice * product.unitsPerCarton : variant.retailPrice
    const variantLabel = variantDisplayLabel(variant)
    setLines((current) => {
      const existing = current.find((line) => line.product.id === product.id && line.variantId === variant.id && line.unit === unit)
      if (existing) return current.map((line) => line.product.id === product.id && line.variantId === variant.id && line.unit === unit ? { ...line, quantity: line.quantity + 1 } : line)
      return [...current, { product, variantId: variant.id, variantLabel, quantity: 1, unit, unitPrice }]
    })
    setVariantPickerProduct(null)
  }, [])

  const addProduct = useCallback((product: Product, unit: SaleQuantityUnit = product.unit === 'gram' ? 'kilogram' : 'piece') => {
    setSuccess(null)
    const variants = productVariants.filter((variant) => variant.productId === product.id && !variant.archived)
    if (variants.length > 0) {
      setVariantPickerProduct(product)
      return
    }
    const unitPrice = unit === 'carton' ? product.retailPrice * product.unitsPerCarton : product.retailPrice
    setLines((current) => {
      const existing = current.find((line) => line.product.id === product.id && !line.variantId && line.unit === unit)
      if (existing) return current.map((line) => line.product.id === product.id && !line.variantId && line.unit === unit ? { ...line, quantity: line.quantity + 1 } : line)
      return [...current, { product, quantity: 1, unit, unitPrice }]
    })
  }, [productVariants])

  function updateLine(index: number, patch: Partial<CartLine>) {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line))
  }

  const handleBarcode = useCallback((value: string) => {
    const variant = productVariants.find((item) => item.barcode?.trim() === value.trim())
    if (variant) {
      const product = products.find((item) => item.id === variant.productId)
      if (product) { addVariant(product, variant); setError(''); return }
    }
    const match = findProductBarcodeMatch(products, value)
    if (!match) {
      setError(`الباركود غير معروف: ${value}`)
      return
    }
    addProduct(match.product, match.unit)
    setError('')
  }, [products, productVariants, addProduct, addVariant])

  async function suspendCart() {
    if (lines.length === 0) return
    const timestamp = new Date().toISOString()
    const cart: SuspendedCart = {
      id: crypto.randomUUID(),
      storeId: store.id,
      createdAt: timestamp,
      updatedAt: timestamp,
      name: suspendedName.trim() || `سلة ${carts.length + 1}`,
      lines: lines.map((line) => ({ productId: line.product.id, variantId: line.variantId, quantity: line.quantity, unit: line.unit, unitPrice: line.unitPrice })),
      discount: discountValue,
      customerId: customerId || undefined,
      suspendedAt: timestamp,
    }
    await db.transaction('rw', [db.suspendedCarts, db.syncOutbox], async () => {
      await db.suspendedCarts.put(cart)
      const eventKey = `suspended-cart-upsert:${cart.id}:${cart.updatedAt}`
      await enqueueSyncEvent({ storeId: store.id, eventType: 'suspended_cart.upserted', idempotencyKey: eventKey, payload: { schemaVersion: 1, cart: { ...cart, idempotencyKey: eventKey } } })
      if (restoredCartId) {
        await db.suspendedCarts.delete(restoredCartId)
        await enqueueSyncEvent({ storeId: store.id, eventType: 'suspended_cart.deleted', idempotencyKey: `suspended-cart-delete:${restoredCartId}`, payload: { schemaVersion: 1, cartId: restoredCartId } })
      }
    })
    setCarts((current) => [cart, ...current.filter((item) => item.id !== restoredCartId)])
    setRestoredCartId(null)
    setLines([])
    setDiscount('0')
    setCustomerId('')
    setSuspendedName('')
  }

  async function restoreCart(cart: SuspendedCart) {
    setSuccess(null)
    if (lines.length > 0) {
      const confirmed = window.confirm('لديك أصناف في سلة البيع الحالية. استعاد السلة المعلقة سيستبدلها. هل تريد المتابعة؟')
      if (!confirmed) return
    }
    const restored: CartLine[] = []
    for (const line of cart.lines) {
      const product = await db.products.get(line.productId)
      if (!product) throw new Error('تعذر استعادة السلة لأن أحد منتجاتها غير موجود على هذا الجهاز. احتفظنا بالسلة المعلقة دون حذفها.')
      const variant = line.variantId ? await db.productVariants.get(line.variantId) : undefined
      if (line.variantId && !variant) throw new Error('تعذر استعادة أحد متغيرات المنتج. احتفظنا بالسلة المعلقة دون حذفها.')
      restored.push({ product, variantId: variant?.id, variantLabel: variant ? variantDisplayLabel(variant) : undefined, quantity: line.quantity, unit: line.unit, unitPrice: line.unitPrice })
    }
    setLines(restored)
    setDiscount(String(cart.discount))
    setCustomerId(cart.customerId ?? '')
    setRestoredCartId(cart.id)
  }

  async function checkout() {
    if (checkoutInFlight.current) return
    checkoutInFlight.current = true
    setError('')
    setSuccess(null)
    if (lines.length === 0) {
      setError('السلة فارغة')
      checkoutInFlight.current = false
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

      const saleLines = lines.map((line) => ({
        productId: line.product.id,
        variantId: line.variantId,
        quantity: line.quantity,
        unit: line.unit,
        unitPrice: line.unitPrice,
      }))
      // Reuse the same key when an identical checkout is retried after an uncertain response.
      // A changed cart/payment payload receives a fresh key.
      const signature = JSON.stringify({ storeId: store.id, customerId: customerId || undefined, lines: saleLines, discount: discountValue, cashPaid: cash, creditPaid: credit })
      let attempt = checkoutAttempt.current
      if (!attempt || attempt.signature !== signature) {
        attempt = { signature, key: crypto.randomUUID() }
        checkoutAttempt.current = attempt
      }
      const sale = await createSale({
        storeId: store.id,
        customerId: customerId || undefined,
        lines: saleLines,
        discount: discountValue,
        cashPaid: cash,
        creditPaid: credit,
        idempotencyKey: attempt.key,
      })
      checkoutAttempt.current = null
      if (restoredCartId) {
        await db.transaction('rw', [db.suspendedCarts, db.syncOutbox], async () => {
          await db.suspendedCarts.delete(restoredCartId)
          await enqueueSyncEvent({ storeId: store.id, eventType: 'suspended_cart.deleted', idempotencyKey: `suspended-cart-delete:${restoredCartId}`, payload: { schemaVersion: 1, cartId: restoredCartId } })
        })
        setCarts((current) => current.filter((item) => item.id !== restoredCartId))
        setRestoredCartId(null)
      }
      setSuccess(sale)
      const [updatedProducts, updatedCustomers] = await Promise.all([
        db.products.where('storeId').equals(store.id).filter((product) => !product.archived).toArray(),
        db.customers.where('storeId').equals(store.id).toArray(),
      ])
      const updatedVariants = await db.productVariants.where('storeId').equals(store.id).filter((variant) => !variant.archived).toArray()
      setProducts(updatedProducts)
      setCustomers(updatedCustomers)
      setProductVariants(updatedVariants)
      setLines([])
      setDiscount('0')
      setCustomerId('')
      setCashPaid('')
      setCreditPaid('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تنفيذ البيع')
    } finally {
      checkoutInFlight.current = false
      setSaving(false)
    }
  }

  function printReceipt(sale: Sale) {
    const win = window.open('', '_blank', 'width=420,height=720')
    if (!win) {
      setError('المتصفح منع فتح نافذة الطباعة')
      return
    }
    const rows = sale.lines.map((line) => {
      const product = products.find((item) => item.id === line.productId)
      return `<tr><td>${escapeHtml(product?.name ?? line.productId)}${line.variantLabelSnapshot ? ` · ${escapeHtml(line.variantLabelSnapshot)}` : ''}</td><td>${line.enteredQuantity} ${saleUnitLabel(line.enteredUnit)}</td><td>${formatMoney(line.lineTotal)}</td></tr>`
    }).join('')
    win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فاتورة بيع</title><style>
      *{box-sizing:border-box}body{font-family:Tahoma,Arial,sans-serif;color:#0f2238;margin:0;padding:20px;max-width:520px;margin-inline:auto}
      h1{font-size:20px;margin:0 0 8px;color:#0f2a47}.muted{color:#64748b;font-size:12px}
      table{width:100%;border-collapse:collapse;margin:18px 0;font-size:13px}th,td{padding:9px 5px;border-bottom:1px solid #e2e8f0;text-align:right}
      .totals{border-top:2px solid #0f2a47;padding-top:10px}.line{display:flex;justify-content:space-between;gap:12px;padding:5px 0;font-size:13px}
      .grand{font-size:18px;font-weight:bold;color:#0f2a47}.actions{margin-top:20px;display:flex;gap:8px}
      button{border:0;border-radius:8px;background:#0f2a47;color:white;padding:10px 18px;font-weight:bold}
      @media print{body{padding:0}.actions{display:none}}
    </style></head><body>
      <h1>${escapeHtml(store.name)}</h1><p class="muted">فاتورة بيع · رقم ${escapeHtml(sale.id.slice(0, 8))}</p>
      <p class="muted">التاريخ: ${escapeHtml(sale.dateKey)}</p>
      <table><thead><tr><th>الصنف</th><th>الكمية</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="totals">
        <div class="line"><span>الإجمالي قبل الخصم</span><strong>${formatMoney(sale.subtotal)}</strong></div>
        <div class="line"><span>الخصم</span><strong>${formatMoney(sale.discount)}</strong></div>
        <div class="line grand"><span>الصافي</span><strong>${formatMoney(sale.total)}</strong></div>
        <div class="line"><span>المدفوع نقداً</span><strong>${formatMoney(sale.cashPaid)}</strong></div>
        <div class="line"><span>المتبقي على الحساب</span><strong>${formatMoney(sale.creditPaid)}</strong></div>
      </div>
      <p class="muted" style="text-align:center;margin-top:22px">شكراً لتعاملكم معنا</p>
      <div class="actions"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
    </body></html>`)
    win.document.close()
  }

  async function shareReceiptPdfWhatsApp(sale: Sale) {
    const customer = customers.find((item) => item.id === sale.customerId)
    const phone = customer?.phone ? normalizeYemenPhone(customer.phone) : null
    if (!customer || !phone) {
      setError('لإرسال الفاتورة PDF عبر واتساب، اربط الفاتورة بعميل لديه رقم هاتف صحيح.')
      return
    }
    const rows = sale.lines.map((line) => {
      const product = products.find((item) => item.id === line.productId)
      return {
        label: product?.name ?? 'صنف',
        detail: `${line.enteredQuantity} ${saleUnitLabel(line.enteredUnit)}`,
        amount: formatMoney(line.lineTotal),
      }
    })
    const file = createArabicPdf({
      storeName: store.name,
      title: 'فاتورة بيع',
      reference: sale.id.slice(0, 8),
      date: sale.dateKey,
      rows,
      totals: [
        { label: 'الإجمالي قبل الخصم', value: formatMoney(sale.subtotal) },
        { label: 'الخصم', value: formatMoney(sale.discount) },
        { label: 'الصافي', value: formatMoney(sale.total), emphasis: true },
        { label: 'المدفوع نقداً', value: formatMoney(sale.cashPaid) },
        { label: 'المتبقي على الحساب', value: formatMoney(sale.creditPaid), emphasis: true },
      ],
    }, `فاتورة-${sale.id.slice(0, 8)}.pdf`)
    const message = `السلام عليكم ${customer.name}، نرسل لكم فاتورة الشراء من ${store.name}. شكراً لتعاملكم معنا.`
    try {
      const result = await sharePdfViaWhatsApp(file, phone, message)
      setError('')
      setSuccess(sale)
      if (result === 'downloaded') {
        setError('تم تنزيل ملف PDF وفتح محادثة واتساب. أرفق الملف الذي تم تنزيله لإكمال الإرسال.')
      } else if (result === 'downloaded-popup-blocked') {
        setError('تم تنزيل ملف PDF، لكن المتصفح منع فتح واتساب. افتح محادثة العميل وأرفق الملف يدوياً.')
      }
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError(caught instanceof Error ? caught.message : 'تعذر تجهيز مشاركة PDF عبر واتساب')
    }
  }

  function shareReceiptWhatsApp(sale: Sale) {
    const customer = customers.find((item) => item.id === sale.customerId)
    const phone = customer?.phone ? normalizeYemenPhone(customer.phone) : null
    if (!customer || !phone) {
      setError('لإرسال ملخص الفاتورة، اختر عميلاً لديه رقم هاتف صحيح.')
      return
    }
    const itemLines = sale.lines.map((line) => {
      const product = products.find((item) => item.id === line.productId)
      return `• ${product?.name ?? 'صنف'} — ${line.enteredQuantity} ${saleUnitLabel(line.enteredUnit)} — ${formatMoney(line.lineTotal)}`
    })
    const message = [
      `فاتورة بيع من ${store.name}`,
      `رقم الفاتورة: ${sale.id.slice(0, 8)}`,
      ...itemLines,
      `الإجمالي: ${formatMoney(sale.total)}`,
      `المدفوع نقداً: ${formatMoney(sale.cashPaid)}`,
      `المتبقي: ${formatMoney(sale.creditPaid)}`,
      'شكراً لتعاملكم معنا.',
    ].join('\n')
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <>
    {variantPickerProduct && (
      <div ref={variantDialogRef} className="pos-variant-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="variant-picker-title">
        <section className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl dark:bg-[#0b2035]">
          <div className="flex items-center justify-between gap-3"><div><p className="text-xs font-bold text-teal-700">اختر الخيار المطلوب</p><h2 id="variant-picker-title" className="text-lg font-black text-[#0f2a47] dark:text-white">{variantPickerProduct.name}</h2></div><button ref={variantCloseRef} type="button" className="min-h-11 min-w-11 rounded-lg border px-3 text-sm" onClick={() => setVariantPickerProduct(null)}>إغلاق</button></div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {productVariants.filter((variant) => variant.productId === variantPickerProduct.id && !variant.archived).map((variant) => (
              <button key={variant.id} type="button" onClick={() => addVariant(variantPickerProduct, variant)} className="min-h-16 rounded-xl border border-slate-200 p-3 text-right transition hover:border-[#e8590c] dark:border-slate-700">
                <span className="block font-bold">{variantDisplayLabel(variant) || 'خيار المنتج'}</span>
                <span className="mt-1 block text-xs text-slate-500">المتاح: {variant.quantity} · {formatMoney(variant.retailPrice)}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    )}
    <main className="quick-sale-page mx-auto w-full max-w-[1500px] px-3 py-5 sm:px-5 md:px-7 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-extrabold text-[#e8590c]">نقطة البيع</p>
          <h1 className="mt-1 text-2xl font-black text-[#0f2a47] dark:text-slate-100">البيع السريع</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">ابحث عن الصنف أو امسح الباركود، ثم أضفه إلى السلة.</p>
        </div>
        <div className="quick-sale-summary flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_3px_14px_rgba(15,34,56,0.04)] dark:border-slate-700 dark:bg-[#0b2035]">
          <div className="text-right">
            <p className="text-[11px] font-bold text-slate-500">أصناف السلة</p>
            <p className="text-lg font-black tabular-nums text-[#0f2a47] dark:text-white">{lines.length.toLocaleString('en-US')}</p>
          </div>
          <span className="h-9 w-px bg-slate-200 dark:bg-slate-700" />
          <div className="text-right">
            <p className="text-[11px] font-bold text-slate-500">الإجمالي الحالي</p>
            <p className="text-lg font-black tabular-nums text-[#e8590c]">{formatMoney(total)}</p>
          </div>
        </div>
      </header>
      <div className="mt-5 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_390px] xl:gap-5">
        <section>
          <div className="mb-3">
            <BarcodeScanner onResult={handleBarcode} onError={(message) => setError(message)} />
            {error && <p className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{error}</p>}
            {error.startsWith('الباركود غير معروف') && (
              <button type="button" className="mt-2 min-h-11 rounded-xl border border-amber-300 px-3 text-amber-900" onClick={() => navigate('/products')}>
                إضافة هذا الباركود كمنتج
              </button>
            )}
          </div>
          <div className="quick-sale-search-wrap">
          <input ref={searchInputRef} className="quick-sale-search min-h-[54px] w-full rounded-xl border border-slate-200 bg-white px-4 text-sm shadow-[0_2px_8px_rgba(15,34,56,0.035)] outline-none transition placeholder:text-slate-400 focus:border-[#e8590c] focus:ring-4 focus:ring-orange-500/10 dark:border-slate-700 dark:bg-[#0b2035]" placeholder="بحث عن منتج أو باركود" aria-label="بحث المنتجات بالاسم أو الباركود" value={search} onChange={(event) => { setSearch(event.target.value); setVisibleProductCount(24) }} />
          <p className="quick-sale-search-hint mt-2 px-1 text-[11px] text-slate-500">للبحث السريع اضغط F2 · استخدم قارئ الباركود وحقل البحث نشط</p>
          </div>
          <div className="mb-3 mt-4 flex items-center justify-between gap-2 px-1">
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
              <article key={product.id} className="quick-sale-product-card group relative rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[0_2px_10px_rgba(15,34,56,0.035)] transition hover:-translate-y-0.5 hover:border-[#e8590c]/50 hover:shadow-md dark:border-slate-700 dark:bg-[#0b2035]">
                <button type="button" className="absolute left-2 top-2 grid size-11 place-items-center rounded-lg text-lg text-amber-500 transition hover:bg-amber-50" aria-label={favorites.includes(product.id) ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'} aria-pressed={favorites.includes(product.id)} onClick={() => toggleFavorite(product.id)}>{favorites.includes(product.id) ? '★' : '☆'}</button>
                <button type="button" aria-label={`إضافة ${product.name} إلى السلة`} className="min-h-24 w-full rounded-xl px-1 pt-2 text-right focus-visible:outline-offset-4" onClick={() => addProduct(product)}>
                  <span className="block min-h-10 pl-7 text-sm font-extrabold leading-6 text-[#0f2238] dark:text-slate-100">{product.name}</span>
                  <span className="mt-2 block text-base font-black tabular-nums text-[#e8590c]">{formatMoney(product.retailPrice)}</span>
                  {product.attributes && Object.keys(product.attributes).length > 0 && <span className="mt-1 block line-clamp-2 text-[10px] leading-4 text-slate-500">{formatAttributeEntries(product.attributes).join(' · ')}</span>}
                  <span className="mt-1 block text-[11px] text-slate-500">المتاح: {product.quantity.toLocaleString('en-US')} {product.unit === 'gram' ? 'جرام' : 'حبة'}</span>
                  {product.quantity <= product.reorderLevel && <span className="mt-2 inline-flex rounded-full bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-800">مخزون منخفض</span>}
                </button>
              </article>
            ))}
          </div>
          {filtered.length > visibleProductCount && <button type="button" className="mt-3 min-h-11 w-full rounded-xl border border-slate-300 bg-white text-sm font-bold text-[#0f2a47]" onClick={() => setVisibleProductCount((count) => count + 24)}>عرض المزيد من المنتجات ({filtered.length - visibleProductCount} متبقية)</button>}
          </>
          )}
        </section>

        <aside ref={cartPanelRef} id="quick-sale-cart-panel" aria-label="سلة البيع ومراجعة الدفع" className="quick-sale-cart rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_8px_28px_rgba(15,34,56,0.055)] lg:sticky lg:top-24 lg:self-start dark:border-slate-700 dark:bg-[#0b2035]">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-black text-[#0f2a47] dark:text-white">سلة البيع</h2>
            <span className="rounded-lg bg-orange-50 px-3 py-1.5 text-xs font-extrabold text-[#c84d0b] dark:bg-orange-300/10 dark:text-orange-200">{lines.length} أصناف</span>
          </div>
          {lines.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/80 py-9 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-white/[0.03] dark:text-slate-400">السلة فارغة</p>
          ) : (
            <div className="mt-3 space-y-3">
              {lines.map((line, index) => (
                <div key={`${line.product.id}:${line.variantId ?? 'base'}:${line.unit}`} className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3 dark:border-slate-700 dark:bg-white/[0.02]">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words text-sm font-extrabold text-slate-900 dark:text-slate-100">{line.product.name}{line.variantLabel ? <span className="mt-1 block text-xs font-bold text-teal-700">{line.variantLabel}</span> : null}{!line.variantId && line.product.attributes && Object.keys(line.product.attributes).length > 0 ? <span className="mt-1 block text-[10px] font-medium text-slate-500">{formatAttributeEntries(line.product.attributes).join(' · ')}</span> : null}</span>
                    <button type="button" className="min-h-11 min-w-11 shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-300/10" onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}>حذف</button>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <label className="min-w-0 text-[10px] font-bold text-slate-500 dark:text-slate-400">الكمية
                    <input type="number" min="1" aria-label={`كمية ${line.product.name}`} className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" value={line.quantity} onChange={(event) => updateLine(index, { quantity: Math.max(1, Number(event.target.value) || 1) })} />
                    </label>
                    <label className="min-w-0 text-[10px] font-bold text-slate-500 dark:text-slate-400">الوحدة
                    <select disabled={Boolean(line.variantId)} className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-1 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" value={line.unit} onChange={(event) => {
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
                    </label>
                    <label className="min-w-0 text-[10px] font-bold text-slate-500 dark:text-slate-400">سعر الوحدة · ر.ي
                    <input inputMode="numeric" aria-label={`سعر وحدة ${line.product.name}`} className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" value={line.unitPrice} onChange={(event) => updateLine(index, { unitPrice: (() => { try { return parseIntegerAmount(event.target.value) } catch { return 0 } })() })} />
                    </label>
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
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">خصم الفاتورة · ر.ي
                <input inputMode="numeric" className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" placeholder="0" value={discount} onChange={(event) => setDiscount(event.target.value)} />
              </label>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">العميل
              <select className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
                <option value="">عميل نقدي — بدون تسجيل اسم</option>
                {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
              </select>
              </label>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-white/[0.025]">
                <p className="mb-2 text-xs font-extrabold text-slate-700 dark:text-slate-200">توزيع المبلغ المستحق</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs font-bold text-slate-500 dark:text-slate-400">نقداً · ر.ي
                    <input inputMode="numeric" className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" placeholder="0" value={cashPaid} onChange={(event) => setCashPaid(event.target.value)} />
                  </label>
                  <label className="text-xs font-bold text-slate-500 dark:text-slate-400">آجل · ر.ي
                    <input inputMode="numeric" className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" placeholder="0" value={creditPaid} onChange={(event) => setCreditPaid(event.target.value)} />
                  </label>
                </div>
                <p className="mt-2 text-[11px] leading-5 text-slate-500 dark:text-slate-400">يجب أن يساوي النقدي والآجل معاً المبلغ المطلوب. البيع الآجل يتطلب اختيار عميل.</p>
              </div>
              <div className="quick-sale-total rounded-2xl border border-orange-100 bg-orange-50/70 p-4 dark:border-orange-300/10 dark:bg-orange-300/[0.06]">
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">المبلغ المطلوب</p>
                <p className="mt-1 text-2xl font-black tabular-nums text-[#0f2a47] dark:text-white">{formatMoney(total)}</p>
              </div>
              <button type="button" disabled={saving} aria-busy={saving} className="quick-sale-checkout min-h-[54px] w-full rounded-xl bg-[#e8590c] font-black text-white shadow-[0_6px_16px_rgba(232,89,12,0.16)] transition hover:bg-[#cf4e0b] focus-visible:outline focus-visible:outline-4 focus-visible:outline-orange-200 disabled:cursor-not-allowed disabled:opacity-40" onClick={checkout}>{saving ? 'جارٍ إتمام البيع...' : 'إتمام البيع وحفظ الفاتورة'}</button>
            </div>
          )}

          {success && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200" role="status" aria-live="polite">
              <p className="font-bold">تم حفظ الفاتورة بنجاح</p>
              <p className="mt-1 text-xs">رقم الفاتورة: {success.id.slice(0, 8)} · الإجمالي: {formatMoney(success.total)}</p>
              <div className="mt-2 flex flex-wrap gap-3">
                <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-bold underline underline-offset-4" onClick={() => printReceipt(success)}>طباعة / حفظ PDF</button>
                <button type="button" className="underline" onClick={() => shareReceiptWhatsApp(success)}>إرسال ملخص واتساب</button>
                <button type="button" className="underline" onClick={() => void shareReceiptPdfWhatsApp(success)}>إرسال PDF عبر واتساب</button>
                <button type="button" className="underline" onClick={() => setSuccess(null)}>إغلاق</button>
              </div>
            </div>
          )}
          <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-700">
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">اسم السلة المعلقة
              <input className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" placeholder="مثلاً: العميل المنتظر" value={suspendedName} onChange={(event) => setSuspendedName(event.target.value)} />
            </label>
            <button type="button" disabled={lines.length === 0} className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white font-bold text-[#0f2a47] transition hover:border-[#0f2a47] disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-transparent dark:text-slate-200" onClick={suspendCart}>تعليق السلة للعودة إليها لاحقاً</button>
            {carts.map((cart) => (
              <button type="button" key={cart.id} className="mt-2 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-right text-sm font-semibold text-slate-700 transition hover:border-[#e8590c] dark:border-slate-700 dark:bg-[#102a40] dark:text-slate-200" onClick={() => void restoreCart(cart)}>
                {cart.name} · {cart.lines.length} أصناف
              </button>
            ))}
          </div>
        </aside>
      </div>
    </main>
    {lines.length > 0 && !success && (
      <div className="quick-sale-mobile-dock" role="region" aria-label="ملخص سلة البيع">
        <div className="quick-sale-mobile-dock-total">
          <span>الإجمالي الحالي</span>
          <strong>{formatMoney(total)}</strong>
        </div>
        <button type="button" onClick={() => cartPanelRef.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })}>
          مراجعة السلة <span>{lines.length}</span>
        </button>
      </div>
    )}
    </>
  )
}
