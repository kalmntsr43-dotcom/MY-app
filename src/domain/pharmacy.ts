import { parseIntegerAmount } from './money'
import type { Product } from './types'

export const categories = ['دواء', 'مستلزمات طبية', 'عناية شخصية', 'تجميل', 'عام']
export const columns = {
  name: 'الاسم التجاري',
  category: 'التصنيف',
  price: 'سعر الوحدة الأساسية',
  barcode: 'الباركود',
  base: 'الوحدة الأساسية',
  minimum: 'حد الطلب',
  shelf: 'الرف',
  scientific: 'الاسم العلمي',
  ingredient: 'المادة الفعالة',
  strength: 'التركيز',
  form: 'الشكل الدوائي',
  maker: 'الشركة',
  storage: 'التخزين',
  rule: 'ضابط الصرف',
  source: 'مرجع التحقق',
  middle: 'وحدة وسطى',
  factor: 'عدد الوحدات الأساسية في الوسطى',
  pack: 'وحدة التعبئة',
  count: 'عدد الوحدات في التعبئة',
  split: 'السماح بالتجزئة',
}
export type Definition = Partial<Record<keyof typeof columns, string>>
export const rules = ['غير متحقق', 'يتطلب وصفة', 'مسموح دون وصفة']
export type Unit = { label: string; factor: number }
export type Lot = {
  id: string
  productId: string
  number: string
  expires: string
  made?: string
  serial?: string | null
  status: 'active' | 'held' | 'recalled' | 'damaged'
  quantity: number
  cost?: number
  supplierId?: string
  purchaseId?: string
  purchaseLineId?: string
  invoice?: string
  location?: string
  original?: string
}
export type Picked = { lot: string; quantity: number }
export type Scan = { barcode: string; number?: string; expires?: string; serial?: string }

export function positive(value: string | number) {
  const n = parseIntegerAmount(value)
  if (n <= 0) throw new Error('أدخل عدداً صحيحاً موجباً')
  return n
}
export function multiply(a: number, b: number) {
  const result = a * b
  if (![a, b, result].every((n) => Number.isSafeInteger(n) && n > 0)) throw new Error('كمية أو سعر غير صالح')
  return result
}
export function units(d: Definition, all = false): Unit[] {
  const result = [{ label: d.base || 'عبوة', factor: 1 }]
  function append(label?: string, count?: string) {
    if (!label && !count) return
    if (!label || !count || positive(count) < 2 || result.some((u) => u.label === label))
      throw new Error('راجع أسماء وحدات التعبئة ومعاملاتها')
    result.push({ label, factor: multiply(result.at(-1)!.factor, positive(count)) })
  }
  append(d.middle, d.factor)
  append(d.pack, d.count)
  return all || d.split === 'نعم' ? result : result.slice(-1)
}

export function definition(input: Definition) {
  const d: Definition = {}
  for (const k of Object.keys(columns) as (keyof Definition)[]) {
    const v = input[k]?.trim()
    if (v && v.length > 160) throw new Error('تجاوز الحقل ١٦٠ حرفاً')
    if (v) d[k] = v
  }
  d.category ||= categories[0]
  d.base ||= 'عبوة'
  d.rule ||= d.category === 'دواء' ? rules[0] : 'منتج عام'
  d.split ||= 'لا'
  if (!d.name || !categories.includes(d.category)) throw new Error('راجع الاسم والتصنيف')
  if (!['نعم', 'لا'].includes(d.split) || (d.split === 'نعم' && !d.source))
    throw new Error('التجزئة تحتاج مرجع تحقق')
  if (
    d.category === 'دواء'
      ? !rules.includes(d.rule) || (d.rule !== rules[0] && !d.source)
      : d.rule !== 'منتج عام'
  )
    throw new Error('راجع ضابط الصرف ومرجع التحقق')
  const price = positive(d.price || '')
  const minimum = parseIntegerAmount(d.minimum || '0')
  if (minimum < 0) throw new Error('حد طلب غير صالح')
  const pack = units(d, true).at(-1)!
  multiply(price, pack.factor)
  const { name, barcode, category, ...attributes } = d
  for (const key of ['count', 'factor'] as const)
    if (attributes[key]) attributes[key] = String(positive(attributes[key]!))
  return {
    name,
    category,
    barcode,
    unit: 'piece' as const,
    quantity: 0,
    stockValue: 0,
    lastKnownCost: 0,
    retailPrice: price,
    wholesalePrice: price,
    unitsPerCarton: pack.factor,
    reorderLevel: minimum,
    archived: false,
    attributes: { ...attributes, price: String(price), minimum: String(minimum), pharmacy: '1' },
  }
}
type Identity = Pick<Product, 'name' | 'attributes' | 'category' | 'barcode'>
export function identity(p: Identity) {
  const a = p.attributes
  return JSON.stringify(
    [p.name, a?.strength, a?.form, a?.maker, a?.base, a?.middle, a?.factor, a?.pack, a?.count].map(
      (v) => v?.trim().toLowerCase() || '',
    ),
  )
}
function searchText(p: Product) {
  const a = p.attributes
  return [p.name, p.barcode, a?.strength, a?.scientific, a?.maker, a?.ingredient, a?.form]
    .join(' ')
    .toLowerCase()
}

