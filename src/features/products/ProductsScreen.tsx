import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { BarcodeScanner } from '../barcode/BarcodeScanner'
import {
  archiveProduct,
  importProductCsv,
  listProducts,
  previewProductCsv,
  saveProduct,
  type CsvPreviewRow,
} from '../../domain/products'
import type { Product, ProductVariant, Store } from '../../domain/types'
import { archiveProductVariant, createProductVariant, findProductVariantByBarcode, listProductVariants, updateProductVariant } from '../../domain/productVariants'
import { calculatePerKilogramLineTotal } from '../../domain/quantity'
import { formatMoney, parseIntegerAmount } from '../../domain/money'
import { db } from '../../data/db'
import { ChoiceOrCreate } from '../../components/ChoiceOrCreate'

interface Props {
  store: Store
}

const CATEGORY_ATTRIBUTE_FIELDS: Record<string, Array<{ key: string; label: string; placeholder: string }>> = {
  'مواد غذائية وبقالة': [
    { key: 'expiryDate', label: 'تاريخ الصلاحية', placeholder: 'مثال: 2027-06-30' },
    { key: 'brand', label: 'العلامة التجارية', placeholder: 'اسم الشركة أو العلامة' },
    { key: 'countryOfOrigin', label: 'بلد المنشأ', placeholder: 'بلد التصنيع' },
  ],
  'ملابس': [
    { key: 'material', label: 'الخامة', placeholder: 'قطن، صوف، جينز...' },
    { key: 'brand', label: 'الماركة', placeholder: 'اسم الماركة' },
    { key: 'season', label: 'الموسم', placeholder: 'صيفي، شتوي...' },
  ],
  'أحذية': [
    { key: 'material', label: 'الخامة', placeholder: 'جلد، قماش، صناعي...' },
    { key: 'brand', label: 'الماركة', placeholder: 'اسم الماركة' },
    { key: 'shoeType', label: 'نوع الحذاء', placeholder: 'رياضي، رسمي، يومي...' },
  ],
  'عطور وتجميل': [
    { key: 'concentration', label: 'التركيز', placeholder: 'EDP، EDT، مركز...' },
    { key: 'scentFamily', label: 'عائلة الرائحة', placeholder: 'شرقي، زهري، خشبي...' },
    { key: 'brand', label: 'الماركة', placeholder: 'اسم الماركة' },
  ],
  'جوالات وإلكترونيات': [
    { key: 'brand', label: 'الشركة', placeholder: 'الشركة المصنعة' },
    { key: 'storage', label: 'السعة / الذاكرة', placeholder: '128GB، 256GB، 8GB RAM...' },
    { key: 'condition', label: 'الحالة', placeholder: 'جديد، مستعمل...' },
    { key: 'warrantyProvider', label: 'جهة الضمان', placeholder: 'ضمان الوكيل أو المحل' },
  ],
  'إكسسوارات': [
    { key: 'model', label: 'النوع أو الموديل', placeholder: 'مثال: سوار، ساعة، غطاء جوال' },
    { key: 'material', label: 'الخامة', placeholder: 'مثال: معدن أو جلد' },
  ],
  'أدوات منزلية': [
    { key: 'material', label: 'الخامة', placeholder: 'ستانلس، زجاج، بلاستيك...' },
    { key: 'brand', label: 'الماركة', placeholder: 'اسم الماركة' },
    { key: 'capacity', label: 'السعة', placeholder: 'مثال: 2 لتر' },
  ],
  'جملة وتوزيع': [
    { key: 'packaging', label: 'نوع التعبئة', placeholder: 'كرتون، دستة، ربطة...' },
    { key: 'unitsPerPack', label: 'عدد الوحدات في العبوة', placeholder: 'مثال: 12' },
    { key: 'minimumWholesale', label: 'أقل كمية لسعر الجملة', placeholder: 'مثال: 6' },
  ],
};
const CATEGORY_VARIANT_FIELDS: Record<string, Array<{ key: string; label: string; placeholder: string }>> = {
  'ملابس': [{ key: 'fit', label: 'قصة المقاس', placeholder: 'واسع، ضيق، عادي...' }],
  'أحذية': [{ key: 'width', label: 'عرض الحذاء', placeholder: 'عادي، عريض...' }],
  'عطور وتجميل': [
    { key: 'concentration', label: 'التركيز', placeholder: 'EDP، EDT، مركز...' },
    { key: 'scent', label: 'الرائحة / الإصدار', placeholder: 'اسم الرائحة أو الإصدار' },
  ],
  'جوالات وإلكترونيات': [
    { key: 'storage', label: 'السعة', placeholder: '128GB، 256GB...' },
    { key: 'ram', label: 'الذاكرة العشوائية', placeholder: '8GB، 12GB...' },
  ],
  'إكسسوارات': [
    { key: 'material', label: 'الخامة', placeholder: 'ستانلس، فضة، جلد...' },
    { key: 'finish', label: 'التشطيب', placeholder: 'ذهبي، مطفي، لامع...' },
  ],
  'أدوات منزلية': [{ key: 'capacity', label: 'السعة الإضافية', placeholder: 'مثال: 2 لتر' }],
  'جملة وتوزيع': [{ key: 'packaging', label: 'نوع التعبئة', placeholder: 'كرتون، دستة، ربطة...' }],
};

const defaultDraft = {
  name: '',
  barcode: '',
  unitBarcode: '',
  cartonBarcode: '',
  category: '',
  quantity: '0',
  unit: 'piece' as Product['unit'],
  unitsPerCarton: '1',
  cost: '0',
  halfKgPrice: '',
  quarterKgPrice: '',
  retailPrice: '0',
  wholesalePrice: '0',
  reorderLevel: '0',
  size: '',
  color: '',
  serialNumber: '',
  warranty: '',
}

export function summarizeCatalogStock(products: Pick<Product, 'id' | 'archived' | 'quantity' | 'reorderLevel'>[], variants: Pick<ProductVariant, 'productId' | 'archived' | 'quantity' | 'reorderLevel'>[]) {
  const active = products.filter((product) => !product.archived)
  const activeVariants = variants.filter(variant => !variant.archived)
  const variantParents = new Set(activeVariants.map(variant => variant.productId))
  const lowVariantParents = new Set(activeVariants.filter(variant => variant.quantity <= variant.reorderLevel).map(variant => variant.productId))
  const lowIds = new Set(active.filter(product => product.quantity > 0 && (variantParents.has(product.id) ? lowVariantParents.has(product.id) : product.quantity <= product.reorderLevel)).map(product => product.id))
  return {
    lowIds,
    active: active.length,
    low: lowIds.size,
    out: active.filter((product) => product.quantity <= 0).length,
    archived: products.filter((product) => product.archived).length,
  }
}

