import { SectionJump } from '../../components/SectionJump'
import { useSaleLayout, useProductPageSize } from '../../components/saleLayoutPreference'
import { escapeHtml } from '../../components/escapeHtml'
import { useScopedFlag } from '../../components/useScopedFlag'
import { activityPresentation } from '../../components/activityPresentation'
import { canOpenWorkspaceRoute } from '../../domain/workspacePermissions'
import { DepthIcon } from '../../components/ui'
import { Plus, Search, ShoppingBasket, ShoppingCart, Star, Wallet } from 'lucide-react'
import { useDialogFocus } from '../../components/useDialogFocus'
import { recentByDate } from './recentByDate'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { db } from '../../data/db'
import { acknowledgeCompletedOperationIntent, discardPendingOperationIntent, executeWithOperationIntent, listPendingOperationIntents } from '../../data/operationIntents'
import type { OperationIntentRecord } from '../../data/db'
import { PendingOperationIntents } from '../../components/PendingOperationIntents'
import { createSale } from '../../domain/operations'
import { createCustomer } from '../../domain/contacts'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import type { Customer, Product, ProductVariant, Sale, SaleQuantityUnit, Store, SuspendedCart } from '../../domain/types'
import { cartGrossSubtotal, cartSubtotal, estimateCartCost, percentageDiscount, savedSaleProfit, unitQuantity, type CartLine } from './cart'
import { BarcodeScanner } from '../barcode/BarcodeScanner'
import { createProductBarcodeLookup, createVariantBarcodeLookup } from './barcodeLookup'
import { createPosProductSearch } from './posSearch'
import { normalizeYemenPhone } from '../../domain/phone'
import { createArabicReceiptPdf, sharePdfViaSystem, sharePdfViaWhatsApp } from '../../domain/pdfShare'
import { buildReceiptPrintCss, getPrintPreferences, receiptFooter, defaultReceiptFooter, receiptContactLines, receiptLogo } from '../../domain/printPreferences'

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

