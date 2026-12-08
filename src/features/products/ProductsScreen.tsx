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
import type { Product, Store } from '../../domain/types'
import { calculatePerKilogramLineTotal } from '../../domain/quantity'
import { formatMoney, parseIntegerAmount } from '../../domain/money'

interface Props {
  store: Store
}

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

export function ProductsScreen({ store }: Props) {
  const [products, setProducts] = useState<Product[]>([])
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<Product | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [draft, setDraft] = useState(defaultDraft)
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
    setError('')
    try {
      const nextProducts = await listProducts(store.id, showArchived)
      if (requestId === reloadSequence.current) setProducts(nextProducts)
    } catch (caught) {
      if (requestId === reloadSequence.current) {
        setError(caught instanceof Error ? caught.message : 'تعذر تحميل المنتجات')
      }
    } finally {
      if (requestId === reloadSequence.current) setLoading(false)
    }
  }, [store.id, showArchived])

  useEffect(() => {
    void reload()
    return () => { reloadSequence.current += 1 }
  }, [reload])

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
    setError('')
    setNotice('')
  }

  const handleBarcode = useCallback((barcode: string) => {
    const existing = products.find((product) => [product.barcode, product.unitBarcode, product.cartonBarcode].includes(barcode))
    if (existing) {
      openEdit(existing)
      setError('تم العثور على المنتج؛ راجع حقول الباركود ثم احفظ التعديل عند الحاجة')
      return
    }
    setEditing(null)
    setFormOpen(true)
    setDraft({
      ...defaultDraft,
      ...(barcodeTarget === 'carton'
        ? { cartonBarcode: barcode }
        : { barcode, unitBarcode: barcode }),
    })
    setError(barcodeTarget === 'carton'
      ? 'تم وضع الباركود في خانة الكرتون؛ أدخل عدد الحبات داخل الكرتون'
      : 'تم وضع الباركود في خانة الحبة؛ أكمل بيانات المنتج')
  }, [products, barcodeTarget])

  async function save() {
    setError('')
    setNotice('')
    if (busy) return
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
        category: draft.category,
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-black tracking-tight text-[#0f2a47] dark:text-slate-100">المنتجات</h1><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">إدارة الأصناف والأسعار والباركود والمخزون من مكان واحد.</p></div>
        <button type="button" className="min-h-12 rounded-xl bg-[#0f2a47] px-5 font-extrabold text-white shadow-[0_6px_16px_rgba(15,42,71,0.13)] transition hover:bg-[#173b60] active:scale-[0.98]" onClick={openNew}>＋ إضافة منتج</button>
      </div>

      {(error || notice) && <p className={`mt-4 rounded-xl px-4 py-3 text-sm ${error ? 'border border-red-200 bg-red-50 text-red-800' : 'border border-emerald-200 bg-emerald-50 text-emerald-800'}`} role={error ? 'alert' : 'status'}>{error || notice}</p>}

      <div className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)] dark:border-slate-700 dark:bg-[#0b2035]">
        <p className="mb-2 text-sm font-extrabold text-[#0f2a47] dark:text-slate-100">ما نوع الباركود الذي تريد تسجيله؟</p>
        <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          <button type="button" aria-pressed={barcodeTarget === 'unit'} onClick={() => setBarcodeTarget('unit')} className={`min-h-10 rounded-lg px-2 text-xs font-extrabold transition sm:text-sm ${barcodeTarget === 'unit' ? 'bg-white text-[#0f2a47] shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}>باركود الحبة</button>
          <button type="button" aria-pressed={barcodeTarget === 'carton'} onClick={() => setBarcodeTarget('carton')} className={`min-h-10 rounded-lg px-2 text-xs font-extrabold transition sm:text-sm ${barcodeTarget === 'carton' ? 'bg-white text-[#0f2a47] shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}>باركود الكرتون</button>
        </div>
        <p className="mb-3 text-xs leading-5 text-slate-500">{barcodeTarget === 'carton' ? 'اختر هذا الخيار عند مسح ملصق الكرتون. لن يُسجَّل هذا الرقم كأنه باركود الحبة.' : 'اختر هذا الخيار لمسح باركود الوحدة التي تبيعها بالحبة.'}</p>
        <BarcodeScanner onResult={handleBarcode} onError={(message) => setError(message)} label={barcodeTarget === 'carton' ? 'مسح باركود الكرتون' : 'مسح باركود الحبة'} />
      </div>

      {loading && <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600" role="status">جارٍ تحميل المنتجات...</p>}
      <div className="mt-3 rounded-2xl border border-blue-100 bg-blue-50/70 px-4 py-3 text-sm leading-6 text-blue-950">
        <strong>مثال:</strong> إذا كان الكرتون يحتوي 24 حبة، سجّل عدد الحبات 24 وباركود الكرتون في خانته. المخزون يُحسب بالحبات؛ شراء كرتون يضيف 24 حبة وبيعه يخصم 24 حبة.
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto]">
        <input aria-label="البحث في المنتجات بالاسم أو الباركود أو التصنيف" className="min-h-12 rounded-xl border border-slate-300 bg-white px-4 shadow-sm transition placeholder:text-slate-400 focus:border-[#e8590c] focus:ring-2 focus:ring-orange-100 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="بحث بالاسم أو الباركود أو التصنيف" value={search} onChange={(event) => setSearch(event.target.value)} />
        <label className="flex min-h-12 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold">
          <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
          إظهار المؤرشفة
        </label>
      </div>

      {formOpen ? (
        <section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_4px_18px_rgba(15,34,56,0.035)] sm:p-5 dark:border-slate-700 dark:bg-[#0b2035]">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="font-bold">{editing ? 'تعديل المنتج' : 'منتج جديد'}</h2>
            <button type="button" className="min-h-10 rounded-lg px-3 text-sm font-bold text-slate-500 hover:bg-slate-100" onClick={() => {
              setFormOpen(false)
              setEditing(null)
              setDraft(defaultDraft)
              setError('')
            }}>إغلاق</button>
          </div>
          {editing && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-slate-100">تعديل بيانات الصنف لا يغيّر رصيد المخزون أو وحدة التخزين. استخدم فاتورة شراء أو تسوية الجرد لتعديل الكمية.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <input className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="اسم المنتج" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">باركود الحبة (اختياري إذا لم يكن لها باركود)</span>
              <input className="min-h-12 w-full rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="امسح أو أدخل باركود الحبة" value={draft.unitBarcode} onChange={(event) => setDraft({ ...draft, unitBarcode: event.target.value, barcode: event.target.value })} />
            </label>
            {draft.unit === 'piece' && (
              <label className="block">
                <span className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">باركود الكرتون (اختياري)</span>
                <input className="min-h-12 w-full rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="امسح أو أدخل باركود الكرتون" value={draft.cartonBarcode} onChange={(event) => setDraft({ ...draft, cartonBarcode: event.target.value })} />
              </label>
            )}
            <input className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="التصنيف" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} />
            <select disabled={Boolean(editing)} className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47] disabled:opacity-60" value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value as Product['unit'] })}>
              <option value="piece">مخزون بالقطعة</option>
              <option value="gram">مخزون بالجرام (الأسعار والتكلفة للكيلو)</option>
            </select>
            <input disabled={Boolean(editing)} inputMode="numeric" className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47] disabled:opacity-60" placeholder={editing ? "المخزون الحالي (يُعدّل عبر الشراء أو الجرد)" : "الكمية الافتتاحية"} value={draft.quantity} onChange={(event) => setDraft({ ...draft, quantity: event.target.value })} />
            {draft.unit === 'piece' && <input inputMode="numeric" className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="عدد الحبات في الكرتون" value={draft.unitsPerCarton} onChange={(event) => setDraft({ ...draft, unitsPerCarton: event.target.value })} />}
            <input inputMode="numeric" className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder={draft.unit === "gram" ? "تكلفة الكيلو (ر.ي)" : "تكلفة الحبة (ر.ي)"} value={draft.cost} onChange={(event) => setDraft({ ...draft, cost: event.target.value })} />
            <input inputMode="numeric" className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder={draft.unit === "gram" ? "سعر بيع الكيلو (ر.ي)" : "سعر بيع الحبة (ر.ي)"} value={draft.retailPrice} onChange={(event) => setDraft({ ...draft, retailPrice: event.target.value })} />
            {draft.unit === 'gram' && (
              <>
                <input inputMode="numeric" className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="سعر بيع نصف كيلو (اختياري)" value={draft.halfKgPrice} onChange={(event) => setDraft({ ...draft, halfKgPrice: event.target.value })} />
                <input inputMode="numeric" className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="سعر بيع ربع كيلو (اختياري)" value={draft.quarterKgPrice} onChange={(event) => setDraft({ ...draft, quarterKgPrice: event.target.value })} />
              </>
            )}
            <input inputMode="numeric" className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder={draft.unit === "gram" ? "سعر جملة الكيلو (ر.ي)" : "سعر جملة الحبة (ر.ي)"} value={draft.wholesalePrice} onChange={(event) => setDraft({ ...draft, wholesalePrice: event.target.value })} />
            <input inputMode="numeric" className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="حد تنبيه النقص" value={draft.reorderLevel} onChange={(event) => setDraft({ ...draft, reorderLevel: event.target.value })} />
            {(store.activity === 'clothing' || store.activity === 'mixed') && (
              <>
                <input className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="المقاس" value={draft.size} onChange={(event) => setDraft({ ...draft, size: event.target.value })} />
                <input className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="اللون" value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.target.value })} />
              </>
            )}
            {(store.activity === 'electronics' || store.activity === 'mixed') && (
              <>
                <input className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="الرقم التسلسلي" value={draft.serialNumber} onChange={(event) => setDraft({ ...draft, serialNumber: event.target.value })} />
                <input className="min-h-12 rounded-xl border px-3 dark:border-slate-700 dark:bg-[#0f2a47]" placeholder="الضمان" value={draft.warranty} onChange={(event) => setDraft({ ...draft, warranty: event.target.value })} />
              </>
            )}
          </div>
          <div className="mt-5 flex gap-3">
            <button type="button" disabled={busy !== null} className="min-h-12 rounded-xl bg-[#0f2a47] px-5 text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={save}>{busy === 'save' ? 'جارٍ الحفظ...' : 'حفظ'}</button>
            <button type="button" disabled={busy !== null} className="min-h-12 rounded-2xl border px-5 disabled:opacity-50" onClick={() => { setEditing(null); setFormOpen(false); setDraft(defaultDraft); setError('') }}>إلغاء</button>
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
              <article key={product.id} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_3px_14px_rgba(15,34,56,0.035)] transition hover:border-orange-200 hover:shadow-[0_8px_22px_rgba(15,42,71,0.065)] dark:border-slate-700 dark:bg-[#0b2035]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-[#0f2a47] dark:text-slate-100">{product.name}</h2>
                    <p className="mt-1 text-sm text-slate-500">{product.category || 'بدون تصنيف'} · المخزون {product.quantity} · التجزئة {formatMoney(product.retailPrice)} · الجملة {formatMoney(product.wholesalePrice)}</p>
                    {(product.unitBarcode || product.barcode || product.cartonBarcode) && (
                      <p className="mt-1 text-xs text-slate-500">
                        {product.unitBarcode || product.barcode ? `باركود الحبة: ${product.unitBarcode || product.barcode}` : ''}
                        {product.cartonBarcode ? ` · باركود الكرتون: ${product.cartonBarcode}` : ''}
                      </p>
                    )}
                    {product.quantity <= product.reorderLevel && <p className="mt-1 text-sm font-bold text-amber-700">تنبيه نقص المخزون</p>}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => openEdit(product)}>تعديل</button>
                    {!product.archived && <button type="button" disabled={busy !== null} className="min-h-11 rounded-xl border border-red-300 px-3 text-red-700 disabled:opacity-50" onClick={() => void archive(product)}>أرشفة</button>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#0b2035]">
        <h2 className="font-bold">استيراد المنتجات من CSV</h2>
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
            <button type="button" disabled={busy !== null || csvPreview.some((row) => row.error)} className="mt-4 min-h-12 rounded-2xl bg-[#0f2a47] px-5 text-white disabled:opacity-40" onClick={confirmCsvImport}>{busy === 'import' ? 'جارٍ استيراد المنتجات...' : 'حفظ الاستيراد'}</button>
          </>
        )}
      </section>
    </main>
  )
}