export function ProductsScreen({ store }: Props) {
  const [products, setProducts] = useState<Product[]>([])
  const [overviewVariants, setOverviewVariants] = useState<ProductVariant[]>([])
  const [overviewReady, setOverviewReady] = useState(false)
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<Product | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [variantProduct, setVariantProduct] = useState<Product | null>(null)
  const [productVariants, setProductVariants] = useState<ProductVariant[]>([])
  const [editingVariant, setEditingVariant] = useState<ProductVariant | null>(null)
  const [variantDraft, setVariantDraft] = useState({ size: '', color: '', model: '', sku: '', barcode: '', retailPrice: '', wholesalePrice: '' })
  const [variantAttributeDraft, setVariantAttributeDraft] = useState<Record<string, string>>({})
  const [newVariantAttributeName, setNewVariantAttributeName] = useState('')
  const [newVariantAttributeValue, setNewVariantAttributeValue] = useState('')
  const [variantBusy, setVariantBusy] = useState(false)
  const [draft, setDraft] = useState(defaultDraft)
  const [attributeDraft, setAttributeDraft] = useState<Record<string, string>>({})
  const [newAttributeName, setNewAttributeName] = useState('')
  const [newAttributeValue, setNewAttributeValue] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const reloadSequence = useRef(0)
  const [busy, setBusy] = useState<'save' | 'archive' | 'import' | null>(null)
  const [loading, setLoading] = useState(true)
  const [csvPreview, setCsvPreview] = useState<CsvPreviewRow[]>([])
  const [csvName, setCsvName] = useState('')
  const [csvText, setCsvText] = useState('')
  const [barcodeTarget, setBarcodeTarget] = useState<'unit' | 'carton'>('unit')
  const fileRef = useRef<HTMLInputElement>(null)

  const reload = useCallback(async () => {
    const requestId = ++reloadSequence.current
    setLoading(true)
    setOverviewReady(false)
    setError('')
    try {
      const [nextProducts, nextVariants] = await Promise.all([
        listProducts(store.id, showArchived),
        store.activity === 'restaurant' ? Promise.resolve([] as ProductVariant[]) : db.productVariants.where('storeId').equals(store.id).filter(variant => !variant.archived).toArray(),
      ])
      if (requestId === reloadSequence.current) { setProducts(nextProducts); setOverviewVariants(nextVariants); setOverviewReady(true) }
    } catch (caught) {
      if (requestId === reloadSequence.current) {
        setError(caught instanceof Error ? caught.message : 'تعذر تحميل المنتجات')
      }
    } finally {
      if (requestId === reloadSequence.current) setLoading(false)
    }
  }, [store.id, store.activity, showArchived])

  useEffect(() => {
    void reload()
    return () => { reloadSequence.current += 1 }
  }, [reload])

  const stockOverview = useMemo(() => summarizeCatalogStock(products, overviewVariants), [products, overviewVariants])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return products
    return products.filter((product) =>
      [product.name, product.barcode, product.unitBarcode, product.cartonBarcode, product.category]
        .some((value) => value?.toLowerCase().includes(needle)),
    )
  }, [products, search])

  function openNew() {
    setEditing(null)
    setFormOpen(true)
    setDraft(defaultDraft)
    setAttributeDraft({})
    setNewAttributeName('')
    setNewAttributeValue('')
    setError('')
    setNotice('')
  }

  function openEdit(product: Product) {
    setEditing(product)
    setFormOpen(true)
    setDraft({
      name: product.name,
      barcode: product.barcode ?? '',
      unitBarcode: product.unitBarcode ?? product.barcode ?? '',
      cartonBarcode: product.cartonBarcode ?? '',
      category: product.category ?? '',
      quantity: String(product.quantity),
      unit: product.unit,
      unitsPerCarton: String(product.unitsPerCarton),
      cost: String(product.lastKnownCost),
      halfKgPrice: product.retailPriceHalfKg ? String(product.retailPriceHalfKg) : '',
      quarterKgPrice: product.retailPriceQuarterKg ? String(product.retailPriceQuarterKg) : '',
      retailPrice: String(product.retailPrice),
      wholesalePrice: String(product.wholesalePrice),
      reorderLevel: String(product.reorderLevel),
      size: product.size ?? '',
      color: product.color ?? '',
      serialNumber: product.serialNumber ?? '',
      warranty: product.warranty ?? '',
    })
    setAttributeDraft(product.attributes ?? {})
    setNewAttributeName('')
    setNewAttributeValue('')
    setError('')
    setNotice('')
  }

  const handleBarcode = useCallback(async (rawBarcode: string) => {
    const barcode = rawBarcode.trim()
    if (!barcode) return
    const variant = await findProductVariantByBarcode(store.id, barcode)
    if (variant) {
      const parent = products.find((product) => product.id === variant.productId)
      if (!parent) {
        setError('هذا الباركود مرتبط بخيار منتج مؤرشف أو غير متاح في قائمة المحل.')
        return
      }
      const siblings = await listProductVariants(store.id, parent.id)
      setVariantProduct(parent)
      setProductVariants(siblings)
      setEditingVariant(variant)
      setVariantDraft({
        size: variant.size ?? '',
        color: variant.color ?? '',
        model: variant.model ?? '',
        sku: variant.sku ?? '',
        barcode: variant.barcode ?? '',
        retailPrice: String(variant.retailPrice),
        wholesalePrice: String(variant.wholesalePrice),
      })
      setVariantAttributeDraft(Object.fromEntries(Object.entries(variant.attributes ?? {}).map(([key, value]) => [key, String(value ?? '')])))
      setNewVariantAttributeName('')
      setNewVariantAttributeValue('')
      setFormOpen(false)
      setError('')
      setNotice('تم العثور على باركود خيار المنتج؛ يمكنك مراجعة بياناته وتعديلها.')
      return
    }
    const existing = products.find((product) =>
      [product.barcode, product.unitBarcode, product.cartonBarcode].some((value) => value?.trim() === barcode)
    )
    if (existing) {
      openEdit(existing)
      setError('تم العثور على المنتج؛ راجع حقول الباركود ثم احفظ التعديل عند الحاجة')
      return
    }
    setEditing(null)
    setFormOpen(true)
    setAttributeDraft({})
    setDraft({
      ...defaultDraft,
      ...(barcodeTarget === 'carton'
        ? { cartonBarcode: barcode }
        : { barcode, unitBarcode: barcode }),
    })
    setError(barcodeTarget === 'carton'
      ? 'تم وضع الباركود في خانة الكرتون؛ أدخل عدد الحبات داخل الكرتون'
      : 'تم وضع الباركود في خانة الحبة؛ أكمل بيانات المنتج')
  }, [products, barcodeTarget, store.id])

  async function save() {
    setError('')
    setNotice('')
    if (busy) return
    if (!draft.category.trim()) {
      setError('اختر صنف المنتج أولاً حتى تظهر الحقول المناسبة.')
      return
    }
    setBusy('save')
    try {
      const quantity = parseIntegerAmount(draft.quantity)
      const cost = parseIntegerAmount(draft.cost)
      const unitsPerCarton = parseIntegerAmount(draft.unitsPerCarton)
      const retailPrice = parseIntegerAmount(draft.retailPrice)
      const wholesalePrice = parseIntegerAmount(draft.wholesalePrice)
      const reorderLevel = parseIntegerAmount(draft.reorderLevel)
      const halfKgPrice = draft.halfKgPrice.trim() ? parseIntegerAmount(draft.halfKgPrice) : undefined
      const quarterKgPrice = draft.quarterKgPrice.trim() ? parseIntegerAmount(draft.quarterKgPrice) : undefined
      const stockValue = quantity === 0 ? 0 : draft.unit === 'gram'
        ? calculatePerKilogramLineTotal(quantity, cost)
        : quantity * cost
      if (![quantity, cost, unitsPerCarton, retailPrice, wholesalePrice, reorderLevel, stockValue].every(Number.isSafeInteger) ||
          (halfKgPrice !== undefined && !Number.isSafeInteger(halfKgPrice)) ||
          (quarterKgPrice !== undefined && !Number.isSafeInteger(quarterKgPrice))) {
        throw new Error('تحقق من الكميات والأسعار؛ يجب أن تكون أعداداً صحيحة ضمن النطاق المسموح')
      }
      await saveProduct(store.id, {
        name: draft.name,
        barcode: draft.unitBarcode || draft.barcode,
        unitBarcode: draft.unitBarcode || draft.barcode,
        cartonBarcode: draft.cartonBarcode,
        category: draft.category.trim(),
        quantity,
        unit: draft.unit,
        unitsPerCarton,
        stockValue,
        lastKnownCost: cost,
        retailPriceHalfKg: draft.unit === 'gram' && (halfKgPrice ?? 0) > 0 ? halfKgPrice : undefined,
        retailPriceQuarterKg: draft.unit === 'gram' && (quarterKgPrice ?? 0) > 0 ? quarterKgPrice : undefined,
        retailPrice,
        wholesalePrice,
        reorderLevel,
        archived: false,
        size: draft.size || undefined,
        color: draft.color || undefined,
        serialNumber: draft.serialNumber || undefined,
        warranty: draft.warranty || undefined,
        attributes: Object.fromEntries(Object.entries(attributeDraft).map(([key, value]) => [key, value.trim()]).filter(([, value]) => Boolean(value))),
      }, editing?.id)
      setEditing(null)
      setFormOpen(false)
      setDraft(defaultDraft)
      setNotice(editing ? 'تم تحديث بيانات المنتج.' : 'تم حفظ المنتج بنجاح.')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ المنتج')
    } finally {
      setBusy(null)
    }
  }

  async function openVariants(product: Product) {
    setError('')
    setNotice('')
    setVariantProduct(product)
    setProductVariants([])
    setEditingVariant(null)
    setVariantDraft({ size: '', color: '', model: '', sku: '', barcode: '', retailPrice: '', wholesalePrice: '' })
    setVariantAttributeDraft({})
    setNewVariantAttributeName('')
    setNewVariantAttributeValue('')
    try {
      setProductVariants(await listProductVariants(store.id, product.id))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل خيارات المنتج')
    }
  }

  async function saveVariant() {
    if (!variantProduct || variantBusy) return
    setError('')
    setNotice('')
    try {
      setVariantBusy(true)
      const retailPrice = variantDraft.retailPrice.trim() ? parseIntegerAmount(variantDraft.retailPrice) : undefined
      const wholesalePrice = variantDraft.wholesalePrice.trim() ? parseIntegerAmount(variantDraft.wholesalePrice) : undefined
      const input = {
        productId: variantProduct.id,
        size: variantDraft.size,
        color: variantDraft.color,
        model: variantDraft.model,
        sku: variantDraft.sku,
        barcode: variantDraft.barcode,
        retailPrice,
        wholesalePrice,
        attributes: Object.fromEntries(Object.entries(variantAttributeDraft).map(([key, value]) => [key, value.trim()]).filter(([, value]) => Boolean(value))),
      }
      const variant = editingVariant
        ? await updateProductVariant(store.id, { ...input, variantId: editingVariant.id })
        : await createProductVariant(store.id, input)
      setProductVariants((current) => editingVariant ? current.map((item) => item.id === variant.id ? variant : item) : [...current, variant])
      setEditingVariant(null)
      setVariantDraft({ size: '', color: '', model: '', sku: '', barcode: '', retailPrice: '', wholesalePrice: '' })
      setVariantAttributeDraft({})
      setNewVariantAttributeName('')
      setNewVariantAttributeValue('')
      if (store.activity !== 'restaurant') await reload()
      setNotice(editingVariant ? 'تم تحديث بيانات الخيار مع الحفاظ على حركاته ومخزونه.' : 'تم إنشاء الخيار. سجّل كميته وتكلفته عبر فاتورة شراء.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إنشاء الخيار')
    } finally {
      setVariantBusy(false)
    }
  }

  function editVariant(variant: ProductVariant) {
    setEditingVariant(variant)
    setVariantDraft({
      size: variant.size ?? '', color: variant.color ?? '', model: variant.model ?? '',
      sku: variant.sku ?? '', barcode: variant.barcode ?? '',
      retailPrice: String(variant.retailPrice), wholesalePrice: String(variant.wholesalePrice),
    })
    setVariantAttributeDraft(Object.fromEntries(Object.entries(variant.attributes ?? {}).map(([key, value]) => [key, String(value)])))
    setNewVariantAttributeName('')
    setNewVariantAttributeValue('')
    setError('')
    setNotice('تعديل بيانات الخيار لا يغيّر رصيده أو حركاته السابقة.')
  }

  async function archiveVariant(variant: ProductVariant) {
    if (variantBusy || !window.confirm('أرشفة هذا الخيار؟ سيختفي من البيع والشراء، وستبقى فواتيره وحركاته السابقة محفوظة.')) return
    setVariantBusy(true)
    setError('')
    setNotice('')
    try {
      await archiveProductVariant(store.id, variant.id)
      setProductVariants((items) => items.filter((item) => item.id !== variant.id))
      if (editingVariant?.id === variant.id) setEditingVariant(null)
      if (store.activity !== 'restaurant') await reload()
      setNotice('تمت أرشفة الخيار مع الاحتفاظ بسجلاته السابقة.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذرت أرشفة الخيار')
    } finally {
      setVariantBusy(false)
    }
  }

  async function archive(product: Product) {
    if (busy || !window.confirm(`هل تريد أرشفة «${product.name}»؟ لن يظهر ضمن المنتجات النشطة، ولن تُحذف حركاته السابقة.`)) return
    setError('')
    setNotice('')
    setBusy('archive')
    try {
      await archiveProduct(store.id, product.id)
      setNotice('تمت أرشفة المنتج دون حذف حركاته السابقة.')
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذرت أرشفة المنتج')
    } finally {
      setBusy(null)
    }
  }

  async function readCsv(file: File) {
    setError('')
    setNotice('')
    setCsvPreview([])
    setCsvText('')
    setCsvName('')
    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      setError('اختر ملف CSV فقط.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('حجم الملف أكبر من 5 ميجابايت. قسّم الملف إلى ملفات أصغر.')
      return
    }
    try {
      const text = await file.text()
      const preview = previewProductCsv(text)
      if (preview.length === 0) throw new Error('الملف فارغ أو لا يحتوي على صفوف منتجات.')
      setCsvName(file.name)
      setCsvText(text)
      setCsvPreview(preview)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذرت قراءة ملف CSV.')
    }
  }

  async function confirmCsvImport() {
    setError('')
    setNotice('')
    if (busy) return
    setBusy('import')
    try {
      const count = await importProductCsv(store.id, csvText)
      setCsvPreview([])
      setCsvText('')
      setCsvName('')
      if (fileRef.current) fileRef.current.value = ''
      setNotice(`تم استيراد ${count} منتجاً بنجاح.`)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر استيراد الملف')
    } finally {
      setBusy(null)
    }
  }

  return (
    <main className="page-products mx-auto w-full max-w-6xl px-3 py-5 sm:px-5 md:px-8">
      <header className="premium-page-header flex flex-col gap-4 rounded-[1.6rem] border border-slate-200/80 bg-white p-5 shadow-[0_12px_32px_rgba(16,36,58,0.045)] sm:flex-row sm:items-center sm:justify-between sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div className="min-w-0">
          <p className="text-xs font-extrabold tracking-wide text-[#0F766E] dark:text-teal-300">كتالوج المحل</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-[#16324F] dark:text-slate-100 sm:text-[1.75rem]">المنتجات</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-slate-500 dark:text-slate-400">كل الأصناف وأسعارها وأكوادها في مساحة واحدة واضحة وسهلة البحث.</p>
        </div>
        <button type="button" className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 font-extrabold text-white shadow-[0_8px_18px_rgba(15,118,110,0.18)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#115E59] active:translate-y-0 active:scale-[0.98]" onClick={openNew}><span aria-hidden="true" className="text-xl leading-none">＋</span> إضافة منتج</button>
      </header>

      {(error || notice) && <p className={`mt-4 rounded-xl px-4 py-3 text-sm ${error ? 'border border-red-200 bg-red-50 text-red-800' : 'border border-emerald-200 bg-emerald-50 text-emerald-800'}`} role={error ? 'alert' : 'status'}>{error || notice}</p>}

      {store.activity === 'restaurant' ? (
        <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_8px_24px_rgba(16,36,58,0.04)] sm:p-5 dark:border-slate-700 dark:bg-[#0b2035]">
          <div className="mb-4 flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-teal-50 text-lg text-[#0F766E] dark:bg-teal-300/10 dark:text-teal-200" aria-hidden="true">▦</span>
            <div><p className="text-sm font-extrabold text-[#16324F] dark:text-slate-100">إضافة بالباركود</p><p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">حدد نوع الملصق قبل المسح حتى يُحفظ الرقم في الخانة الصحيحة.</p></div>
          </div>
          <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            <button type="button" aria-pressed={barcodeTarget === 'unit'} onClick={() => setBarcodeTarget('unit')} className={`min-h-10 rounded-lg px-2 text-xs font-extrabold transition sm:text-sm ${barcodeTarget === 'unit' ? 'bg-white text-[#0f2a47] shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}>باركود الحبة</button>
            <button type="button" aria-pressed={barcodeTarget === 'carton'} onClick={() => setBarcodeTarget('carton')} className={`min-h-10 rounded-lg px-2 text-xs font-extrabold transition sm:text-sm ${barcodeTarget === 'carton' ? 'bg-white text-[#0f2a47] shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}>باركود الكرتون</button>
          </div>
          <p className="mb-3 text-xs leading-5 text-slate-500">{barcodeTarget === 'carton' ? 'اختر هذا الخيار عند مسح ملصق الكرتون. لن يُسجَّل هذا الرقم كأنه باركود الحبة.' : 'اختر هذا الخيار لمسح باركود الوحدة التي تبيعها بالحبة.'}</p>
          <BarcodeScanner onResult={handleBarcode} onError={(message) => setError(message)} label={barcodeTarget === 'carton' ? 'مسح باركود الكرتون' : 'مسح باركود الحبة'} />
        </section>
      ) : (
        <details className="products-barcode-panel mt-5 rounded-2xl border border-slate-200/80 bg-white shadow-[0_8px_24px_rgba(16,36,58,0.04)] dark:border-slate-700 dark:bg-[#0b2035]">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 sm:px-5">
            <span className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-teal-50 text-lg text-[#0F766E] dark:bg-teal-300/10 dark:text-teal-200" aria-hidden="true">▦</span>
              <span><span className="block text-sm font-extrabold text-[#16324F] dark:text-slate-100">إضافة بالباركود</span><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">افتح الماسح عند إضافة صنف أو ربط ملصق.</span></span>
            </span>
            <span className="products-barcode-chevron grid size-9 shrink-0 place-items-center rounded-xl border border-slate-200 text-lg text-slate-500 dark:border-slate-700" aria-hidden="true">⌄</span>
          </summary>
          <div className="border-t border-slate-100 p-4 dark:border-slate-700 sm:p-5">
            <p className="mb-3 text-xs leading-5 text-slate-500">حدد نوع الملصق قبل المسح حتى يُحفظ الرقم في الخانة الصحيحة.</p>
            <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
              <button type="button" aria-pressed={barcodeTarget === 'unit'} onClick={() => setBarcodeTarget('unit')} className={`min-h-10 rounded-lg px-2 text-xs font-extrabold transition sm:text-sm ${barcodeTarget === 'unit' ? 'bg-white text-[#0f2a47] shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}>باركود الحبة</button>
              <button type="button" aria-pressed={barcodeTarget === 'carton'} onClick={() => setBarcodeTarget('carton')} className={`min-h-10 rounded-lg px-2 text-xs font-extrabold transition sm:text-sm ${barcodeTarget === 'carton' ? 'bg-white text-[#0f2a47] shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}>باركود الكرتون</button>
            </div>
            <p className="mb-3 text-xs leading-5 text-slate-500">{barcodeTarget === 'carton' ? 'اختر هذا الخيار عند مسح ملصق الكرتون. لن يُسجَّل هذا الرقم كأنه باركود الحبة.' : 'اختر هذا الخيار لمسح باركود الوحدة التي تبيعها بالحبة.'}</p>
            <BarcodeScanner onResult={handleBarcode} onError={(message) => setError(message)} label={barcodeTarget === 'carton' ? 'مسح باركود الكرتون' : 'مسح باركود الحبة'} />
          </div>
        </details>
      )}
      {store.activity !== 'restaurant' && (
        <section className="products-stock-overview mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="ملخص مخزون المنتجات" aria-live="polite">
          <article className="products-stock-metric rounded-2xl border p-4">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">الأصناف النشطة</span>
            <strong className="mt-2 block text-2xl font-black tabular-nums text-[#16324F] dark:text-white">{overviewReady ? stockOverview.active.toLocaleString('en-US') : '—'}</strong>
            <span className="mt-1 block text-[11px] text-slate-500">ضمن هذا المحل</span>
          </article>
          <article className="products-stock-metric products-stock-metric--warning rounded-2xl border p-4">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">تحتاج إعادة طلب</span>
            <strong className="mt-2 block text-2xl font-black tabular-nums text-amber-700 dark:text-amber-300">{overviewReady ? stockOverview.low.toLocaleString('en-US') : '—'}</strong>
            <span className="mt-1 block text-[11px] text-slate-500">لها رصيد إجمالي، لكن الصنف أو أحد خياراته بلغ حد التنبيه</span>
          </article>
          <article className="products-stock-metric products-stock-metric--empty col-span-2 rounded-2xl border p-4 sm:col-span-1">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">نفد المخزون</span>
            <strong className="mt-2 block text-2xl font-black tabular-nums text-red-700 dark:text-red-300">{overviewReady ? stockOverview.out.toLocaleString('en-US') : '—'}</strong>
            <span className="mt-1 block text-[11px] text-slate-500">أصناف تحتاج إلى توريد</span>
          </article>
        </section>
      )}

      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status" aria-live="polite">جارٍ تحميل المنتجات...</p>}
      {!loading && error && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert"><span>تعذر تحديث قائمة المنتجات. يمكنك إعادة المحاولة.</span><button type="button" className="min-h-10 rounded-lg border border-red-300 px-3 font-bold" onClick={() => void reload()}>إعادة تحميل المنتجات</button></div>}
      <aside className="mt-3 flex gap-3 rounded-2xl border border-teal-100 bg-teal-50/70 px-4 py-3 text-sm leading-6 text-teal-950 dark:border-teal-300/15 dark:bg-teal-300/[0.06] dark:text-teal-100">
        <span className="mt-0.5 shrink-0 font-black" aria-hidden="true">i</span>
        <p><strong>مثال توضيحي:</strong> إذا احتوى الكرتون على 24 حبة، سجّل العدد 24 وضع باركود الكرتون في خانته. يبقى المخزون محسوباً بالحبات.</p>
      </aside>
      <div className="mt-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className="relative block">
          <span className="sr-only">البحث في المنتجات</span>
          <span aria-hidden="true" className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-lg text-slate-400">⌕</span>
          <input aria-label="البحث في المنتجات بالاسم أو الباركود أو التصنيف" className="min-h-13 w-full rounded-xl border border-slate-200 bg-white py-3 pr-11 pl-4 text-sm shadow-[0_3px_12px_rgba(16,36,58,0.035)] outline-none transition placeholder:text-slate-400 focus:border-teal-600 focus:ring-4 focus:ring-teal-500/10 dark:border-slate-700 dark:bg-[#0b2035]" placeholder="ابحث بالاسم أو الباركود أو التصنيف..." value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className="flex min-h-13 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-[0_3px_12px_rgba(16,36,58,0.025)] dark:border-slate-700 dark:bg-[#0b2035] dark:text-slate-200">
          <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
          إظهار المؤرشفة
        </label>
      </div>

      {formOpen ? (
        <section className="mt-5 rounded-2xl border border-[#DCE3EA] bg-white p-4 shadow-[0_10px_28px_rgba(16,36,58,0.045)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
          <div className="mb-5 flex items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-700">
            <div><p className="text-xs font-bold text-[#0F766E]">{editing ? 'تحديث بيانات الصنف' : 'كتالوج الأصناف'}</p><h2 className="mt-1 text-lg font-black text-[#0F2A47] dark:text-slate-100">{editing ? 'تعديل المنتج' : 'إضافة منتج جديد'}</h2></div>
            <button type="button" className="min-h-10 rounded-lg px-3 text-sm font-bold text-slate-500 hover:bg-slate-100" onClick={() => { setFormOpen(false); setEditing(null); setDraft(defaultDraft); setError('') }}>إغلاق</button>
          </div>
          {editing && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-slate-100">تعديل بيانات الصنف لا يغيّر رصيد المخزون أو وحدة التخزين. استخدم فاتورة شراء أو تسوية الجرد لتعديل الكمية.</p>}
          <div className="mb-4">
              <ChoiceOrCreate
                scopeId={store.id}
                fieldKey="product-category"
                label="ما نوع البضاعة؟"
                value={draft.category}
                options={['مواد غذائية وبقالة', 'ملابس', 'أحذية', 'عطور وتجميل', 'جوالات وإلكترونيات', 'أدوات منزلية', 'إكسسوارات', 'جملة وتوزيع', ...(draft.category ? [draft.category] : [])]}
                placeholder="اختر تصنيف المنتج"
                onChange={(value) => { setDraft((current) => ({ ...current, category: value })); if (!editing) setAttributeDraft({}) }}
              />
              <p className="mt-1.5 text-xs leading-5 text-slate-500 dark:text-slate-400">اختر تصنيفاً جاهزاً أو اكتب تصنيف محلك واحفظه ليظهر لك لاحقاً. يمكنك إضافة أي نوع بضاعة مهما كان نشاط محلك.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[#172B3A] dark:text-slate-200">اسم المنتج</span>
              <input autoFocus={!editing} className="min-h-12 w-full rounded-xl border border-[#DCE3EA] bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#0f2a47]" placeholder={({ 'مواد غذائية وبقالة': 'مثال: أرز بسمتي', 'ملابس': 'مثال: قميص قطني', 'أحذية': 'مثال: حذاء رياضي', 'إكسسوارات': 'مثال: سوار', 'جوالات وإلكترونيات': 'مثال: شاحن USB-C', 'عطور وتجميل': 'مثال: عطر 50 مل', 'أدوات منزلية': 'مثال: طقم أكواب' } as Record<string, string>)[draft.category] ?? 'مثال: اسم الصنف'} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[#172B3A] dark:text-slate-200">كيف تبيع الصنف؟</span>
              <select disabled={Boolean(editing)} className="min-h-12 w-full rounded-xl border border-[#DCE3EA] bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#0f2a47] disabled:opacity-60" value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value as Product['unit'] })}>
                <option value="piece">بالقطعة</option><option value="gram">بالوزن (جرام / كيلو)</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[#172B3A] dark:text-slate-200">{editing ? 'المخزون الحالي' : 'كم معك من الصنف؟'}</span>
              <input disabled={Boolean(editing)} inputMode="numeric" className="min-h-12 w-full rounded-xl border border-[#DCE3EA] bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#0f2a47] disabled:opacity-60" placeholder="0" value={draft.quantity} onChange={(event) => setDraft({ ...draft, quantity: event.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[#172B3A] dark:text-slate-200">{draft.unit === 'gram' ? 'تكلفة الكيلو (ر.ي)' : 'تكلفة الوحدة (ر.ي)'}</span>
              <input inputMode="numeric" className="min-h-12 w-full rounded-xl border border-[#DCE3EA] bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="0" value={draft.cost} onChange={(event) => setDraft({ ...draft, cost: event.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[#172B3A] dark:text-slate-200">{draft.unit === 'gram' ? 'سعر بيع الكيلو (ر.ي)' : 'سعر بيع الوحدة (ر.ي)'}</span>
              <input inputMode="numeric" className="min-h-12 w-full rounded-xl border border-[#DCE3EA] bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="0" value={draft.retailPrice} onChange={(event) => setDraft({ ...draft, retailPrice: event.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[#172B3A] dark:text-slate-200">سعر الجملة (اختياري، ر.ي)</span>
              <input inputMode="numeric" className="min-h-12 w-full rounded-xl border border-[#DCE3EA] bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="0" value={draft.wholesalePrice} onChange={(event) => setDraft({ ...draft, wholesalePrice: event.target.value })} />
            </label>
          </div>

          {draft.category && <section className="mt-4 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
            <h3 className="mb-2 font-bold">تفاصيل {draft.category}</h3>
            <p className="mb-3 text-xs text-slate-500">عبّئ ما تحتاجه فقط. هذه التفاصيل اختيارية.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {['ملابس','أحذية','ملابس وأحذية','أدوات منزلية','إكسسوارات'].includes(draft.category) && <>
                <ChoiceOrCreate scopeId={store.id} fieldKey={draft.category === 'أحذية' ? 'shoe-size' : 'clothing-size'} label={draft.category === 'أحذية' ? 'مقاس الحذاء' : 'المقاس أو الحجم'} value={draft.size} options={draft.category === 'أحذية' ? ['38','39','40','41','42','43','44'] : ['S','M','L','XL','XXL']} placeholder="اختر المقاس أو اكتب مقاساً جديداً" onChange={(value) => setDraft({ ...draft, size: value })} />
                <ChoiceOrCreate scopeId={store.id} fieldKey="product-color" label="اللون" value={draft.color} options={['أسود','أبيض','أحمر','أزرق','أخضر','بني','رمادي']} placeholder="اختر اللون أو أضف لوناً" onChange={(value) => setDraft({ ...draft, color: value })} />
              </>}
              {draft.category === 'عطور وتجميل' && <>
                <ChoiceOrCreate scopeId={store.id} fieldKey="fragrance-volume" label="حجم العبوة" value={draft.size} options={['10 مل','30 مل','50 مل','100 مل','200 مل']} placeholder="اختر الحجم أو أضف حجماً" onChange={(value) => setDraft({ ...draft, size: value })} />
                <ChoiceOrCreate scopeId={store.id} fieldKey="product-scent-type" label="نوع العطر أو المنتج" value={draft.color} options={['شرقي','زهري','خشبي','حمضي','مائي']} onChange={(value) => setDraft({ ...draft, color: value })} />
              </>}
              {draft.category === 'جوالات وإلكترونيات' && <>
                <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">الموديل أو السعة</span><input className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" value={draft.size} onChange={(event) => setDraft({ ...draft, size: event.target.value })} /></label>
                <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">الرقم التسلسلي</span><input className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" value={draft.serialNumber} onChange={(event) => setDraft({ ...draft, serialNumber: event.target.value })} /></label>
                <ChoiceOrCreate scopeId={store.id} fieldKey="product-color" label="اللون" value={draft.color} options={['أسود','أبيض','أزرق','ذهبي','فضي']} onChange={(value) => setDraft({ ...draft, color: value })} />
                <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">مدة الضمان</span><input className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" value={draft.warranty} onChange={(event) => setDraft({ ...draft, warranty: event.target.value })} /></label>
              </>}
              {(CATEGORY_ATTRIBUTE_FIELDS[draft.category] ?? []).map((field) => (
                <ChoiceOrCreate key={field.key} scopeId={store.id} fieldKey={field.key} label={field.label} placeholder={field.placeholder} value={attributeDraft[field.key] ?? ''} onChange={(value) => setAttributeDraft((current) => ({ ...current, [field.key]: value }))} />
              ))}
            </div>
          </section>}

          <details className="mt-4 rounded-xl border border-[#DCE3EA] bg-[#F7F9FB] dark:border-slate-700 dark:bg-[#122337]">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm font-bold text-[#0F2A47] dark:text-slate-100">
              <span>تفاصيل إضافية (اختيارية)</span><span className="text-xs font-medium text-slate-500">باركود، حد التنبيه، مقاسات وخصائص</span>
            </summary>
            <div className="grid gap-3 border-t border-[#DCE3EA] p-3 sm:grid-cols-2 sm:p-4 dark:border-slate-700">
              <label className="block">
                <span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">باركود الحبة (اختياري)</span>
                <input className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="امسح أو أدخل باركود الحبة" value={draft.unitBarcode} onChange={(event) => setDraft({ ...draft, unitBarcode: event.target.value, barcode: event.target.value })} />
              </label>
              {draft.unit === 'piece' && <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">باركود الكرتون (اختياري)</span><input className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="امسح أو أدخل باركود الكرتون" value={draft.cartonBarcode} onChange={(event) => setDraft({ ...draft, cartonBarcode: event.target.value })} /></label>}
              {draft.unit === 'piece' && <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">عدد الحبات في الكرتون</span><input inputMode="numeric" className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" value={draft.unitsPerCarton} onChange={(event) => setDraft({ ...draft, unitsPerCarton: event.target.value })} /></label>}
              {draft.unit === 'gram' && <><label className="block"><span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">سعر نصف كيلو (اختياري)</span><input inputMode="numeric" className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" value={draft.halfKgPrice} onChange={(event) => setDraft({ ...draft, halfKgPrice: event.target.value })} /></label><label className="block"><span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">سعر ربع كيلو (اختياري)</span><input inputMode="numeric" className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" value={draft.quarterKgPrice} onChange={(event) => setDraft({ ...draft, quarterKgPrice: event.target.value })} /></label></>}
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">حد تنبيه نقص المخزون</span><input inputMode="numeric" className="min-h-12 w-full rounded-xl border border-[#DCE3EA] px-3 dark:border-slate-700 dark:bg-[#0f2a47]" value={draft.reorderLevel} onChange={(event) => setDraft({ ...draft, reorderLevel: event.target.value })} /></label>
              {draft.category === 'جملة وتوزيع' && <p className="sm:col-span-2 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:bg-amber-950 dark:text-amber-100">يمكنك تحديد عدد الوحدات في الكرتون وإدخال سعري التجزئة والجملة. المخزون يُسجّل بوحدة المنتج الأساسية.</p>}
              {draft.category === 'مواد غذائية وبقالة' && draft.unit === 'gram' && <p className="sm:col-span-2 rounded-xl bg-teal-50 p-3 text-xs leading-5 text-teal-900 dark:bg-teal-950 dark:text-teal-100">أدخل التكلفة وسعر البيع للكيلوغرام، ويمكنك تحديد سعري نصف وربع كيلو.</p>}
              <div className="sm:col-span-2 rounded-xl border border-dashed border-slate-300 p-3 dark:border-slate-600">
                <p className="mb-2 text-sm font-bold text-slate-700 dark:text-slate-200">خصائص إضافية لأي منتج</p>
                <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">أضف أي معلومة تحتاجها مثل اللون أو الموديل أو المقاس أو بلد المنشأ أو تاريخ الصلاحية أو أي وصف آخر.</p>
                <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <input aria-label="اسم الخاصية الإضافية" className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-600 dark:bg-slate-900" placeholder="اسم الخاصية، مثل: بلد المنشأ" value={newAttributeName} onChange={(event) => setNewAttributeName(event.target.value)} />
                  <input aria-label="قيمة الخاصية الإضافية" className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-600 dark:bg-slate-900" placeholder="القيمة، مثل: الصين" value={newAttributeValue} onChange={(event) => setNewAttributeValue(event.target.value)} />
                  <button type="button" className="min-h-11 rounded-xl border border-[var(--control-focus)] px-4 text-sm font-bold text-[var(--control-focus)]" onClick={() => {
                    const key = newAttributeName.trim()
                    const value = newAttributeValue.trim()
                    if (!key || !value) { setError('اكتب اسم الخاصية وقيمتها أولاً.'); return }
                    if (Object.prototype.hasOwnProperty.call(attributeDraft, key)) { setError('هذه الخاصية موجودة بالفعل؛ عدّل قيمتها من القائمة.'); return }
                    setAttributeDraft((current) => ({ ...current, [key]: value }))
                    setNewAttributeName('')
                    setNewAttributeValue('')
                    setError('')
                  }}>إضافة خاصية</button>
                </div>
                {Object.entries(attributeDraft).filter(([key]) => !(CATEGORY_ATTRIBUTE_FIELDS[draft.category] ?? []).some((field) => field.key === key)).map(([key, value]) => (
                  <div key={key} className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 text-sm dark:bg-slate-900">
                    <span className="min-w-0 break-words"><strong>{key}:</strong> {value}</span>
                    <button type="button" aria-label={'حذف الخاصية ' + key} className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-red-700" onClick={() => setAttributeDraft((current) => { const next = { ...current }; delete next[key]; return next })}>حذف</button>
                  </div>
                ))}
              </div>
            </div>
          </details>

          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row">
            <button type="button" disabled={busy !== null} className="min-h-12 rounded-xl bg-[#0F766E] px-6 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 sm:min-w-32" onClick={save}>{busy === 'save' ? 'جارٍ الحفظ...' : 'حفظ المنتج'}</button>
            <button type="button" disabled={busy !== null} className="min-h-12 rounded-xl border border-[#DCE3EA] px-6 font-bold text-slate-600 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200" onClick={() => { setEditing(null); setFormOpen(false); setDraft(defaultDraft); setError('') }}>إلغاء</button>
          </div>
        </section>
      ) : null}

      <section className="mt-5">
        {filtered.length === 0 ? (
          products.length === 0 && !search && !showArchived ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-7 text-center">
              <p className="text-base font-extrabold text-slate-900">ابدأ بتسجيل أول صنف في محلك</p>
              <p className="mt-2 text-sm leading-6 text-slate-500">أضف الاسم وسعر البيع والتكلفة والكمية الافتتاحية. ويمكنك مسح الباركود بالكاميرا بدلاً من كتابته.</p>
              <button type="button" onClick={openNew} className="mt-4 min-h-11 rounded-xl bg-[#0f2a47] px-5 font-bold text-white">إضافة أول منتج</button>
              <NavLink to="/purchases" className="mr-2 inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-bold text-slate-700">تسجيل مشتريات</NavLink>
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed border-slate-300 p-8 text-center">
              <p className="font-bold text-slate-700">لا توجد منتجات مطابقة للبحث</p>
              <p className="mt-1 text-sm text-slate-500">جرّب اسماً أقصر أو ابحث بالباركود أو التصنيف.</p>
              <button type="button" onClick={() => setSearch('')} className="mt-3 min-h-10 rounded-xl border px-4 text-sm font-bold">مسح البحث</button>
            </div>
          )
        ) : (
          <div className="grid gap-3">
            {filtered.map((product) => (
              <article key={product.id} className="group rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_5px_18px_rgba(16,36,58,0.035)] transition duration-200 hover:-translate-y-0.5 hover:border-teal-200 hover:shadow-[0_12px_26px_rgba(16,36,58,0.07)] dark:border-slate-700 dark:bg-[#0b2035] dark:hover:border-teal-800">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-[#16324F] dark:text-slate-100">{product.name}</h2>
                    <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">{product.category || 'بدون تصنيف'}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <span className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 dark:bg-white/[0.06] dark:text-slate-200">المخزون: {product.quantity}</span>
                      <span className="rounded-lg bg-teal-50 px-3 py-2 text-xs font-bold text-teal-800 dark:bg-teal-300/10 dark:text-teal-200">التجزئة: {formatMoney(product.retailPrice)}</span>
                      <span className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600 dark:bg-white/[0.04] dark:text-slate-300">الجملة: {formatMoney(product.wholesalePrice)}</span>
                    </div>
                    {product.attributes && Object.values(product.attributes).some(Boolean) && (
                      <p className="mt-2 flex flex-wrap gap-2 text-xs text-slate-500">
                        {Object.entries(product.attributes).filter(([, value]) => Boolean(value)).map(([key, value]) => (
                          <span key={key} className="rounded-lg bg-slate-50 px-2 py-1 dark:bg-white/[0.05]">{value}</span>
                        ))}
                      </p>
                    )}
                    {(product.unitBarcode || product.barcode || product.cartonBarcode) && (
                      <p className="mt-1 text-xs text-slate-500">
                        {product.unitBarcode || product.barcode ? `باركود الحبة: ${product.unitBarcode || product.barcode}` : ''}
                        {product.cartonBarcode ? ` · باركود الكرتون: ${product.cartonBarcode}` : ''}
                      </p>
                    )}
                    {(store.activity === 'restaurant' ? product.quantity <= product.reorderLevel : overviewReady && (stockOverview.lowIds.has(product.id) || (!product.archived && product.quantity <= 0))) && <p className="mt-1 text-sm font-bold text-amber-700">تنبيه نقص المخزون</p>}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => openEdit(product)}>تعديل</button>
                    <button type="button" className="min-h-11 rounded-xl border border-teal-200 px-3 font-bold text-teal-800" onClick={() => void openVariants(product)}>المقاسات والخيارات</button>
                    {!product.archived && <button type="button" disabled={busy !== null} className="min-h-11 rounded-xl border border-red-300 px-3 text-red-700 disabled:opacity-50" onClick={() => void archive(product)}>أرشفة</button>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {variantProduct && (
        <section className="mt-5 rounded-2xl border border-teal-200 bg-white p-5 shadow-lg dark:border-teal-900 dark:bg-[#0b2035]" aria-label="إدارة خيارات المنتج">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="text-xs font-bold text-teal-700">الألوان والمقاسات والأنواع</p><h2 className="text-lg font-black text-[#16324F] dark:text-white">{variantProduct.name}</h2><p className="mt-1 text-xs text-slate-500">مثال: قميص أحمر مقاس M وقميص أزرق مقاس L. أضف كل نوع على حدة، ثم سجّل كميته وتكلفته من فاتورة الشراء.</p></div>
            <button type="button" className="min-h-10 rounded-lg border px-3 text-sm font-bold" onClick={() => setVariantProduct(null)}>إغلاق</button>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <input className="min-h-11 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder={variantProduct.category === 'أحذية' ? 'مقاس الحذاء (مثل 40 أو 42)' : variantProduct.category === 'ملابس' || variantProduct.category === 'ملابس وأحذية' ? 'مقاس الملابس (S أو M أو XL)' : variantProduct.category === 'عطور وتجميل' ? 'حجم العبوة (30 أو 50 أو 100 مل)' : variantProduct.category === 'جوالات وإلكترونيات' ? 'السعة أو المواصفة' : 'الحجم أو المقاس'} value={variantDraft.size} onChange={(e) => setVariantDraft({ ...variantDraft, size: e.target.value })} />
            <input className="min-h-11 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder={variantProduct.category === 'عطور وتجميل' ? 'نوع العطر أو التركيز' : 'اللون'} value={variantDraft.color} onChange={(e) => setVariantDraft({ ...variantDraft, color: e.target.value })} />
            <input className="min-h-11 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder={variantProduct.category === 'جوالات وإلكترونيات' ? 'الموديل / رقم الإصدار' : variantProduct.category === 'عطور وتجميل' ? 'الرائحة أو الإصدار' : 'الموديل / الخامة'} value={variantDraft.model} onChange={(e) => setVariantDraft({ ...variantDraft, model: e.target.value })} />
            {(CATEGORY_VARIANT_FIELDS[variantProduct.category ?? ''] ?? []).map((field) => (
              <label key={field.key} className="block">
                <span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">{field.label}</span>
                <input className="min-h-11 w-full rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder={field.placeholder}
                  value={variantAttributeDraft[field.key] ?? ''}
                  onChange={(event) => setVariantAttributeDraft((current) => ({ ...current, [field.key]: event.target.value }))} />
              </label>
            ))}
            <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-dashed border-slate-300 p-3 dark:border-slate-600">
              <p className="mb-2 text-sm font-bold text-slate-700 dark:text-slate-200">خصائص مخصصة لهذا الخيار</p>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">أضف مواصفات إضافية مثل السعة أو نوع القماش أو بلد المنشأ أو أي خاصية أخرى تميز هذا المقاس أو اللون أو الموديل.</p>
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <input aria-label="اسم خاصية الخيار" className="min-h-11 rounded-xl border px-3 text-sm dark:border-slate-600 dark:bg-slate-900" placeholder="اسم الخاصية، مثل: سعة التخزين" value={newVariantAttributeName} onChange={(event) => setNewVariantAttributeName(event.target.value)} />
                <input aria-label="قيمة خاصية الخيار" className="min-h-11 rounded-xl border px-3 text-sm dark:border-slate-600 dark:bg-slate-900" placeholder="القيمة، مثل: 256GB" value={newVariantAttributeValue} onChange={(event) => setNewVariantAttributeValue(event.target.value)} />
                <button type="button" className="min-h-11 rounded-xl border border-[var(--control-focus)] px-4 text-sm font-bold text-[var(--control-focus)]" onClick={() => {
                  const key = newVariantAttributeName.trim()
                  const value = newVariantAttributeValue.trim()
                  if (!key || !value) { setError('اكتب اسم الخاصية وقيمتها أولاً.'); return }
                  if (Object.prototype.hasOwnProperty.call(variantAttributeDraft, key)) { setError('هذه الخاصية موجودة بالفعل؛ عدّل قيمتها من القائمة.'); return }
                  setVariantAttributeDraft((current) => ({ ...current, [key]: value }))
                  setNewVariantAttributeName('')
                  setNewVariantAttributeValue('')
                  setError('')
                }}>إضافة خاصية</button>
              </div>
              {Object.entries(variantAttributeDraft).filter(([key]) => !(CATEGORY_VARIANT_FIELDS[variantProduct.category ?? ''] ?? []).some((field) => field.key === key)).map(([key, value]) => (
                <div key={key} className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-900">
                  <span className="min-w-0 break-words"><strong>{key}:</strong> {String(value)}</span>
                  <button type="button" aria-label={'حذف خاصية الخيار ' + key} className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-red-700" onClick={() => setVariantAttributeDraft((current) => { const next = { ...current }; delete next[key]; return next })}>حذف</button>
                </div>
              ))}
            </div>
            <input className="min-h-11 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="رمز داخلي (اختياري)" value={variantDraft.sku} onChange={(e) => setVariantDraft({ ...variantDraft, sku: e.target.value })} />
            <input className="min-h-11 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="باركود الخيار (اختياري)" value={variantDraft.barcode} onChange={(e) => setVariantDraft({ ...variantDraft, barcode: e.target.value })} />
            <input inputMode="numeric" className="min-h-11 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="سعر التجزئة" value={variantDraft.retailPrice} onChange={(e) => setVariantDraft({ ...variantDraft, retailPrice: e.target.value })} />
            <input inputMode="numeric" className="min-h-11 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="سعر الجملة" value={variantDraft.wholesalePrice} onChange={(e) => setVariantDraft({ ...variantDraft, wholesalePrice: e.target.value })} />
          </div>
          <button type="button" disabled={variantBusy} onClick={() => void saveVariant()} className="mt-3 min-h-11 rounded-xl bg-[#0F766E] px-5 font-bold text-white disabled:opacity-50">{variantBusy ? 'جارٍ الحفظ...' : editingVariant ? 'حفظ التعديلات' : 'حفظ اللون أو المقاس وإضافة آخر'}</button>
          <NavLink to="/purchases" className="mt-3 mr-2 inline-flex min-h-11 items-center rounded-xl border px-4 font-bold">تسجيل كميات وأسعار الشراء</NavLink>
          <div className="mt-4 space-y-2">
            {productVariants.length === 0 ? <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">لم تُضف خيارات لهذا المنتج بعد.</p> : productVariants.map((variant) => (
              <div key={variant.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <div><p className="font-bold">{[variant.size, variant.color, variant.model].filter(Boolean).join(' / ')}</p><p className="text-xs text-slate-500">{variant.sku || variant.barcode || 'بدون رمز'}</p>{Object.keys(variant.attributes ?? {}).length > 0 && <p className="mt-1 max-w-xl text-xs leading-5 text-slate-500">{Object.entries(variant.attributes).map(([key, value]) => key + ': ' + String(value)).join(' · ')}</p>}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="text-sm font-bold tabular-nums">المخزون: {variant.quantity} · {formatMoney(variant.retailPrice)}</div>
                  <button type="button" onClick={() => editVariant(variant)} className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-bold text-[#16324F] dark:border-slate-600 dark:text-slate-200">تعديل</button>
                  <button type="button" disabled={variantBusy} onClick={() => void archiveVariant(variant)} className="min-h-9 rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700 disabled:opacity-50">أرشفة</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-6 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_8px_24px_rgba(16,36,58,0.035)] sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
        <div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-lg text-[#16324F] dark:bg-white/[0.06] dark:text-slate-200" aria-hidden="true">⇧</span><div><h2 className="font-extrabold text-[#16324F] dark:text-slate-100">استيراد المنتجات من ملف CSV</h2><p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">أضف مجموعة أصناف دفعة واحدة بعد مراجعة البيانات قبل الحفظ.</p></div></div>
        <p className="mt-1 text-sm text-slate-500">الأعمدة: الاسم، الكمية، التكلفة، سعر التجزئة، سعر الجملة، الباركود، التصنيف</p>
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="mt-4 block w-full" onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void readCsv(file)
        }} />
        {csvName && <p className="mt-3 text-sm font-semibold">{csvName}</p>}
        {csvPreview.length > 0 && (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full text-right text-sm">
                <tbody>{csvPreview.map((row) => (
                  <tr key={row.line} className="border-b"><td>{row.line}</td><td>{row.name}</td><td>{row.quantity}</td><td>{row.cost}</td><td className="text-red-700">{row.error || 'صحيح'}</td></tr>
                ))}</tbody>
              </table>
            </div>
            <button type="button" disabled={busy !== null || csvPreview.some((row) => row.error)} className="mt-4 min-h-12 rounded-2xl bg-[#0F766E] px-5 font-bold text-white shadow-sm transition hover:bg-[#115E59] disabled:opacity-40" onClick={confirmCsvImport}>{busy === 'import' ? 'جارٍ استيراد المنتجات...' : 'حفظ الاستيراد'}</button>
          </>
        )}
      </section>
    </main>
  )
}