const ProductCard = memo(function ProductCard({ product, favorite, disabled, toggleFavorite, addProduct }: {
  product: Product
  favorite: boolean
  disabled: boolean
  toggleFavorite: (productId: string) => void
  addProduct: (product: Product) => void
}) {
  return (
    <article className="quick-sale-product-card group relative min-w-0 border p-3">
      <button type="button" className="sale-favorite" aria-label={favorite ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'} aria-pressed={favorite} onClick={() => toggleFavorite(product.id)}><Star aria-hidden="true" size={20} fill={favorite ? 'currentColor' : 'none'} /></button>
      <button type="button" aria-label={`إضافة ${product.name} إلى السلة`} className="quick-sale-add-product min-h-24 w-full rounded-xl px-1 pt-2 text-start focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--control-focus)]" disabled={disabled} onClick={() => addProduct(product)}>
        <span className="mt-3 block text-sm font-extrabold leading-6 text-[var(--ds-ink)]">{product.name}</span>
        <span className="sale-price">{formatMoney(product.retailPrice)} <Plus size={18} aria-hidden="true" /></span>
        {product.attributes && Object.keys(product.attributes).length > 0 && <span className="mt-1 block line-clamp-2 text-xs leading-5 text-[var(--ds-muted)]">{formatAttributeEntries(product.attributes).join(' · ')}</span>}
        <span className="mt-1 block text-xs text-[var(--ds-muted)]">المتاح: {product.quantity.toLocaleString('en-US')} {product.unit === 'gram' ? 'جرام' : 'حبة'}</span>
        {product.quantity <= product.reorderLevel && <span className="mt-2 inline-flex rounded-full bg-notice-50 px-2 py-1 text-xs font-bold text-notice-800 dark:bg-notice-950/40 dark:text-notice-200">مخزون منخفض</span>}
      </button>
    </article>
  )
})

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

export function QuickSaleScreen(props: Props) {
  return <ScopedQuickSaleScreen key={props.store.id} {...props} />
}

function ScopedQuickSaleScreen({ store }: Props) {
  const saleLayout = useSaleLayout(store.id)
  const productPageSize = useProductPageSize(store.id)
  const navigate = useNavigate()
  const creditEntry = new URLSearchParams(useLocation().search).get('payment') === 'credit'
  const [products, setProducts] = useState<Product[]>([])
  const [productVariants, setProductVariants] = useState<ProductVariant[]>([])
  const [variantPickerProduct, setVariantPickerProduct] = useState<Product | null>(null)
  const variantsByProduct = useMemo(() => {
    const grouped = new Map<string, ProductVariant[]>()
    for (const variant of productVariants) {
      if (variant.archived) continue
      const existing = grouped.get(variant.productId)
      if (existing) existing.push(variant)
      else grouped.set(variant.productId, [variant])
    }
    return grouped
  }, [productVariants])
  const pickerVariants = variantPickerProduct ? variantsByProduct.get(variantPickerProduct.id) ?? [] : []
  const variantDialogRef = useRef<HTMLDivElement>(null)
  const variantTriggerRef = useRef<HTMLElement | null>(null)
  useDialogFocus(variantPickerProduct?.id ?? null, () => variantDialogRef.current, () => setVariantPickerProduct(null), () => variantTriggerRef.current)
  const [productsLoading, setProductsLoading] = useState(true)
  const [productsLoadError, setProductsLoadError] = useState('')
  const [visiblePages, setVisiblePages] = useState(1)
  const visibleProductCount = visiblePages * productPageSize
  const [customers, setCustomers] = useState<Customer[]>([])
  const [carts, setCarts] = useState<SuspendedCart[]>([])
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState<CartLine[]>([])
  const [discount, setDiscount] = useState('0')
  const [percentInput, setPercentInput] = useState('')
  const [showPercent, setShowPercent] = useState(false)
  const [showProfit, setShowProfit] = useState(false)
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
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentMode, setPaymentMode] = useState<'cash' | 'credit' | 'split'>('cash')
  const [addingCustomer, setAddingCustomer] = useState(false)
  const [showCustomer, setShowCustomer] = useState(false)
  const [newCustomerName, setNewCustomerName] = useState('')
  const [newCustomerPhone, setNewCustomerPhone] = useState('')
  const [customerSaving, setCustomerSaving] = useState(false)
  const customerLock = useRef(false)
  const paymentDialogRef = useRef<HTMLDivElement>(null)
  const paymentTriggerRef = useRef<HTMLButtonElement>(null)
  useDialogFocus(paymentOpen ? 'payment' : null, () => paymentDialogRef.current, () => {
    if (!checkoutLock.current && !customerLock.current) setPaymentOpen(false)
  }, () => paymentTriggerRef.current)
  const [pendingIntents, setPendingIntents] = useState<OperationIntentRecord[]>([])
  const hasPendingSale = pendingIntents.some(intent => intent.executionState !== 'completed')
  const [recoveryRevision, setRecoveryRevision] = useState(0)
  const recoveryScope = JSON.stringify([store.id, recoveryRevision])
  const [recoveryReady, setRecoveryReady] = useScopedFlag(recoveryScope)
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(`favorites-${store.id}`) ?? '[]')
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    let active = true
    Promise.all([
      db.products.where('storeId').equals(store.id).toArray().then(rows => rows.filter(item => !item.archived)),
      db.customers.where('storeId').equals(store.id).toArray(),
      db.suspendedCarts.where('storeId').equals(store.id).reverse().sortBy('suspendedAt'),
      db.productVariants.where('storeId').equals(store.id).toArray().then(rows => rows.filter(item => !item.archived)),
      db.sales.where('storeId').equals(store.id).toArray().catch((): Sale[] => []),
    ]).then(([nextProducts, nextCustomers, nextCarts, nextVariants, nextSales]) => {
      if (!active) return
      setProducts(nextProducts)
      setCustomers(nextCustomers)
      setCarts(nextCarts)
      setProductVariants(nextVariants)
      setRecentSales(recentByDate(nextSales, item => item.sourceType !== 'restaurant'))
    }).catch((caught: unknown) => {
      if (active) setProductsLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل بيانات البيع')
    }).finally(() => {
      if (active) setProductsLoading(false)
    })
    return () => { active = false }
  }, [store.id])

  useEffect(() => {
    let active = true
    async function restorePendingSale() {
      const pending = await listPendingOperationIntents(store.id, 'sale')
      if (!active) return
      setPendingIntents(pending)
      const latest = pending.filter((intent) => intent.executionState !== 'completed').at(-1)
      if (!latest) return true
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
        return false
      }
      setLines(restored)
      setDiscount(String(command.discount ?? 0))
      setCustomerId(command.customerId ?? '')
      setCashPaid(String(command.cashPaid ?? 0))
      setCreditPaid(String(command.creditPaid ?? 0))
      setPaymentMode('split')
      setAddingCustomer(false)
      setError('تمت استعادة مسودة بيع غير مكتملة. راجعها ثم أعد المحاولة أو تجاهلها.')
      return true
    }
    void restorePendingSale().then((ready) => { if (active) setRecoveryReady(ready === true) }).catch((caught) => {
      if (active) setError(caught instanceof Error ? caught.message : 'تعذرت استعادة مسودة البيع')
    })
    return () => { active = false }
  }, [store.id, recoveryRevision, setRecoveryReady])

  async function acknowledgeCompleted(intent: OperationIntentRecord) {
    if (checkoutLock.current) throw new Error('توجد عملية قيد الحفظ')
    await acknowledgeCompletedOperationIntent(intent.id)
    const remaining = await listPendingOperationIntents(store.id, 'sale')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
  }

  async function discardPending(intent: OperationIntentRecord) {
    if (checkoutLock.current) throw new Error('توجد عملية قيد الحفظ')
    await discardPendingOperationIntent(intent.id)
    const remaining = await listPendingOperationIntents(store.id, 'sale')
    setPendingIntents(remaining)
    if (remaining.length > 0) setRecoveryRevision((value) => value + 1)
    else {
      setLines([])
      setDiscount('0')
      setShowPercent(false)
      setPercentInput('')
      setCustomerId('')
      setCashPaid('')
      setCreditPaid('')
      setPaymentMode('cash')
      setError('')
      setRecoveryReady(true)
    }
  }

  const productById = useMemo(() => new Map(products.map(item => [item.id, item])), [products])
  const lookupBarcode = useMemo(() => createProductBarcodeLookup(products), [products])
  const lookupVariantBarcode = useMemo(() => createVariantBarcodeLookup(productVariants), [productVariants])
  const searchCatalog = useMemo(() => createPosProductSearch(products), [products])
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const matches = useMemo(() => searchCatalog(search), [searchCatalog, search])

  const parsedDiscount = (() => {
    try { return parseIntegerAmount(discount || '0') } catch { return null }
  })()
  const discountValue = parsedDiscount ?? 0
  const subtotal = useMemo(() => cartGrossSubtotal(lines), [lines])
  const discountValid = parsedDiscount !== null && Number.isSafeInteger(subtotal) && discountValue >= 0 && discountValue <= subtotal
  const total = useMemo(() => cartSubtotal(lines, discountValue), [lines, discountValue])
  const canViewProfit = store.role === 'owner' && canOpenWorkspaceRoute(store.role, '/reports')
  const estimatedCost = useMemo(() => canViewProfit && showProfit
    ? estimateCartCost(lines, products, productVariants) : null,
  [canViewProfit, showProfit, lines, products, productVariants])

  function changeDiscount(value: string) {
    if (hasPendingSale || checkoutLock.current || customerLock.current || !recoveryReady) return
    setDiscount(value)
    setError('')
    // Existing split amounts are retained for explicit review, never silently redistributed.
    if (paymentMode === 'credit' && (creditEntry || cashPaid !== '' || creditPaid !== '')) {
      try { setCreditPaid(String(cartSubtotal(lines, parseIntegerAmount(value || '0')))) } catch { /* checkout validates */ }
    }
  }

  function applyPercentageDiscount() {
    if (hasPendingSale || checkoutLock.current || customerLock.current || !recoveryReady) return
    try {
      changeDiscount(String(percentageDiscount(subtotal, percentInput)))
      setShowPercent(false)
      setPercentInput('')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'نسبة الخصم غير صالحة') }
  }

  const favoriteIds = useMemo(() => new Set(favorites), [favorites])
  const filtered = useMemo(() => onlyFavorites ? matches.filter(item => favoriteIds.has(item.id)) : matches,
    [matches, favoriteIds, onlyFavorites])
  const toggleFavorite = useCallback((productId: string) => {
    const next = favoriteIds.has(productId)
      ? favorites.filter(id => id !== productId)
      : [...favorites, productId]
    setFavorites(next)
    try {
      localStorage.setItem(`favorites-${store.id}`, JSON.stringify(next))
    } catch {
      setError('تعذّر حفظ المفضلة على الجهاز. ستبقى متاحة في هذه الجلسة فقط.')
    }
  }, [favoriteIds, favorites, store.id])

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
    if ((variantsByProduct.get(product.id)?.length ?? 0) > 0) {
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
  }, [variantsByProduct])

  function updateLine(index: number, patch: Partial<CartLine>) {
    if (hasPendingSale || checkoutLock.current) return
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
    if (paymentOpen || checkoutLock.current || customerLock.current || hasPendingSale) return
    const code = value.trim()
    const variantMatches = lookupVariantBarcode(code)
    const matches = lookupBarcode(code)
    if (variantMatches.length + matches.length > 1) {
      setError('الباركود مرتبط بأكثر من صنف أو وحدة بيع؛ راجع بيانات المنتج قبل البيع')
      return
    }
    if (variantMatches.length === 1) {
      const variant = variantMatches[0]
      const product = productById.get(variant.productId)
      if (product && !product.archived) { addVariant(product, variant); setError(''); return }
    }
    const match = matches[0]
    if (!match) {
      setError(`الباركود غير معروف: ${value}`)
      return
    }
    addProduct(match.product, match.unit)
    setError('')
  }, [productById, lookupBarcode, lookupVariantBarcode, addProduct, addVariant, paymentOpen, hasPendingSale])

  async function suspendCart() {
    if (lines.length === 0 || hasPendingSale || checkoutLock.current) return
    if (!discountValid) { setError('صحح الخصم قبل تعليق السلة'); return }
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
    setShowPercent(false)
    setPercentInput('')
    setCustomerId('')
    setCashPaid('')
    setCreditPaid('')
    setSuspendedName('')
  }

  async function restoreCart(cart: SuspendedCart) {
    if (hasPendingSale || checkoutLock.current) return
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
      setCashPaid('')
      setCreditPaid('')
      setCarts((current) => current.filter((item) => item.id !== cart.id))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر استعادة السلة المعلقة؛ احتفظنا بها للمراجعة.')
    }
  }


  async function reloadAfterSale() {
    setRefreshError('')
    try {
      const [updatedProducts, updatedCustomers, updatedVariants, remainingIntents, updatedSales] = await Promise.all([
        db.products.where('storeId').equals(store.id).toArray().then(rows => rows.filter(item => !item.archived)),
        db.customers.where('storeId').equals(store.id).toArray(),
        db.productVariants.where('storeId').equals(store.id).toArray().then(rows => rows.filter(item => !item.archived)),
        listPendingOperationIntents(store.id, 'sale'),
        db.sales.where('storeId').equals(store.id).toArray().catch((): Sale[] => []),
      ])
      setProducts(updatedProducts)
      setCustomers(updatedCustomers)
      setProductVariants(updatedVariants)
      setPendingIntents(remainingIntents)
      setRecentSales(recentByDate(updatedSales, item => item.sourceType !== 'restaurant'))
      if (remainingIntents.length > 0) setRecoveryRevision((value) => value + 1)
    } catch {
      setRefreshError('تم حفظ البيع بنجاح، لكن تعذر تحديث بيانات الشاشة. لم يتكرر البيع؛ أعد تحميل البيانات للمراجعة.')
    }
  }

  function openPayment() {
    if (checkoutLock.current || customerLock.current || !recoveryReady || lines.length === 0) return
    if (!discountValid) { setError('الخصم يجب أن يكون مبلغاً صحيحاً من صفر إلى إجمالي الفاتورة'); return }
    setError('')
    setAddingCustomer(false)
    setShowCustomer(Boolean(customerId))
    if (hasPendingSale) {
      setPaymentMode('split')
    } else if (cashPaid !== '' || creditPaid !== '') {
      setPaymentMode(Number(creditPaid) > 0 && Number(cashPaid) === 0 && Number(creditPaid) === total ? 'credit' : 'split')
    } else if (creditEntry) {
      setPaymentMode('credit')
      setCashPaid('0'); setCreditPaid(String(total))
    } else setPaymentMode('cash')
    setPaymentOpen(true)
  }

  function choosePayment(mode: 'cash' | 'credit' | 'split') {
    if (checkoutLock.current || customerLock.current || hasPendingSale) return
    setPaymentMode(mode)
    setError('')
    setAddingCustomer(false)
    if (mode === 'cash') { setCashPaid(''); setCreditPaid('') }
    else if (mode === 'credit') { setCashPaid('0'); setCreditPaid(String(total)) }
  }

  async function addPaymentCustomer() {
    if (customerLock.current || checkoutLock.current || hasPendingSale || !recoveryReady || !canOpenWorkspaceRoute(store.role, '/debts')) return
    customerLock.current = true
    setCustomerSaving(true)
    setError('')
    try {
      const customer = await createCustomer({ storeId: store.id, name: newCustomerName, phone: newCustomerPhone })
      setCustomers(current => [...current, customer])
      setCustomerId(customer.id)
      setNewCustomerName(''); setNewCustomerPhone(''); setAddingCustomer(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إضافة العميل')
    } finally {
      customerLock.current = false
      setCustomerSaving(false)
    }
  }

  async function checkout() {
    if (checkoutLock.current || customerLock.current || productsLoading || productsLoadError || refreshError || !recoveryReady) return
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
      if (!discountValid) throw new Error('الخصم يجب أن يكون مبلغاً صحيحاً من صفر إلى إجمالي الفاتورة')
      const hasExplicitSplit = paymentMode === 'split' || cashPaid !== '' || creditPaid !== ''
      const cash = hasExplicitSplit
        ? (cashPaid ? parseIntegerAmount(cashPaid) : 0)
        : total
      const credit = hasExplicitSplit
        ? (creditPaid ? parseIntegerAmount(creditPaid) : 0)
        : 0
      if (cash < 0 || credit < 0) throw new Error('قيمة الدفع لا يمكن أن تكون سالبة')
      if (!Number.isSafeInteger(cash + credit) || cash + credit !== total) throw new Error('يجب أن يساوي مجموع النقد والآجل صافي الفاتورة.')
      if (credit > 0 && !customerId) throw new Error('اختر العميل قبل تسجيل أي مبلغ آجل.')
      if (creditEntry && (credit <= 0 || !customerId)) throw new Error('للبيع الآجل اختر العميل وأدخل مبلغاً آجلاً أكبر من صفر. للمتابعة نقداً افتح البيع العادي.')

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
        { requireOriginalPending: true },
      )
      setSuccess(sale)
      setPaymentOpen(false)
      setLines([])
      setDiscount('0')
      setShowPercent(false)
      setPercentInput('')
      setCustomerId('')
      setCashPaid('')
      setCreditPaid('')
      setPaymentMode('cash')
      await reloadAfterSale()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تنفيذ البيع')
      setRecoveryReady(false); setRecoveryRevision(value => value + 1)
    } finally {
      checkoutLock.current = false
      setSaving(false)
    }
  }


  function printReceipt(sale: Sale) {
    const win = window.open('', '_blank', 'width=420,height=720')
    if (!win) { setError('المتصفح منع فتح نافذة الطباعة'); return }
    const preferences = getPrintPreferences(store.id)
    const printCss = buildReceiptPrintCss(preferences)
    const footer = receiptFooter(preferences, defaultReceiptFooter(store.activity))
    const receiptTitle = sale.status === 'cancelled' ? 'فاتورة بيع ملغاة' : 'فاتورة بيع'
    const rows = sale.lines.map((line) => {
      const product = productById.get(line.productId)
      return `<tr><td>${escapeHtml(product?.name ?? line.productId)}${line.variantLabelSnapshot ? ` · ${escapeHtml(line.variantLabelSnapshot)}` : ''}</td><td>${line.enteredQuantity} ${saleUnitLabel(line.enteredUnit)}</td><td>${formatMoney(line.lineTotal)}</td></tr>`
    }).join('')
    win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${receiptTitle}</title><style>${printCss}</style></head><body>
      ${receiptLogo(preferences) ? `<img class="receipt-logo" alt="شعار المحل" src="${receiptLogo(preferences)}">` : ''}<h1>${escapeHtml(store.name)}</h1>${receiptContactLines(preferences).map(line=>`<p class="muted">${escapeHtml(line)}</p>`).join('')}<p class="muted">${receiptTitle} · رقم ${escapeHtml(sale.id.slice(0, 8))}</p><p class="muted">التاريخ: ${escapeHtml(sale.dateKey)}</p>
      ${sale.status === 'cancelled' ? '<p class="cancelled">هذه الفاتورة ملغاة ولا تمثل عملية بيع سارية.</p>' : ''}
      <table><thead><tr><th>الصنف</th><th>الكمية</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="totals"><div class="line"><span>الإجمالي قبل الخصم</span><strong>${formatMoney(sale.subtotal)}</strong></div><div class="line"><span>الخصم</span><strong>${formatMoney(sale.discount)}</strong></div><div class="line grand"><span>الصافي</span><strong>${formatMoney(sale.total)}</strong></div><div class="line"><span>المدفوع نقداً</span><strong>${formatMoney(sale.cashPaid)}</strong></div><div class="line"><span>المتبقي على الحساب</span><strong>${formatMoney(sale.creditPaid)}</strong></div></div>
      ${footer ? `<p class="muted receipt-custom-footer">${escapeHtml(footer)}</p>` : ''}<div class="actions"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
    </body></html>`)
    win.document.close()
  }

  function createSaleReceiptPdf(sale: Sale): Promise<File> {
    const preferences = getPrintPreferences(store.id)
    const rows = sale.lines.map((line) => {
      const product = productById.get(line.productId)
      return { label: product?.name ?? 'صنف', detail: `${line.enteredQuantity} ${saleUnitLabel(line.enteredUnit)}`, amount: formatMoney(line.lineTotal) }
    })
    return createArabicReceiptPdf({
      storeName: store.name, title: sale.status === 'cancelled' ? 'فاتورة بيع ملغاة' : 'فاتورة بيع', reference: sale.id.slice(0, 8), date: sale.dateKey, rows,
      receiptContact: receiptContactLines(preferences), receiptFooter: receiptFooter(preferences,''),
      totals: [
        { label: 'الإجمالي قبل الخصم', value: formatMoney(sale.subtotal) },
        { label: 'الخصم', value: formatMoney(sale.discount) },
        { label: 'الصافي', value: formatMoney(sale.total), emphasis: true },
        { label: 'المدفوع نقداً', value: formatMoney(sale.cashPaid) },
        { label: 'المتبقي على الحساب', value: formatMoney(sale.creditPaid), emphasis: true },
        ...(sale.status === 'cancelled' ? [{ label: 'الحالة', value: 'ملغاة' }] : []),
      ],
    }, `فاتورة-${sale.id.slice(0, 8)}.pdf`, receiptLogo(preferences))
  }

  async function shareReceiptPdfWhatsApp(sale: Sale) {
    const customer = customers.find((item) => item.id === sale.customerId)
    const phone = customer?.phone ? normalizeYemenPhone(customer.phone) : null
    if (!customer || !phone) { setError('لإرسال الفاتورة PDF عبر واتساب، اربط الفاتورة بعميل لديه رقم هاتف صحيح.'); return }
    const message = `السلام عليكم ${customer.name}، نرسل لكم فاتورة البيع من ${store.name}. شكراً لتعاملكم معنا.`
    try {
      const file = await createSaleReceiptPdf(sale)
      const result = await sharePdfViaWhatsApp(file, phone, message)
      setError(result === 'downloaded' ? 'تم تنزيل ملف PDF وفتح محادثة واتساب. أرفق الملف الذي تم تنزيله لإكمال الإرسال.' : 'تم تنزيل ملف PDF، لكن المتصفح منع فتح واتساب. افتح محادثة العميل وأرفق الملف يدوياً.')
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError(caught instanceof Error ? caught.message : 'تعذر تجهيز مشاركة PDF عبر واتساب')
    }
  }

  async function shareReceiptPdf(sale: Sale) {
    try {
      const result = await sharePdfViaSystem(await createSaleReceiptPdf(sale), sale.status === 'cancelled' ? 'فاتورة بيع ملغاة' : 'فاتورة بيع', `فاتورة بيع من ${store.name} · رقم ${sale.id.slice(0, 8)} · ${formatMoney(sale.total)}`)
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
      const product = productById.get(line.productId)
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
      <div ref={variantDialogRef} tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="quick-sale-variant-title" aria-describedby="quick-sale-variant-description">
        <section className="quick-sale-variant-dialog ui-dialog flex !max-w-lg flex-col !overflow-hidden p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p id="quick-sale-variant-description" className="text-xs font-bold text-[var(--ds-muted)]">اختر الخيار المطلوب</p><h2 id="quick-sale-variant-title" className="break-words text-lg font-black text-ds-ink dark:text-white">{variantPickerProduct.name}</h2></div><button type="button" className="ui-button ui-button-secondary shrink-0 text-sm" onClick={() => setVariantPickerProduct(null)}>إغلاق</button></div>
          <div className="mt-4 grid min-h-0 grid-cols-1 gap-2 overflow-y-auto overscroll-contain p-1 sm:grid-cols-2">
            {pickerVariants.length === 0 && <p role="status" className="col-span-full rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600 dark:border-slate-600 dark:text-slate-300">لا توجد خيارات نشطة لهذا المنتج حالياً. أغلق النافذة واختر منتجاً آخر.</p>}
            {pickerVariants.map((variant) => (
              <button key={variant.id} type="button" onClick={() => addVariant(variantPickerProduct, variant)} className="ui-button ui-button-secondary !min-h-16 !flex-col !items-start !gap-1 !p-3 !text-start">
                <span className="block font-bold">{variantDisplayLabel(variant) || 'خيار المنتج'}</span>
                <span className="block text-xs leading-6 text-[var(--ds-muted)]">المتاح: {variant.quantity} · {formatMoney(variant.retailPrice)}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    )}
    {paymentOpen && (
      <div dir="rtl" ref={paymentDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="pos-payment-title" className="pos-checkout-sheet fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-3">
        <section className="ui-dialog w-full !max-w-md rounded-2xl bg-[var(--ds-surface)] p-4">
          <div className="flex items-center justify-between gap-2">
            <div><h2 id="pos-payment-title" className="font-black text-ds-ink">إتمام البيع</h2><p className="text-2xl font-black tabular-nums text-ds-action">{formatMoney(total)}</p></div>
            <button type="button" disabled={saving || customerSaving} className="ui-button ui-button-secondary" onClick={() => setPaymentOpen(false)}>رجوع</button>
          </div>
          {hasPendingSale && <p role="status" className="mt-2 text-xs font-bold text-[var(--ds-ink)]">مسودة مستعادة: أعد المحاولة بالمبالغ والعميل الأصليين، أو ارجع لمراجعة المسودة.</p>}
          <fieldset disabled={saving || customerSaving || hasPendingSale || !recoveryReady} className="mt-3 min-w-0 space-y-3">
            <div className="grid grid-cols-3 gap-2" aria-label="طريقة الدفع">
              {([['cash', 'نقداً'], ['credit', 'آجل'], ['split', 'نقد وآجل']] as const).map(([mode, label]) => (
                <button type="button" key={mode} aria-pressed={paymentMode === mode} disabled={creditEntry && mode === 'cash'} className={`ui-button !px-1 text-xs ${paymentMode === mode ? 'ui-button-primary' : 'ui-button-secondary'}`} onClick={() => choosePayment(mode)}>{label}</button>
              ))}
            </div>
            <div className="pos-payment-recap"><span>قبل الخصم <bdi>{formatMoney(subtotal)}</bdi></span><span>الخصم <bdi>{formatMoney(discountValue)}</bdi></span></div>
            {paymentMode === 'split' && <div className="grid grid-cols-2 gap-2">
              <label className="text-xs">نقداً · ر.ي<input inputMode="numeric" className="ui-field mt-1" value={cashPaid} onChange={(event) => setCashPaid(event.target.value)} /></label>
              <label className="text-xs">آجل · ر.ي<input inputMode="numeric" className="ui-field mt-1" value={creditPaid} onChange={(event) => setCreditPaid(event.target.value)} /></label>
            </div>}
            {(paymentMode !== 'cash' || customerId || addingCustomer || showCustomer) ? <div className="space-y-2">
              <label className="block text-xs font-bold">العميل<select className="ui-field mt-1" value={customerId} onChange={(event) => setCustomerId(event.target.value)}><option value="">اختر العميل</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
              {canOpenWorkspaceRoute(store.role, '/debts') && (addingCustomer ? <div className="space-y-2">
                <input aria-label="اسم العميل" placeholder="اسم العميل" className="ui-field" value={newCustomerName} onChange={(event) => setNewCustomerName(event.target.value)} />
                <input aria-label="رقم الهاتف" placeholder="الهاتف (اختياري)" type="tel" className="ui-field" value={newCustomerPhone} onChange={(event) => setNewCustomerPhone(event.target.value)} />
                <div className="grid grid-cols-2 gap-2"><button type="button" className="ui-button ui-button-primary text-xs" disabled={!newCustomerName.trim()} onClick={() => void addPaymentCustomer()}>حفظ العميل</button><button type="button" className="ui-button ui-button-secondary text-xs" onClick={() => setAddingCustomer(false)}>إلغاء</button></div>
              </div> : <button type="button" className="ui-button ui-button-secondary w-full text-xs" onClick={() => setAddingCustomer(true)}>+ إضافة عميل</button>)}
            </div> : <button type="button" className="ui-button ui-button-secondary w-full text-xs" onClick={() => setShowCustomer(true)} disabled={!canOpenWorkspaceRoute(store.role, '/debts')}>اختيار عميل (اختياري)</button>}
          </fieldset>
          {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
          <button type="button" disabled={saving || customerSaving || addingCustomer || !recoveryReady || productsLoading || Boolean(productsLoadError) || Boolean(refreshError) || (paymentMode === 'credit' && !customerId)} aria-busy={saving} className="ui-button ui-button-primary mt-3 w-full" onClick={() => void checkout()}>{saving ? 'جارٍ إتمام البيع…' : 'إتمام البيع وحفظ الفاتورة'}</button>
        </section>
      </div>
    )}
    <main dir="rtl" className="quick-sale-page mx-auto w-full max-w-[1500px] px-3 py-5 sm:px-5 md:px-7 lg:px-8" inert={!!variantPickerProduct || paymentOpen}>
      <PendingOperationIntents intents={pendingIntents} onDiscard={discardPending} onAcknowledge={acknowledgeCompleted} />
      {!recoveryReady && <button type="button" disabled={saving} onClick={() => setRecoveryRevision(value => value + 1)} className="ui-button ui-button-secondary">إعادة التحقق من المسودات</button>}
      <header data-market="sale" className="premium-page-header flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3"><DepthIcon icon={ShoppingCart} kind="sale" size="feature" /><div className="min-w-0">
          <p className="text-xs font-extrabold text-ds-action">نقطة البيع</p>
          <h1 className="mt-1 text-2xl font-black text-ds-ink dark:text-slate-100">{creditEntry ? 'تسجيل بيع آجل' : 'البيع السريع'}</h1>
          {!creditEntry && <details className="market-tip"><summary>طريقة البيع</summary><p>{activityPresentation[store.activity].saleHint}</p></details>}
          {creditEntry && <p className="mt-1 text-sm">أضف الأصناف، ثم اختر العميل وحدد النقد والآجل في خيارات الدفع.</p>}
          {creditEntry && <button type="button" className="ui-button ui-button-secondary mt-2 text-xs" onClick={() => navigate('/pos', { replace: true })}>الانتقال إلى البيع العادي</button>}
        </div></div>
        <SectionJump target="quick-sale-cart" className="quick-sale-summary flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_3px_14px_rgba(15,34,56,0.04)] dark:border-slate-700 dark:bg-ds-surface">
          <div className="text-start">
            <p className="text-[11px] font-bold text-slate-500">أصناف السلة</p>
            <p id="quick-sale-header-line-count" className="text-lg font-black tabular-nums text-ds-ink dark:text-white" aria-live="polite" aria-atomic="true">{lines.length.toLocaleString('en-US')}</p>
          </div>
          <span className="h-9 w-px bg-slate-200 dark:bg-slate-700" />
          <div className="text-start">
            <p className="text-[11px] font-bold text-slate-500">الإجمالي الحالي</p>
            <p className="text-lg font-black tabular-nums text-ds-action">{formatMoney(total)}</p>
          </div>
        </SectionJump>
      </header>
      <div className="quick-sale-toolbar mt-3">
          <div className="sale-search flex items-center gap-2"><Search size={20} aria-hidden="true" /><input id="pos-product-search" enterKeyHint="search" className="quick-sale-search ui-field !min-h-[58px] flex-1 text-sm" placeholder="بحث عن منتج أو باركود..." aria-label="بحث المنتجات بالاسم أو الباركود" aria-controls="pos-product-results" aria-describedby="pos-product-count" value={search} onChange={(event) => { setSearch(event.target.value); setVisiblePages(1) }} />{search && <button type="button" className="ui-button ui-button-secondary shrink-0" onClick={() => { setSearch(""); setVisiblePages(1) }} aria-label="مسح البحث">مسح</button>}</div>
          <div className="mb-3">
            {!paymentOpen && <BarcodeScanner label="تصوير الباركود" onResult={handleBarcode} onError={(message) => setError(message)} />}
            {error && <p className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200" role="alert">{error}</p>}
            {error.startsWith('الباركود غير معروف') && canOpenWorkspaceRoute(store.role, '/products') && (
              <button type="button" className="mt-2 min-h-11 rounded-xl border border-notice-300 px-3 text-notice-900" onClick={() => navigate('/products')}>
                فتح المنتجات لإضافة الباركود
              </button>
            )}
          </div>
      </div>
      <div className="sale-layout" data-sale-layout={saleLayout}>
        <section className="quick-sale-catalog-pane">
          {lines.length > 0 && (
            <button type="button" className="sale-review ui-button ui-button-secondary mb-3 w-full" onClick={() => { const cart = document.getElementById('quick-sale-cart'); cart?.scrollIntoView({ block: 'start' }); cart?.focus({ preventScroll: true }) }}>
              مراجعة السلة · {lines.length} بند · {formatMoney(total)}
            </button>
          )}
          <div className="mb-3 mt-4 flex items-center justify-between gap-2 px-1">
            <p className="text-sm font-bold text-slate-700">{search.trim() ? 'نتائج البحث' : 'منتجات المحل'} <span id="pos-product-count" className="font-normal text-slate-500" aria-live="polite" aria-atomic="true">({filtered.length})</span></p>
            {(favorites.length > 0 || onlyFavorites) && <button type="button" className="market-favorites"
              aria-pressed={onlyFavorites} onClick={() => { setOnlyFavorites(value => !value); setVisiblePages(1) }}>
              <Star size={16} aria-hidden="true" /> المفضلة
            </button>}
          </div>
          {productsLoading ? (
            <div className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface)] p-8 text-center text-sm text-[var(--ds-muted)]" role="status">جارٍ تحميل المنتجات...</div>
          ) : productsLoadError ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200" role="alert">{productsLoadError}</div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ds-line)] bg-[var(--ds-surface)] p-8 text-center">
              <p className="font-bold text-[var(--ds-ink)]">{onlyFavorites ? 'لا توجد أصناف مفضلة مطابقة' : search.trim() ? 'لا توجد منتجات مطابقة' : 'لا توجد منتجات في هذا المحل بعد'}</p>
              {onlyFavorites ? <button type="button" className="ui-button ui-button-secondary mt-3" onClick={() => setOnlyFavorites(false)}>عرض كل النتائج</button> : <>
              <p className="mt-2 text-sm text-[var(--ds-muted)]">{search.trim() ? 'جرّب اسماً آخر أو امسح البحث.' : 'أضف منتجاتك أولاً لتظهر هنا وتبدأ البيع.'}</p>
              {!search.trim() && canOpenWorkspaceRoute(store.role, '/products') && <button type="button" className="ui-button ui-button-primary mt-3" onClick={() => navigate('/products?create=1')}>إضافة منتج</button>}
              </>}
            </div>
          ) : (
          <>
          <div id="pos-product-results" className="mt-4 grid grid-cols-2 gap-3">
            {filtered.slice(0, visibleProductCount).map((product) => (
              <ProductCard key={product.id} product={product} favorite={favoriteIds.has(product.id)}
                disabled={hasPendingSale || saving} toggleFavorite={toggleFavorite} addProduct={addProduct} />
            ))}
          </div>
          {filtered.length > visibleProductCount && <button type="button" className="ui-button ui-button-secondary mt-3 w-full" onClick={() => setVisiblePages((count) => count + 1)}>عرض المزيد من المنتجات ({filtered.length - visibleProductCount} متبقية)</button>}
          </>
          )}
        </section>

        <aside id="quick-sale-cart" tabIndex={-1} className="quick-sale-cart min-w-0 scroll-mt-24 border p-4 lg:sticky lg:top-24 lg:self-start">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-black text-[var(--ds-ink)]"><DepthIcon icon={Wallet} kind="collect" size="metric" />الفاتورة</h2>
            <SectionJump target="pos-product-search">عودة للبحث</SectionJump>
            <span className="rounded-lg bg-[var(--control-soft)] px-3 py-1.5 text-xs font-extrabold text-[var(--control-primary)]">{lines.length} أصناف</span>
          </div>
          {lines.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-[var(--ds-line)] bg-[var(--ds-surface-soft)] py-9 text-center text-sm text-[var(--ds-muted)]"><ShoppingBasket className="mx-auto mb-2" size={28} aria-hidden="true" />السلة فارغة</p>
          ) : (
            <div className="quick-sale-lines mt-3 space-y-3">
              {lines.map((line, index) => (
                <div key={`${line.product.id}:${line.variantId ?? 'base'}:${line.unit}`} className="quick-sale-line rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words text-sm font-extrabold text-slate-900 dark:text-slate-100">{line.product.name}{line.variantLabel ? <span className="mt-1 block text-xs font-bold text-[var(--control-primary)]">{line.variantLabel}</span> : null}{!line.variantId && line.product.attributes && Object.keys(line.product.attributes).length > 0 ? <span className="mt-1 block text-[10px] font-medium text-slate-500">{formatAttributeEntries(line.product.attributes).join(' · ')}</span> : null}</span>
                    <button type="button" className="ui-button ui-button-danger shrink-0 !min-h-11 !px-2 text-xs" disabled={hasPendingSale || saving} onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}>حذف</button>
                  </div>
                  <div className="pos-line-quantity">
                    <div className="pos-quantity-stepper">
                      <button type="button" disabled={hasPendingSale || saving || line.quantity <= 1} aria-label={`تقليل كمية ${line.product.name}`} onClick={() => updateLine(index, { quantity: line.quantity - 1 })}>−</button>
                      <input type="number" min="1" disabled={hasPendingSale || saving} aria-label={`كمية ${line.product.name}`} className="ui-field text-sm" value={line.quantity} onChange={(event) => updateLine(index, { quantity: Math.max(1, Number(event.target.value) || 1) })} />
                      <button type="button" disabled={hasPendingSale || saving} aria-label={`زيادة كمية ${line.product.name}`} onClick={() => updateLine(index, { quantity: line.quantity + 1 })}>+</button>
                    </div>
                    <strong className="pos-line-sum"><bdi>{formatMoney(line.quantity * line.unitPrice)}</bdi></strong>
                  </div>
                  <details className="pos-line-edit">
                    <summary>تعديل السعر والوحدة <span><bdi>{formatMoney(line.unitPrice)}</bdi> / {saleUnitLabel(line.unit)}</span></summary>
                    <div className="quick-sale-line-fields mt-2 grid grid-cols-2 gap-2">
                    <label className="min-w-0 text-[10px] font-bold text-slate-500 dark:text-slate-400">الوحدة
                    <select disabled={Boolean(line.variantId) || hasPendingSale || saving} className="ui-field mt-1 text-xs" value={line.unit} onChange={(event) => {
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
                    <input inputMode="numeric" disabled={hasPendingSale || saving} aria-label={`سعر وحدة ${line.product.name}`} className="ui-field mt-1 text-sm" value={line.unitPrice} onChange={(event) => updateLine(index, { unitPrice: (() => { try { return parseIntegerAmount(event.target.value) } catch { return 0 } })() })} />
                    </label>
                    </div>
                  </details>
                  {line.unit === (line.product.unit === 'gram' ? 'kilogram' : 'piece') && line.unitPrice < line.product.lastKnownCost && (
                    <p className="mt-2 text-xs font-bold text-[var(--danger)]">تحذير: سعر البيع أقل من التكلفة المعروفة</p>
                  )}
                  {line.quantity * line.unitPrice === 0 && <p className="mt-1 text-xs text-[var(--warning)]">يجب التأكد من السعر والكمية</p>}
                </div>
              ))}
            </div>
          )}

          {lines.length > 0 && (
            <div className="quick-sale-paybar mt-4 space-y-3">
              {!paymentOpen && (cashPaid !== '' || creditPaid !== '' || (discount !== '' && discount !== '0') || customerId) && <div className="text-xs leading-5 text-[var(--ds-ink)]" aria-live="polite">
                {(cashPaid !== '' || creditPaid !== '') && <p>توزيع دفع يدوي — راجع المبالغ: نقداً {cashPaid || '0'} · آجل {creditPaid || '0'}</p>}
                {discount !== '' && discount !== '0' && <p>الخصم المدخل: {discount} ر.ي</p>}
                {customerId && <p>العميل: {customers.find(customer => customer.id === customerId)?.name ?? 'راجع اختيار العميل'}</p>}
              </div>}
              <div className="pos-discount-panel">
                <div className="pos-receipt-row"><span>الإجمالي قبل الخصم</span><strong><bdi>{formatMoney(subtotal)}</bdi></strong></div>
                <label className="pos-discount-field"><span>خصم للزبون · ر.ي</span><input aria-label="خصم الفاتورة بالريال" inputMode="numeric" className="ui-field" value={discount} disabled={hasPendingSale || saving || !recoveryReady} onChange={event => changeDiscount(event.target.value)} /></label>
                <button type="button" className="pos-percent-toggle" disabled={hasPendingSale || saving || !recoveryReady} aria-expanded={showPercent} onClick={() => setShowPercent(value => !value)}>خصم بالنسبة المئوية %</button>
                {showPercent && <div className="pos-percent-fields"><input inputMode="numeric" aria-label="نسبة الخصم المئوية" className="ui-field" disabled={hasPendingSale || saving || !recoveryReady} value={percentInput} onChange={event => setPercentInput(event.target.value)} placeholder="0–100" /><button type="button" className="ui-button ui-button-secondary" disabled={hasPendingSale || saving || !recoveryReady} onClick={applyPercentageDiscount}>تطبيق النسبة</button></div>}
                {!discountValid && <p role="alert" className="text-xs text-[var(--danger)]">الخصم يجب أن يكون من صفر إلى إجمالي الفاتورة.</p>}
                {canViewProfit && <details className="pos-profit-details" open={showProfit} onToggle={event => setShowProfit(event.currentTarget.open)}>
                  <summary>معاينة ربح الفاتورة (للمالك)</summary>
                  {estimatedCost !== null && discountValid ? <><div className="pos-receipt-row"><span>التكلفة المقدرة</span><bdi>{formatMoney(estimatedCost)}</bdi></div><div className="pos-receipt-row"><span>{total < estimatedCost ? 'الخسارة المقدرة' : 'الربح المقدر بعد الخصم'}</span><strong><bdi>{formatMoney(total - estimatedCost)}</bdi></strong></div><p className="text-xs text-[var(--ds-muted)]">قبل المصروفات والأجور؛ القيمة النهائية من الفاتورة المحفوظة.</p></> : <p className="text-xs text-[var(--ds-muted)]">لا تتوفر تكلفة موثوقة لجميع الأصناف أو الخصم غير صالح.</p>}
                </details>}
              </div>
              <div className="quick-sale-total min-w-0 border p-4">
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">المبلغ المطلوب</p>
                <p className="mt-1 break-words text-2xl font-black tabular-nums text-[var(--ds-ink)]">{formatMoney(total)}</p>
              </div>
              {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
              <button type="button" disabled={saving || productsLoading || Boolean(productsLoadError) || Boolean(refreshError) || !recoveryReady || lines.length === 0 || !discountValid} aria-busy={saving} ref={paymentTriggerRef} className="quick-sale-checkout ui-button ui-button-primary w-full" onClick={openPayment}>إتمام البيع</button>
            </div>
          )}

          {success && (
            <div className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" role="status">
              تم حفظ الفاتورة
              {canViewProfit && <details className="pos-profit-details"><summary>ربح الفاتورة المحفوظة (للمالك)</summary><p>{savedSaleProfit(success) === null ? 'لا تتوفر تكلفة موثوقة لجميع الأصناف.' : formatMoney(savedSaleProfit(success)!) + ' قبل المصروفات والأجور'}</p></details>}
              {refreshError && <div className="mt-2 text-xs text-notice-800 dark:text-notice-200" role="alert">{refreshError}<button type="button" className="ui-button ui-button-secondary ms-2 text-xs" onClick={() => void reloadAfterSale()}>إعادة تحميل البيانات</button></div>}
              <div className="mt-2 flex flex-wrap gap-3">
                <button type="button" className="ui-button ui-button-secondary text-xs" onClick={() => printReceipt(success)}>طباعة / حفظ PDF</button>
                <button type="button" className="ui-button ui-button-secondary text-xs" onClick={() => void shareReceiptPdf(success)}>مشاركة PDF</button>
                <button type="button" className="ui-button ui-button-secondary text-xs" onClick={() => shareReceiptWhatsApp(success)}>إرسال ملخص واتساب</button>
                <button type="button" className="ui-button ui-button-secondary text-xs" onClick={() => void shareReceiptPdfWhatsApp(success)}>إرسال PDF عبر واتساب</button>
              </div>
            </div>
          )}

          {recentSales.length > 0 && (
            <details className="mt-5 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-surface)] p-4">
              <summary className="min-h-11 cursor-pointer rounded-lg py-2 font-bold text-[var(--ds-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--control-focus)]">سجل آخر {recentSales.length} فاتورة بيع</summary>
              <div className="mt-3 max-h-80 space-y-2 overflow-y-auto overscroll-contain">
                {recentSales.map((sale) => (
                  <article key={sale.id} className="rounded-xl border border-[var(--ds-line)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-800 dark:text-slate-100">#{sale.id.slice(0, 8)} · {sale.dateKey}</p>
                        <p className="mt-1 text-xs text-[var(--ds-muted)]">{sale.status === 'cancelled' ? 'ملغاة' : 'مؤكدة'} · {formatMoney(sale.total)}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="ui-button ui-button-secondary text-xs" onClick={() => printReceipt(sale)}>إعادة الطباعة</button>
                        <button type="button" className="ui-button ui-button-secondary text-xs" onClick={() => void shareReceiptPdf(sale)}>حفظ / مشاركة PDF</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </details>
          )}

          <details className="quick-sale-suspended-options mt-5 border-t border-[var(--ds-line)] pt-4">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-1 text-sm font-bold text-slate-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--control-focus)] dark:text-slate-300">
              <span>السلال المعلقة {carts.length > 0 ? `· ${carts.length}` : ''}</span>
              <span className="quick-sale-details-chevron text-lg text-slate-400" aria-hidden="true">⌄</span>
            </summary>
            <div className="mt-3 space-y-2">
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">اسم السلة
                <input className="ui-field mt-1 text-sm" placeholder="مثلاً: العميل المنتظر" value={suspendedName} onChange={(event) => setSuspendedName(event.target.value)} />
              </label>
              <button type="button" disabled={lines.length === 0 || hasPendingSale || saving} className="ui-button ui-button-secondary w-full" onClick={suspendCart}>تعليق السلة للعودة إليها لاحقاً</button>
              {carts.map((cart) => (
                <button type="button" key={cart.id} disabled={hasPendingSale || saving} className="ui-button ui-button-secondary w-full !justify-start !text-start text-sm" onClick={() => void restoreCart(cart)}>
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