export function matches(p: Product, query: string) {
  return searchText(p).includes(query.trim().toLowerCase())
}

export function pharmacySearch(products: readonly Product[]) {
  const index = products.map(product => ({ product, text: searchText(product) }))
  return (query: string, limit = Infinity) => {
    const needle = query.trim().toLowerCase()
    const found: Product[] = []
    for (const { product, text } of index) {
      if (found.length >= limit) break
      if (text.includes(needle)) found.push(product)
    }
    return found
  }
}
// Accept only exact calendar dates, not Date.parse's normalized invalid dates.
function calendarDay(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return Number.NaN
  const timestamp = Date.parse(value + 'T00:00:00.000Z')
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0,10) === value
    ? timestamp : Number.NaN
}

export function days(expires: string, today: string) {
  return (calendarDay(expires) - calendarDay(today)) / 86400000
}
export function eligible(l: Lot, today: string) {
  return l.status === 'active' && days(l.expires, today) > 0 &&
    Number.isSafeInteger(l.quantity) && l.quantity > 0
}
export function allocate(
  p: Product,
  lots: Lot[],
  today: string,
  quantity: number,
  factor: number,
  scan?: Scan,
) {
  if (
    !today ||
    p.archived ||
    p.attributes?.pharmacy !== '1' ||
    (p.category === 'دواء' && (p.attributes.rule !== rules[2] || !p.attributes.source))
  )
    throw new Error('الصرف متوقف بانتظار التحقق من متطلبات الصرف')
  if (!units(p.attributes).some((u) => u.factor === factor)) throw new Error('التجزئة غير معتمدة')
  let remaining = multiply(positive(quantity), factor)
  const picks: Picked[] = []
  const sorted = lots
    .filter((l) => l.productId === p.id && eligible(l, today))
    .sort(
      (a, b) =>
        a.expires.localeCompare(b.expires) ||
        (scan?.serial ? Number(b.serial === scan.serial) - Number(a.serial === scan.serial) : 0) ||
        a.id.localeCompare(b.id),
    )
  const tracked = scan?.serial && lots.find((l) => l.productId === p.id && l.serial === scan.serial)
  if (scan?.serial && !tracked) throw new Error('الرقم التسلسلي غير مسجل ضمن تشغيلات هذا الصنف')
  for (const lot of sorted) {
    const take = Math.min(remaining, Math.floor(lot.quantity / factor) * factor)
    if (!take) continue
    if ((lot.serial && lot.serial !== scan?.serial) || (tracked && tracked.id !== lot.id))
      throw new Error('امسح الرقم التسلسلي للعبوة المخصصة قبل صرفها')
    if (
      scan &&
      (scan.barcode !== p.barcode ||
        (scan.number && scan.number !== lot.number) ||
        (scan.expires && scan.expires !== lot.expires) ||
        (scan.serial && (quantity !== 1 || factor !== p.unitsPerCarton)))
    ) {
      throw new Error('بيانات الرمز لا تطابق التشغيلة الأقرب أو العبوة الكاملة')
    }
    picks.push({ lot: lot.id, quantity: take })
    remaining -= take
    if (!remaining) break
  }
  if (remaining) throw new Error('لا توجد كمية صالحة كافية بهذه الوحدة')
  return picks
}

// GS1 element strings. Variable length fields terminate with FNC1 (ASCII GS).
export function decodeScan(raw: string): Scan {
  let s = raw.trim()
  if (s.startsWith('\x1d')) s = s.slice(1)
  if (!/^(\]d2|\(01\)|01\d{14}(?:10|17|21))/.test(s)) return { barcode: s }
  s = s.replace(/^\]d2/, '').replace(/\((01|10|17|21)\)/g, '\x1d$1')
  const fields: Record<string, string> = {}
  const invalid = () => new Error('رمز GS1 غير مكتمل أو غير مدعوم')
  while (s) {
    if (s.startsWith('\x1d')) s = s.slice(1)
    const ai = s.slice(0, 2)
    s = s.slice(2)
    if (fields[ai] || !['01', '10', '17', '21'].includes(ai)) throw invalid()
    const size = ai === '01' ? 14 : ai === '17' ? 6 : s.split('\x1d')[0].length
    const value = s.slice(0, size)
    if (!size || size > 20 || size !== value.length || ((ai === '01' || ai === '17') && !/^\d+$/.test(value)))
      throw invalid()
    fields[ai] = value
    s = s.slice(size)
  }
  const barcode = fields['01']
  if (!barcode || [...barcode].reduce((sum, n, i) => sum + Number(n) * (i % 2 ? 1 : 3), 0) % 10)
    throw invalid()
  const d = fields['17']
  let expires: string | undefined
  if (d) {
    const y = 2000 + Number(d.slice(0, 2)),
      m = Number(d.slice(2, 4)),
      day = Number(d.slice(4))
    const date = new Date(Date.UTC(y, day ? m - 1 : m, day))
    if (date.getUTCMonth() !== m - 1 || date.getUTCFullYear() !== y) throw invalid()
    expires = date.toISOString().slice(0, 10)
  }
  return { barcode, number: fields['10'], serial: fields['21'], expires }
}
