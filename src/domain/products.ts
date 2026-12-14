import { normalizeProductOptionals } from './productOptionals'
import { db } from '../data/db'
import { enqueueSyncEvent } from '../data/syncOutbox'
import { arabicDigitsToEnglish, parseIntegerAmount } from './money'
import type { EntityId, Product, StockMovement } from './types'
import { calculatePackageLineTotal, calculatePerKilogramLineTotal } from './quantity'
import { adenDateKey } from './ledger'
import { isPostingDateClosed } from './closing'

export type ProductInput = Omit<Product, 'id' | 'storeId' | 'createdAt' | 'updatedAt'>

export async function listProducts(storeId: EntityId, includeArchived = false): Promise<Product[]> {
  const products = await db.products.where('storeId').equals(storeId).toArray()
  return products
    .filter((product) => includeArchived || !product.archived)
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'))
}

async function saveProductInTransaction(
  storeId: EntityId,
  input: ProductInput,
  id?: EntityId,
): Promise<Product> {
  // Existing devices may already contain product rows downloaded before
  // optional SQL fields were normalized. Repair their shape on next edit.
  input = normalizeProductOptionals(input)
  const timestamp = new Date().toISOString()
  if (!input.name.trim()) throw new Error('يرجى إدخال اسم المنتج')
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 0) throw new Error('الكمية يجب أن تكون عدداً صحيحاً غير سالب')
  if (!Number.isSafeInteger(input.lastKnownCost) || input.lastKnownCost < 0) throw new Error('تكلفة الوحدة غير صحيحة')
  if (!Number.isSafeInteger(input.retailPrice) || input.retailPrice < 0) throw new Error('سعر التجزئة غير صحيح')
  if (!Number.isSafeInteger(input.wholesalePrice) || input.wholesalePrice < 0) throw new Error('سعر الجملة غير صحيح')
  if (input.retailPriceHalfKg !== undefined && (!Number.isSafeInteger(input.retailPriceHalfKg) || input.retailPriceHalfKg < 0)) throw new Error('سعر نصف الكيلو غير صحيح')
  if (input.retailPriceQuarterKg !== undefined && (!Number.isSafeInteger(input.retailPriceQuarterKg) || input.retailPriceQuarterKg < 0)) throw new Error('سعر ربع الكيلو غير صحيح')
  if (!Number.isSafeInteger(input.reorderLevel) || input.reorderLevel < 0) throw new Error('حد التنبيه غير صحيح')
  if (!Number.isSafeInteger(input.unitsPerCarton) || input.unitsPerCarton <= 0) throw new Error('عدد الحبات في الكرتون يجب أن يكون عدداً صحيحاً موجباً')

  const normalizedUnitBarcode = input.unitBarcode?.trim() || input.barcode?.trim() || undefined
  const normalizedCartonBarcode = input.cartonBarcode?.trim() || undefined
  const normalizedBarcode = input.barcode?.trim() || normalizedUnitBarcode
  if (normalizedCartonBarcode && (normalizedUnitBarcode === normalizedCartonBarcode || normalizedBarcode === normalizedCartonBarcode)) {
    throw new Error('باركود الحبة والكرتون يجب أن يكونا مختلفين')
  }
  const submittedBarcodes = [...new Set([normalizedBarcode, normalizedUnitBarcode, normalizedCartonBarcode].filter((value): value is string => Boolean(value)))]
  if (submittedBarcodes.length > 0) {
    const duplicate = await db.products
      .where('storeId').equals(storeId)
      .filter((product) =>
        product.id !== id &&
        submittedBarcodes.some((code) =>
          code === product.barcode?.trim() || code === product.unitBarcode?.trim() || code === product.cartonBarcode?.trim()
        )
      )
      .first()
    if (duplicate) throw new Error('الباركود مستخدم لصنف آخر')
    const duplicateVariant = await db.productVariants
      .where('storeId').equals(storeId)
      .filter((variant) => Boolean(variant.barcode?.trim() && submittedBarcodes.includes(variant.barcode.trim())))
      .first()
    if (duplicateVariant) throw new Error('الباركود مستخدم لأحد خيارات المنتجات في هذا المحل')
  }

  const existing = id ? await db.products.get(id) : undefined
  if (id && !existing) throw new Error('الصنف المراد تعديله غير موجود')
  if (existing && existing.storeId !== storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
  if (existing && existing.unit !== input.unit) throw new Error('لا يمكن تغيير وحدة تخزين الصنف بعد إنشائه؛ أنشئ صنفاً جديداً بالوحدة الصحيحة')
  if (existing && existing.quantity !== input.quantity) throw new Error('لا تعدل المخزون من بيانات الصنف؛ استخدم فاتورة شراء أو تسوية الجرد')

  const openingDate = adenDateKey(new Date(timestamp))
  if (!existing && input.quantity > 0 && await isPostingDateClosed(storeId, openingDate)) {
    throw new Error('تم إقفال هذا اليوم أو فترة لاحقة؛ لا يمكن تسجيل رصيد مخزون افتتاحي')
  }

  const stockValue = existing
    ? existing.stockValue
    : input.quantity === 0
      ? 0
      : input.unit === 'gram'
        ? calculatePerKilogramLineTotal(input.quantity, input.lastKnownCost)
        : calculatePackageLineTotal(input.quantity, input.lastKnownCost)

  const product: Product = {
    ...existing,
    ...input,
    id: id ?? crypto.randomUUID(),
    storeId,
    name: input.name.trim(),
    barcode: normalizedBarcode,
    unitBarcode: normalizedUnitBarcode,
    cartonBarcode: normalizedCartonBarcode,
    stockValue,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  }
  await db.products.put(product)

  let openingMovement: StockMovement | undefined
  if (!existing && product.quantity > 0) {
    const dateKey = openingDate
    openingMovement = {
      id: crypto.randomUUID(),
      storeId,
      dateKey,
      productId: product.id,
      type: 'opening',
      quantityChange: product.quantity,
      costImpact: stockValue,
      carryingValueImpact: stockValue,
      referenceId: product.id,
      note: 'رصيد مخزون افتتاحي عند إنشاء الصنف',
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await db.stockMovements.put(openingMovement)
  }

  await enqueueSyncEvent({
    storeId,
    eventType: existing ? 'product.updated' : 'product.created',
    idempotencyKey: `product:${product.id}:${crypto.randomUUID()}`,
    payload: { schemaVersion: 1, product, openingMovement, baseProduct: existing ?? null },
  })

  return product
}

export async function saveProduct(storeId: EntityId, input: ProductInput, id?: EntityId): Promise<Product> {
  return db.transaction('rw', [db.dayCloses, db.products, db.productVariants, db.stockMovements, db.stores, db.syncOutbox], () =>
    saveProductInTransaction(storeId, input, id),
  )
}

export async function archiveProduct(storeId: EntityId, id: EntityId): Promise<void> {
  await db.transaction('rw', [db.products, db.productVariants, db.stores, db.syncOutbox], async () => {
    const product = await db.products.get(id)
    if (!product || product.storeId !== storeId) throw new Error('الصنف غير موجود')
    if (product.quantity !== 0 || product.stockValue !== 0) {
      throw new Error('لا يمكن أرشفة صنف لديه مخزون؛ صفّر رصيده عبر البيع أو التسوية أولاً')
    }
    const activeVariants = await db.productVariants
      .where('[storeId+productId]').equals([storeId, id])
      .filter((variant) => !variant.archived)
      .toArray()
    if (activeVariants.length > 0) {
      throw new Error('أرشف خيارات المنتج أولاً بعد تصفير مخزون كل خيار؛ لا يمكن إخفاء منتج مرتبط بخيارات نشطة')
    }
    const updatedAt = new Date().toISOString()
    const archived = { ...product, archived: true, updatedAt }
    await db.products.put(archived)
    await enqueueSyncEvent({
      storeId,
      eventType: 'product.archived',
      idempotencyKey: `product:archive:${id}:${crypto.randomUUID()}`,
      payload: { schemaVersion: 1, product: archived, baseProduct: product },
    })
  })
}
export interface CsvPreviewRow {
  line: number
  name: string
  quantity: number
  cost: number
  retailPrice: number
  wholesalePrice: number
  barcode: string
  category: string
  error?: string
}

export function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"'
        i += 1
      } else {
        quoted = !quoted
      }
    } else if (char === ',' && !quoted) {
      row.push(value.trim())
      value = ''
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i += 1
      row.push(value.trim())
      if (row.some((cell) => cell.length > 0)) rows.push(row)
      row = []
      value = ''
    } else {
      value += char
    }
  }
  if (quoted) throw new Error('علامات الاقتباس في ملف CSV غير مكتملة')
  if (value.length > 0 || row.length > 0) {
    row.push(value.trim())
    if (row.some((cell) => cell.length > 0)) rows.push(row)
  }
  return rows
}

