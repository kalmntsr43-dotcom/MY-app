import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../../data/db'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'
import { createSale } from '../../domain/operations'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Customer, Product, ProductVariant, Sale, SaleQuantityUnit, Store, SuspendedCart } from '../../domain/types'
import { cartSubtotal, unitQuantity, type CartLine } from './cart'
import { BarcodeScanner } from '../barcode/BarcodeScanner'
import { findProductBarcodeMatch } from './barcodeLookup'
import { filterPosProducts } from './posSearch'
import { normalizeYemenPhone } from '../../domain/phone'
import { createArabicPdf, sharePdfViaSystem, sharePdfViaWhatsApp } from '../../domain/pdfShare'
import { buildReceiptPrintCss, getPrintPreferences } from '../../domain/printPreferences'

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
  const pickerVariants = useMemo(() => variantPickerProduct ? productVariants.filter(variant => variant.productId === variantPickerProduct.id && !variant.archived) : [], [productVariants, variantPickerProduct])
  const variantDialogRef = useRef<HTMLDivElement>(null)
  const variantTriggerRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!variantPickerProduct) return
    const dialog = variantDialogRef.current
    if (!dialog) return
    const previousFocus = variantTriggerRef.current
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'))
    focusable()[0]?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setVariantPickerProduct(null); return }
      if (event.key !== 'Tab') return
      const controls = focusable()
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (!first || !last) { event.preventDefault(); return }
      if (!dialog.contains(document.activeElement) || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [variantPickerProduct])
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
  const [refreshError, setRefreshError] = useState('')
  const [success, setSuccess] = useState<Sale | null>(null)
  const [recentSales, setRecentSales] = useState<Sale[]>([])
  const [suspendedName, setSuspendedName] = useState('')
  const [saving, setSaving] = useState(false)
  const checkoutLock = useRef(false)
  const [pendingIntents, setPendingIntents] = useState<OperationIntentRecord[]>([])
  const [recoveryRevision, setRecoveryRevision] = useState(0)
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
      db.sales.where('storeId').equals(store.id).toArray().catch((): Sale[] => []),
    ]).then(([nextProducts, nextCustomers, nextCarts, nextVariants, nextSales]) => {
      if (!active) return
      setProducts(nextProducts)
      setCustomers(nextCustomers)
      setCarts(nextCarts)
      setProductVariants(nextVariants)
      setRecentSales(nextSales.filter((item) => item.sourceType !== 'restaurant').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20))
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

  useEffect(() => {
    let active = true
    async function restorePendingSale() {
      const pending = await listPendingOperationIntents(store.id, 'sale')
      if (!active) return
      setPendingIntents(pending)
      const latest = pending.filter((intent) => intent.executionState !== 'completed').at(-1)
      if (!latest) return
      const command = latest.payload as {
        customerId?: string
        lines: Array<{ productId: string; variantId?: string; quantity: number; unit: CartLine['unit']; unitPrice: number }>
        discount: number
        cashPaid: number
        creditPaid: number
      }
      const restored: CartLine[] = []
      let invalidReference = !Array.isArray(command.lines) || command.lines.length === 0 ||
        !Number.isSafeInteger(command.discount) || command.discount < 0 ||
        !Number.isSafeInteger(command.cashPaid) || command.cashPaid < 0 ||
        !Number.isSafeInteger(command.creditPaid) || command.creditPaid < 0
      if (command.customerId) {
        const customer = await db.customers.get(command.customerId)
        if (!customer || customer.storeId !== store.id) invalidReference = true
      }
      let grossTotal = 0
      for (const line of command.lines ?? []) {
        const product = await db.products.get(line.productId)
        if (!product || product.storeId !== store.id || product.archived) { invalidReference = true; continue }
        if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || !Number.isSafeInteger(line.unitPrice) || line.unitPrice < 0) { invalidReference = true; continue }
        try {
          const normalizedQuantity = unitQuantity(line.quantity, product, line.unit)
          if (!Number.isSafeInteger(normalizedQuantity) || normalizedQuantity <= 0) throw new Error('invalid quantity')
        } catch { invalidReference = true; continue }
        const activeVariants = await db.productVariants.where('productId').equals(product.id).filter((item) => !item.archived).toArray()
        const variant = line.variantId ? await db.productVariants.get(line.variantId) : undefined
        if ((line.variantId && (!variant || variant.storeId !== store.id || variant.productId !== product.id || variant.archived)) || (!line.variantId && activeVariants.length > 0)) {
          invalidReference = true
          continue
        }
        const lineTotal = line.quantity * line.unitPrice
        if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(grossTotal + lineTotal)) { invalidReference = true; continue }
        grossTotal += lineTotal
        restored.push({ product, variantId: variant?.id, variantLabel: variant ? variantDisplayLabel(variant) : undefined, quantity: line.quantity, unit: line.unit, unitPrice: line.unitPrice })
      }
      if (!active) return
      if (command.discount > grossTotal || command.cashPaid + command.creditPaid !== grossTotal - command.discount ||
          !Number.isSafeInteger(command.cashPaid + command.creditPaid) || invalidReference || restored.length !== (command.lines ?? []).length) {
        setError('تعذر استعادة جميع أصناف مسودة البيع. لا تنفذها جزئياً؛ راجع الأصناف أو احذف المسودة المحلية بعد التأكد من نتيجة المحاولة السابقة.')
        return
      }
      setLines(restored)
      setDiscount(String(command.discount ?? 0))
      setCustomerId(command.customerId ?? '')
      setCashPaid(String(command.cashPaid ?? 0))
      setCreditPaid(String(command.creditPaid ?? 0))
      setError('تمت استعادة مسودة بيع غير مكتملة. راجعها ثم أعد المحاولة أو تجاهلها.')
    }
    void restorePendingSale().catch((caught) => {
      if (active) setProductsLoadError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة البيع')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision])

  async function acknowledgeCompleted(intent: OperationIntentRecord) {
    await acknowledgeCompletedOperationIntent(intent.id)
    const remaining = await listPendingOperationIntents(store.id, 'sale')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
  }

  async function discardPending(intent: OperationIntentRecord) {
    await discardPendingOperationIntent(intent.id)
    const remaining = await listPendingOperationIntents(store.id, 'sale')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
    else {
      setLines([])
      setDiscount('0')
      setCustomerId('')
      setCashPaid('')
      setCreditPaid('')
    }
  }

  const filtered = useMemo(() => filterPosProducts(products, search), [products, search])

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
    const variants = productVariants.filter((variant) => variant.productId === product.id && !variant.archived)
    if (variants.length > 0) {
      variantTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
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
    const currentLine = lines[index]
    if (!currentLine) return
    const nextLine = { ...currentLine, ...patch }
    if (!Number.isSafeInteger(nextLine.quantity) || nextLine.quantity <= 0) {
      setError('كمية الصنف يجب أن تكون عدداً صحيحاً موجباً')
      return
    }
    if (!Number.isSafeInteger(nextLine.unitPrice) || nextLine.unitPrice < 0) {
      setError('سعر الوحدة يجب أن يكون عدداً صحيحاً غير سالب')
      return
    }
    try {
      const normalizedQuantity = unitQuantity(nextLine.quantity, nextLine.product, nextLine.unit)
      if (!Number.isSafeInteger(normalizedQuantity) || normalizedQuantity <= 0) throw new Error('كمية غير صالحة')
    } catch {
      setError('الكمية أو وحدة البيع تتجاوز الحد المسموح لهذا الصنف')
      return
    }
    const lineTotal = nextLine.quantity * nextLine.unitPrice
    const grossTotal = lines.reduce((sum, line, lineIndex) => {
      const candidate = lineIndex === index ? lineTotal : line.quantity * line.unitPrice
      return Number.isSafeInteger(candidate) && Number.isSafeInteger(sum + candidate) ? sum + candidate : Number.NaN
    }, 0)
    if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(grossTotal)) {
      setError('إجمالي سلة البيع يتجاوز الحد المالي الآمن')
      return
    }
    setError('')
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? nextLine : line))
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
    await db.suspendedCarts.put(cart)
    setCarts((current) => [cart, ...current])
    setLines([])
    setDiscount('0')
    setCustomerId('')
    setSuspendedName('')
  }

  async function restoreCart(cart: SuspendedCart) {
    setError('')
    try {
      if (cart.storeId !== store.id) throw new Error('هذه السلة لا تخص المحل الحالي؛ احتفظنا بها دون تعديل.')
      if (!Array.isArray(cart.lines) || cart.lines.length === 0) throw new Error('السلة المعلقة فارغة أو غير صالحة؛ احتفظنا بها للمراجعة.')
      if (!Number.isSafeInteger(cart.discount) || cart.discount < 0) throw new Error('خصم السلة المعلقة غير صالح؛ احتفظنا بها للمراجعة.')
      if (cart.customerId) {
        const customer = await db.customers.get(cart.customerId)
        if (!customer || customer.storeId !== store.id) throw new Error('عميل السلة المعلقة لم يعد متاحاً في هذا المحل؛ احتفظنا بالسلة للمراجعة.')
      }
      const restored: CartLine[] = []
      let grossTotal = 0
      for (const line of cart.lines) {
        const product = await db.products.get(line.productId)
        if (!product || product.storeId !== store.id || product.archived) {
          throw new Error('أحد أصناف السلة المعلقة لم يعد متاحاً في هذا المحل؛ احتفظنا بالسلة ولم نحذفها.')
        }
        if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 ||
            !Number.isSafeInteger(line.unitPrice) || line.unitPrice < 0) {
          throw new Error('تحتوي السلة المعلقة على كمية أو سعر غير صالح؛ احتفظنا بها للمراجعة.')
        }
        let stockQuantity: number
        try {
          stockQuantity = unitQuantity(line.quantity, product, line.unit)
        } catch {
          throw new Error('تغيرت وحدة أحد الأصناف منذ تعليق السلة؛ احتفظنا بالسلة للمراجعة.')
        }
        if (!Number.isSafeInteger(stockQuantity) || stockQuantity <= 0) throw new Error('تحويل كمية أحد الأصناف غير صالح؛ احتفظنا بالسلة للمراجعة.')
        const lineTotal = line.quantity * line.unitPrice
        if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(grossTotal + lineTotal)) throw new Error('إجمالي السلة المعلقة يتجاوز الحد المالي الآمن؛ احتفظنا بها للمراجعة.')
        grossTotal += lineTotal
        const allProductVariants = await db.productVariants.where('productId').equals(product.id).filter((item) => !item.archived).toArray()
        const variant = line.variantId ? await db.productVariants.get(line.variantId) : undefined
        if (line.variantId) {
          if (!variant || variant.storeId !== store.id || variant.productId !== product.id || variant.archived) {
            throw new Error('أحد خيارات السلة المعلقة لم يعد نشطاً؛ احتفظنا بالسلة ولم نحذفها.')
          }
        } else if (allProductVariants.length > 0) {
          throw new Error('أحد أصناف السلة أصبح يتطلب اختيار المقاس أو الخيار؛ احتفظنا بالسلة للمراجعة.')
        }
        restored.push({
          product,
          variantId: variant?.id,
          variantLabel: variant ? variantDisplayLabel(variant) : undefined,
          quantity: line.quantity,
          unit: line.unit,
          unitPrice: line.unitPrice,
        })
      }
      if (restored.length !== cart.lines.length) {
        throw new Error('تعذر استعادة جميع أصناف السلة؛ احتفظنا بها ولم نحذفها.')
      }
      if (cart.discount > grossTotal) throw new Error('خصم السلة المعلقة أكبر من إجماليها؛ احتفظنا بها للمراجعة.')
      await db.suspendedCarts.delete(cart.id)
      setLines(restored)
      setDiscount(String(cart.discount))
      setCustomerId(cart.customerId ?? '')
      setCarts((current) => current.filter((item) => item.id !== cart.id))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر استعادة السلة المعلقة؛ احتفظنا بها للمراجعة.')
    }
  }


  async function reloadAfterSale() {
    setRefreshError('')
    try {
      const [updatedProducts, updatedCustomers, updatedVariants, remainingIntents, updatedSales] = await Promise.all([
        db.products.where('storeId').equals(store.id).filter((product) => !product.archived).toArray(),
        db.customers.where('storeId').equals(store.id).toArray(),
        db.productVariants.where('storeId').equals(store.id).filter((variant) => !variant.archived).toArray(),
        listPendingOperationIntents(store.id, 'sale'),
        db.sales.where('storeId').equals(store.id).toArray().catch((): Sale[] => []),
      ])
      setProducts(updatedProducts)
      setCustomers(updatedCustomers)
      setProductVariants(updatedVariants)
      setPendingIntents(remainingIntents)
      setRecentSales(updatedSales.filter((item) => item.sourceType !== 'restaurant').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20))
      if (remainingIntents.length > 0) setRecoveryRevision((value) => value + 1)
    } catch {
      setRefreshError('تم حفظ البيع بنجاح، لكن تعذر تحديث بيانات الشاشة. لم يتكرر البيع؛ أعد تحميل البيانات للمراجعة.')
    }
  }

  async function checkout() {
    if (checkoutLock.current) return
    setError('')
    setRefreshError('')
    setSuccess(null)
    if (lines.length === 0) {
      setError('السلة فارغة')
      return
    }
    checkoutLock.current = true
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

      const saleCommand = {
        storeId: store.id,
        customerId: customerId || undefined,
        lines: lines.map((line) => ({
          productId: line.product.id,
          variantId: line.variantId,
          quantity: line.quantity,
          unit: line.unit,
          unitPrice: line.unitPrice,
        })),
        discount: discountValue,
        cashPaid: cash,
        creditPaid: credit,
      }
      const sale = await executeWithOperationIntent(
        { storeId: store.id, operationType: 'sale', payload: saleCommand },
        (idempotencyKey) => createSale({ ...saleCommand, idempotencyKey }),
      )
      setSuccess(sale)
      setLines([])
      setDiscount('0')
      setCustomerId('')
      setCashPaid('')
      setCreditPaid('')
      await reloadAfterSale()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تنفيذ البيع')
    } finally {
      checkoutLock.current = false
      setSaving(false)
    }
  }


  function printReceipt(sale: Sale) {
    const win = window.open('', '_blank', 'width=420,height=720')
    if (!win) { setError('المتصفح منع فتح نافذة الطباعة'); return }
    const printCss = buildReceiptPrintCss(getPrintPreferences(store.id))
    const receiptTitle = sale.status === 'cancelled' ? 'فاتورة بيع ملغاة' : 'فاتورة بيع'
    const rows = sale.lines.map((line) => {
      const product = products.find((item) => item.id === line.productId)
      return `<tr><td>${escapeHtml(product?.name ?? line.productId)}${line.variantLabelSnapshot ? ` · ${escapeHtml(line.variantLabelSnapshot)}` : ''}</td><td>${line.enteredQuantity} ${saleUnitLabel(line.enteredUnit)}</td><td>${formatMoney(line.lineTotal)}</td></tr>`
    }).join('')
    win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${receiptTitle}</title><style>${printCss}</style></head><body>
      <h1>${escapeHtml(store.name)}</h1><p class="muted">${receiptTitle} · رقم ${escapeHtml(sale.id.slice(0, 8))}</p><p class="muted">التاريخ: ${escapeHtml(sale.dateKey)}</p>
      ${sale.status === 'cancelled' ? '<p class="cancelled">هذه الفاتورة ملغاة ولا تمثل عملية بيع سارية.</p>' : ''}
      <table><thead><tr><th>الصنف</th><th>الكمية</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="totals"><div class="line"><span>الإجمالي قبل الخصم</span><strong>${formatMoney(sale.subtotal)}</strong></div><div class="line"><span>الخصم</span><strong>${formatMoney(sale.discount)}</strong></div><div class="line grand"><span>الصافي</span><strong>${formatMoney(sale.total)}</strong></div><div class="line"><span>المدفوع نقداً</span><strong>${formatMoney(sale.cashPaid)}</strong></div><div class="line"><span>المتبقي على الحساب</span><strong>${formatMoney(sale.creditPaid)}</strong></div></div>
      <p class="muted" style="text-align:center;margin-top:22px">شكراً لتعاملكم معنا</p><div class="actions"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
    </body></html>`)
    win.document.close()
  }

  function createSaleReceiptPdf(sale: Sale): File {
    const rows = sale.lines.map((line) => {
      const product = products.find((item) => item.id === line.productId)
      return { label: product?.name ?? 'صنف', detail: `${line.enteredQuantity} ${saleUnitLabel(line.enteredUnit)}`, amount: formatMoney(line.lineTotal) }
    })
    return createArabicPdf({
      storeName: store.name, title: sale.status === 'cancelled' ? 'فاتورة بيع ملغاة' : 'فاتورة بيع', reference: sale.id.slice(0, 8), date: sale.dateKey, rows,
      totals: [
        { label: 'الإجمالي قبل الخصم', value: formatMoney(sale.subtotal) },
        { label: 'الخصم', value: formatMoney(sale.discount) },
        { label: 'الصافي', value: formatMoney(sale.total), emphasis: true },
        { label: 'المدفوع نقداً', value: formatMoney(sale.cashPaid) },
        { label: 'المتبقي على الحساب', value: formatMoney(sale.creditPaid), emphasis: true },
        ...(sale.status === 'cancelled' ? [{ label: 'الحالة', value: 'ملغاة' }] : []),
      ],
    }, `فاتورة-${sale.id.slice(0, 8)}.pdf`)
  }

  async function shareReceiptPdfWhatsApp(sale: Sale) {
    const customer = customers.find((item) => item.id === sale.customerId)
    const phone = customer?.phone ? normalizeYemenPhone(customer.phone) : null
    if (!customer || !phone) { setError('لإرسال الفاتورة PDF عبر واتساب، اربط الفاتورة بعميل لديه رقم هاتف صحيح.'); return }
    const file = createSaleReceiptPdf(sale)
    const message = `السلام عليكم ${customer.name}، نرسل لكم فاتورة البيع من ${store.name}. شكراً لتعاملكم معنا.`
    try {
      const result = await sharePdfViaWhatsApp(file, phone, message)
      setError(result === 'downloaded' ? 'تم تنزيل ملف PDF وفتح محادثة واتساب. أرفق الملف الذي تم تنزيله لإكمال الإرسال.' : 'تم تنزيل ملف PDF، لكن المتصفح منع فتح واتساب. افتح محادثة العميل وأرفق الملف يدوياً.')
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError(caught instanceof Error ? caught.message : 'تعذر تجهيز مشاركة PDF عبر واتساب')
    }
  }

  async function shareReceiptPdf(sale: Sale) {
    try {
      const result = await sharePdfViaSystem(createSaleReceiptPdf(sale), sale.status === 'cancelled' ? 'فاتورة بيع ملغاة' : 'فاتورة بيع', `فاتورة بيع من ${store.name} · رقم ${sale.id.slice(0, 8)} · ${formatMoney(sale.total)}`)
      setError(result === 'downloaded' ? 'تم تنزيل الفاتورة PDF؛ يمكنك فتحها أو مشاركتها من ملفات الجهاز.' : '')
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError(caught instanceof Error ? caught.message : 'تعذرت مشاركة الفاتورة PDF')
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
      <div ref={variantDialogRef} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="quick-sale-variant-title">
        <section className="quick-sale-variant-dialog flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white p-4 shadow-xl dark:bg-[#0b2035] sm:p-5">
          <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="text-xs font-bold text-teal-700 dark:text-teal-300">اختر الخيار المطلوب</p><h2 id="quick-sale-variant-title" className="break-words text-lg font-black text-[#0f2a47] dark:text-white">{variantPickerProduct.name}</h2></div><button type="button" className="min-h-11 shrink-0 rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 dark:border-slate-600" onClick={() => setVariantPickerProduct(null)}>إغلاق</button></div>
          <div className="mt-4 grid min-h-0 grid-cols-1 gap-2 overflow-y-auto overscroll-contain p-1 sm:grid-cols-2">
            {pickerVariants.length === 0 && <p role="status" className="col-span-full rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600 dark:border-slate-600 dark:text-slate-300">لا توجد خيارات نشطة لهذا المنتج حالياً. أغلق النافذة واختر منتجاً آخر.</p>}
            {pickerVariants.map((variant) => (
              <button key={variant.id} type="button" onClick={() => addVariant(variantPickerProduct, variant)} className="min-h-16 rounded-xl border border-slate-200 p-3 text-right transition-colors motion-reduce:transition-none hover:border-[#0F766E] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 dark:border-slate-700">
                <span className="block font-bold">{variantDisplayLabel(variant) || 'خيار المنتج'}</span>
                <span className="mt-1 block text-xs leading-6 text-slate-600 dark:text-slate-300">المتاح: {variant.quantity} · {formatMoney(variant.retailPrice)}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    )}
    <main className="quick-sale-page mx-auto w-full max-w-[1500px] px-3 py-5 sm:px-5 md:px-7 lg:px-8" inert={!!variantPickerProduct}>
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      <header className="premium-page-header flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-extrabold text-[#0F766E]">نقطة البيع</p>
          <h1 className="mt-1 text-2xl font-black text-[#0f2a47] dark:text-slate-100">البيع السريع</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">ابحث عن الصنف أو امسح الباركود، ثم أضفه إلى السلة.</p>
        </div>
        <div className="quick-sale-summary flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_3px_14px_rgba(15,34,56,0.04)] dark:border-slate-700 dark:bg-[#0b2035]">
          <div className="text-right">
            <p className="text-[11px] font-bold text-slate-500">أصناف السلة</p>
            <p id="quick-sale-header-line-count" className="text-lg font-black tabular-nums text-[#0f2a47] dark:text-white" aria-live="polite" aria-atomic="true">{lines.length.toLocaleString('en-US')}</p>
          </div>
          <span className="h-9 w-px bg-slate-200 dark:bg-slate-700" />
          <div className="text-right">
            <p className="text-[11px] font-bold text-slate-500">الإجمالي الحالي</p>
            <p className="text-lg font-black tabular-nums text-[#0F766E]">{formatMoney(total)}</p>
          </div>
        </div>
      </header>
      <div className="mt-5 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_390px] xl:gap-5">
        <section>
          {lines.length > 0 && (
            <button type="button" className="ui-button ui-button-secondary mb-3 w-full lg:hidden" onClick={() => { const cart = document.getElementById('quick-sale-cart'); cart?.scrollIntoView({ block: 'start' }); cart?.focus({ preventScroll: true }) }}>
              مراجعة السلة · {lines.length} بند · {formatMoney(total)}
            </button>
          )}
          <div className="mb-3">
            <BarcodeScanner onResult={handleBarcode} onError={(message) => setError(message)} />
            {error && <p className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{error}</p>}
            {error.startsWith('الباركود غير معروف') && (
              <button type="button" className="mt-2 min-h-11 rounded-xl border border-amber-300 px-3 text-amber-900" onClick={() => navigate('/products')}>
                إضافة هذا الباركود كمنتج
              </button>
            )}
          </div>
          <div className="flex items-center gap-2"><input id="pos-product-search" className="quick-sale-search min-h-[58px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-4 text-sm shadow-[0_2px_8px_rgba(15,34,56,0.035)] outline-none transition placeholder:text-slate-400 focus:border-[#0F766E] focus:ring-4 focus:ring-teal-500/10 dark:border-slate-700 dark:bg-[#0b2035] dark:text-white" placeholder="بحث عن منتج أو باركود..." aria-label="بحث المنتجات بالاسم أو الباركود" aria-controls="pos-product-results" aria-describedby="pos-product-count" value={search} onChange={(event) => { setSearch(event.target.value); setVisibleProductCount(24) }} />{search && <button type="button" className="min-h-[48px] shrink-0 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-600 dark:border-slate-700 dark:bg-[#102a40] dark:text-slate-200" onClick={() => { setSearch(""); setVisibleProductCount(24) }} aria-label="مسح البحث">مسح</button>}</div>
          <div className="mb-3 mt-4 flex items-center justify-between gap-2 px-1">
            <p className="text-sm font-bold text-slate-700">{search.trim() ? 'نتائج البحث' : 'منتجات المحل'} <span id="pos-product-count" className="font-normal text-slate-500" aria-live="polite" aria-atomic="true">({filtered.length})</span></p>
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
          <div id="pos-product-results" className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {filtered.slice(0, visibleProductCount).map((product) => (
              <article key={product.id} className="quick-sale-product-card group relative rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[0_2px_10px_rgba(15,34,56,0.035)] transition hover:-translate-y-0.5 hover:border-[#6D5CE8]/55 hover:shadow-md dark:border-slate-700 dark:bg-[#0b2035]">
                <button type="button" className="absolute left-2 top-2 grid size-8 place-items-center rounded-lg text-lg text-amber-500 transition hover:bg-amber-50" aria-label={favorites.includes(product.id) ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'} aria-pressed={favorites.includes(product.id)} onClick={() => toggleFavorite(product.id)}>{favorites.includes(product.id) ? '★' : '☆'}</button>
                <button type="button" aria-label={`إضافة ${product.name} إلى السلة`} className="min-h-24 w-full rounded-xl px-1 pt-2 text-right focus-visible:outline-offset-4" onClick={() => addProduct(product)}>
                  <span className="block min-h-10 pl-7 text-sm font-extrabold leading-6 text-[#0f2238] dark:text-slate-100">{product.name}</span>
                  <span className="mt-2 block text-base font-black tabular-nums text-[#0F766E]">{formatMoney(product.retailPrice)}</span>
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

        <aside id="quick-sale-cart" tabIndex={-1} className="quick-sale-cart scroll-mt-24 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_8px_28px_rgba(15,34,56,0.055)] lg:sticky lg:top-24 lg:self-start dark:border-slate-700 dark:bg-[#0b2035]">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-black text-[#0f2a47] dark:text-white">سلة البيع</h2>
            <span className="rounded-lg bg-teal-50 px-3 py-1.5 text-xs font-extrabold text-[#115E59] dark:bg-teal-300/10 dark:text-teal-200">{lines.length} أصناف</span>
          </div>
          {lines.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/80 py-9 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-white/[0.03] dark:text-slate-400">السلة فارغة</p>
          ) : (
            <div className="mt-3 space-y-3">
              {lines.map((line, index) => (
                <div key={`${line.product.id}:${line.variantId ?? 'base'}:${line.unit}`} className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3 dark:border-slate-700 dark:bg-white/[0.02]">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words text-sm font-extrabold text-slate-900 dark:text-slate-100">{line.product.name}{line.variantLabel ? <span className="mt-1 block text-xs font-bold text-teal-700">{line.variantLabel}</span> : null}{!line.variantId && line.product.attributes && Object.keys(line.product.attributes).length > 0 ? <span className="mt-1 block text-[10px] font-medium text-slate-500">{formatAttributeEntries(line.product.attributes).join(' · ')}</span> : null}</span>
                    <button type="button" className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-300/10" onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}>حذف</button>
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
              <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs leading-6 dark:border-slate-700 dark:bg-white/5" aria-live="polite">
                <p className="font-bold">{cashPaid !== '' || creditPaid !== '' ? 'توزيع دفع يدوي — راجع المبالغ' : 'دفع نقدي بالكامل'}</p>
                {(cashPaid !== '' || creditPaid !== '') && <p>نقداً: {cashPaid || '0'} · آجل: {creditPaid || '0'} ر.ي</p>}
                {discount !== '' && discount !== '0' && <p>الخصم المدخل: {discount} ر.ي</p>}
                {customerId && <p>العميل: {customers.find((customer) => customer.id === customerId)?.name ?? 'راجع اختيار العميل'}</p>}
              </div>
              <details className="quick-sale-optional-options rounded-2xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-white/[0.025]">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-1 text-sm font-extrabold text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--control-focus)] dark:text-slate-100">
                  <span>خيارات إضافية <span className="text-xs font-medium text-slate-500">· خصم، عميل، بيع آجل</span></span>
                  <span className="quick-sale-details-chevron text-lg text-slate-400" aria-hidden="true">⌄</span>
                </summary>
                <div className="mt-3 space-y-3 border-t border-slate-200 pt-3 dark:border-slate-700">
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
                  <p className="mt-2 text-[11px] leading-5 text-slate-500 dark:text-slate-400">اترك حقلي الدفع فارغين لتسجيل المبلغ نقداً بالكامل. وللبيع الآجل، وزّع المبلغ بين النقدي والآجل؛ ويجب أن يساوي مجموعهما المبلغ المطلوب، مع اختيار العميل.</p>
                </div>
  
                </div>
              </details>
              <div className="quick-sale-total rounded-2xl border border-teal-200 bg-teal-50/70 p-4 dark:border-teal-300/10 dark:bg-teal-300/[0.06]">
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">المبلغ المطلوب</p>
                <p className="mt-1 text-2xl font-black tabular-nums text-[#0f2a47] dark:text-white">{formatMoney(total)}</p>
              </div>
              {error && <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
              <button type="button" disabled={saving} aria-busy={saving} className="quick-sale-checkout ui-button ui-button-primary min-h-[54px] w-full" onClick={checkout}>{saving && <span className="ui-button-spinner" aria-hidden="true" />}{saving ? 'جارٍ إتمام البيع…' : 'إتمام البيع وحفظ الفاتورة'}</button>
            </div>
          )}

          {success && (
            <div className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm" role="status">
              تم حفظ الفاتورة
              {refreshError && <div className="mt-2 text-xs text-amber-800" role="alert">{refreshError}<button type="button" className="mr-2 underline" onClick={() => void reloadAfterSale()}>إعادة تحميل البيانات</button></div>}
              <div className="mt-2 flex flex-wrap gap-3">
                <button type="button" className="underline" onClick={() => printReceipt(success)}>طباعة / حفظ PDF</button>
                <button type="button" className="underline" onClick={() => void shareReceiptPdf(success)}>مشاركة PDF</button>
                <button type="button" className="underline" onClick={() => shareReceiptWhatsApp(success)}>إرسال ملخص واتساب</button>
                <button type="button" className="underline" onClick={() => void shareReceiptPdfWhatsApp(success)}>إرسال PDF عبر واتساب</button>
              </div>
            </div>
          )}

          {recentSales.length > 0 && (
            <details className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-[#10243A]">
              <summary className="cursor-pointer font-bold text-[#16324F] dark:text-slate-100">سجل آخر {recentSales.length} فاتورة بيع</summary>
              <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
                {recentSales.map((sale) => (
                  <article key={sale.id} className="rounded-xl border border-slate-100 p-3 dark:border-slate-700">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-800 dark:text-slate-100">#{sale.id.slice(0, 8)} · {sale.dateKey}</p>
                        <p className="mt-1 text-xs text-slate-500">{sale.status === 'cancelled' ? 'ملغاة' : 'مؤكدة'} · {formatMoney(sale.total)}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="min-h-9 rounded-lg border px-3 text-xs font-bold" onClick={() => printReceipt(sale)}>إعادة الطباعة</button>
                        <button type="button" className="min-h-9 rounded-lg border px-3 text-xs font-bold" onClick={() => void shareReceiptPdf(sale)}>حفظ / مشاركة PDF</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </details>
          )}

          <details className="quick-sale-suspended-options mt-5 border-t border-slate-200 pt-4 dark:border-slate-700">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-1 text-sm font-bold text-slate-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--control-focus)] dark:text-slate-300">
              <span>السلال المعلقة {carts.length > 0 ? `· ${carts.length}` : ''}</span>
              <span className="quick-sale-details-chevron text-lg text-slate-400" aria-hidden="true">⌄</span>
            </summary>
            <div className="mt-3 space-y-2">
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">اسم السلة
                <input className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-600 dark:bg-[#102a40] dark:text-slate-100" placeholder="مثلاً: العميل المنتظر" value={suspendedName} onChange={(event) => setSuspendedName(event.target.value)} />
              </label>
              <button type="button" disabled={lines.length === 0} className="min-h-11 w-full rounded-xl border border-slate-200 bg-white font-bold text-[#0f2a47] transition hover:border-[#0f2a47] disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-transparent dark:text-slate-200" onClick={suspendCart}>تعليق السلة للعودة إليها لاحقاً</button>
              {carts.map((cart) => (
                <button type="button" key={cart.id} className="block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-right text-sm font-semibold text-slate-700 transition hover:border-[#0F766E] dark:border-slate-700 dark:bg-[#102a40] dark:text-slate-200" onClick={() => void restoreCart(cart)}>
                  {cart.name} · {cart.lines.length} أصناف
                </button>
              ))}
            </div>
          </details>
        </aside>
      </div>
    </main>
    </>
  )
}
