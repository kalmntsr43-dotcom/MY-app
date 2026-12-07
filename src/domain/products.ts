import { db } from '../data/db'
import { arabicDigitsToEnglish, parseIntegerAmount } from './money'
import type { EntityId, Product } from './types'
import { calculatePerKilogramLineTotal } from './quantity'

export type ProductInput = Omit<Product, 'id' | 'storeId' | 'createdAt' | 'updatedAt'>

export async function listProducts(storeId: EntityId, includeArchived = false): Promise<Product[]> {
  const products = await db.products.where('storeId').equals(storeId).toArray()
  return products
    .filter((product) => includeArchived || !product.archived)
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'))
}

export async function saveProduct(storeId: EntityId, input: ProductInput, id?: EntityId): Promise<Product> {
  const timestamp = new Date().toISOString()
  if (!input.name.trim()) throw new Error('يرجى إدخال اسم المنتج')
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 0) throw new Error('الكمية يجب أن تكون عدداً صحيحاً موجباً')
  if (!Number.isSafeInteger(input.retailPrice) || input.retailPrice < 0) throw new Error('سعر التجزئة غير صحيح')
  if (!Number.isSafeInteger(input.wholesalePrice) || input.wholesalePrice < 0) throw new Error('سعر الجملة غير صحيح')
  if (!Number.isSafeInteger(input.reorderLevel) || input.reorderLevel < 0) throw new Error('حد التنبيه غير صحيح')
  if (!Number.isSafeInteger(input.unitsPerCarton) || input.unitsPerCarton <= 0) throw new Error('عدد الحبات في الكرتون يجب أن يكون عدداً صحيحاً موجباً')

  if (input.barcode) {
    const duplicate = await db.products
      .where('storeId').equals(storeId)
      .filter((product) => product.barcode === input.barcode && product.id !== id)
      .first()
    if (duplicate) throw new Error('الباركود مستخدم لصنف آخر')
  }

  const existing = id ? await db.products.get(id) : undefined
  if (existing && existing.storeId !== storeId) throw new Error('الصنف لا ينتمي لهذا المحل')

  const product: Product = {
    ...existing,
    ...input,
    id: id ?? crypto.randomUUID(),
    storeId,
    name: input.name.trim(),
    barcode: input.barcode?.trim() || undefined,
    stockValue: input.quantity === 0 ? 0 : input.unit === 'gram' ? calculatePerKilogramLineTotal(input.quantity, input.lastKnownCost) : input.quantity * input.lastKnownCost,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  }
  await db.products.put(product)
  return product
}

export async function archiveProduct(storeId: EntityId, id: EntityId): Promise<void> {
  const product = await db.products.get(id)
  if (!product || product.storeId !== storeId) throw new Error('الصنف غير موجود')
  await db.products.put({ ...product, archived: true, updatedAt: new Date().toISOString() })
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

function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (char === '"') {
      quoted = !quoted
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
      else if (quantity < 0 || cost < 0 || retailPrice < 0 || wholesalePrice < 0) error = 'الأرقام يجب أن تكون موجبة'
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
  if (preview.some((row) => row.error)) throw new Error('يوجد أخطاء في ملف CSV؛ لم يتم حفظ أي صف')
  for (const row of preview) {
    await saveProduct(storeId, {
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
}