export function normalizeCsvInteger(value: string): number {
  return parseIntegerAmount(arabicDigitsToEnglish(value))
}

export function previewProductCsv(text: string): CsvPreviewRow[] {
  const rows = csvRows(text.replace(/^\uFEFF/, ''))
  if (rows.length === 0) return []
  const first = rows[0].map((cell) => cell.trim().toLowerCase())
  const dataRows = first.includes('name') || first.includes('الاسم') ? rows.slice(1) : rows

  return dataRows.map((cells, index) => {
    const hasHeader = first.includes('name') || first.includes('الاسم')
    const get = (names: string[], fallbackIndex: number) => {
      if (hasHeader) {
        for (const name of names) {
          const headerIndex = first.findIndex((cell) => cell === name)
          if (headerIndex >= 0) return cells[headerIndex]?.trim() ?? ''
        }
      }
      return cells[fallbackIndex]?.trim() ?? ''
    }

    const name = get(['name', 'الاسم'], 0)
    const quantityValue = get(['quantity', 'الكمية'], 1)
    const costValue = get(['cost', 'تكلفة', 'التكلفة'], 2)
    const retailValue = get(['retail', 'سعر التجزئة', 'السعر'], 3)
    const wholesaleValue = get(['wholesale', 'سعر الجملة'], 4)
    const barcode = get(['barcode', 'الباركود'], 5)
    const category = get(['category', 'التصنيف'], 6)

    let quantity = 0
    let cost = 0
    let retailPrice = 0
    let wholesalePrice = 0
    let error: string | undefined
    try {
      quantity = normalizeCsvInteger(quantityValue || '0')
      cost = normalizeCsvInteger(costValue || '0')
      retailPrice = normalizeCsvInteger(retailValue || '0')
      wholesalePrice = normalizeCsvInteger(wholesaleValue || '0')
      if (!name) error = 'اسم المنتج مطلوب'
      else if (quantity < 0 || cost < 0 || retailPrice < 0 || wholesalePrice < 0) error = 'الأرقام يجب أن تكون أعداداً صحيحة غير سالبة'
    } catch {
      error = 'تنسيق رقم غير صحيح'
    }
    return {
      line: index + (hasHeader ? 2 : 1),
      name,
      quantity,
      cost,
      retailPrice,
      wholesalePrice,
      barcode,
      category,
      error,
    }
  })
}

export async function importProductCsv(storeId: EntityId, text: string): Promise<number> {
  const preview = previewProductCsv(text)
  if (preview.length === 0) throw new Error('ملف CSV لا يحتوي على منتجات')
  if (preview.some((row) => row.error)) throw new Error('يوجد أخطاء في ملف CSV؛ لم يتم حفظ أي صف')
  return db.transaction('rw', [db.dayCloses, db.products, db.productVariants, db.stockMovements, db.stores, db.syncOutbox], async () => {
    for (const row of preview) {
      await saveProductInTransaction(storeId, {
        name: row.name,
        barcode: row.barcode || undefined,
        category: row.category || undefined,
        quantity: row.quantity,
        unit: 'piece',
        unitsPerCarton: 1,
        stockValue: row.quantity * row.cost,
        lastKnownCost: row.cost,
        retailPrice: row.retailPrice,
        wholesalePrice: row.wholesalePrice,
        reorderLevel: 0,
        archived: false,
      })
    }
    return preview.length
  })
}
