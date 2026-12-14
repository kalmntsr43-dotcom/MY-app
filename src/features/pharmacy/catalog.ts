import { db } from '../../data/db'
import { columns, definition, identity, type Definition } from '../../domain/pharmacy'
import { csvRows, saveProduct } from '../../domain/products'
import type { Product } from '../../domain/types'

export function preview(rows: Definition[], existing: Product[]) {
  if (!rows.length || rows.length > 500) throw new Error('اختر ملفاً يضم من ١ إلى ٥٠٠ صف')
  const keys = new Set(existing.map(identity))
  const codes = new Set(existing.flatMap((p) => [p.barcode, p.unitBarcode, p.cartonBarcode]).filter(Boolean))
  return rows.map((row) => {
    try {
      const product = definition(row)
      const key = identity(product)
      if (keys.has(key) || (product.barcode && codes.has(product.barcode)))
        throw new Error('الصنف أو الباركود مكرر')
      keys.add(key)
      if (product.barcode) codes.add(product.barcode)
      return { row, product, error: '' }
    } catch (e) {
      return { row, error: e instanceof Error ? e.message : 'بيانات غير صالحة' }
    }
  })
}
export function parseSheet(sheet: unknown[][]): Definition[] {
  const [header, ...rows] = sheet
  const keys = header?.map((h) =>
    (Object.keys(columns) as (keyof Definition)[]).find((k) => columns[k] === String(h).trim()),
  )
  if (
    !keys?.includes('name') ||
    !keys.includes('price') ||
    keys.includes(undefined) ||
    new Set(keys).size !== keys.length
  ) {
    throw new Error('استخدم عناوين النموذج دون تكرار مع الاسم التجاري وسعر الوحدة الأساسية')
  }
  return rows.map((cells) => {
    if (cells.length > keys.length) throw new Error('يوجد عمود بلا عنوان')
    if (typeof cells[keys.indexOf('barcode')] === 'number')
      throw new Error('احفظ الباركود كنص في Excel لحماية الأصفار')
    return Object.fromEntries(keys.map((k, i) => [k, String(cells[i] ?? '').trim()]))
  })
}
export async function importSheet(file: File) {
  if (file.size > 2_000_000) throw new Error('الحد الأقصى للملف ٢ ميجابايت')
  if (/\.xlsx$/i.test(file.name))
    return parseSheet(await (await import('read-excel-file/browser')).readSheet(file))
  if (!/\.csv$/i.test(file.name)) throw new Error('اختر CSV أو XLSX')
  return parseSheet(csvRows(await file.text()))
}
export function saveDefinitions(storeId: string, rows: Definition[]) {
  return db.transaction(
    'rw',
    [db.dayCloses, db.stores, db.products, db.productVariants, db.stockMovements, db.syncOutbox],
    async () => {
      const store = await db.stores.get(storeId)
      if (store?.activity !== 'pharmacy' || !['owner', 'manager'].includes(store.role))
        throw new Error('غير مصرح بإدارة الصيدلية')
      const checked = preview(rows, await db.products.where('storeId').equals(storeId).toArray())
      const saved: Product[] = []
      for (const item of checked) {
        if (!item.product) throw new Error(item.error)
        saved.push(await saveProduct(storeId, item.product))
      }
      return saved
    },
  )
}
