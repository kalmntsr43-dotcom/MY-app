import { normalizeSupplierInvoiceReference } from '../../domain/supplierInvoiceReference'
export { normalizeSupplierInvoiceReference } from '../../domain/supplierInvoiceReference'
import { csvRows } from '../../domain/products'
import { parseIntegerAmount, sumSafeIntegers } from '../../domain/money'
import { multiply, positive, units } from '../../domain/pharmacy'
import type { Product, ProductVariant, SaleQuantityUnit } from '../../domain/types'
import type { Line } from '../../data/pharmacyCloud'
import { calculatePurchaseLineTotal, getPurchaseUnits } from './purchaseDraft'

export const invoiceColumns = ['الصنف','الباركود','الكمية','الوحدة','التكلفة','الإجمالي','التشغيلة','الصلاحية','الإنتاج','موقع التخزين'] as const
export type ImportRow = { name: string; barcode: string; quantity: string; unit: string; cost: string; total: string; lot: string; expiry: string; made: string; location: string }
const fields: (keyof ImportRow)[] = ['name','barcode','quantity','unit','cost','total','lot','expiry','made','location']
const norm = (v: unknown) => String(v ?? '').trim().replace(/\s+/g,' ')
// Normalize headers only. Original product names, barcodes, lot and supplier
// references retain their exact imported spelling and leading zeros.
const headerKey=(value:unknown)=>norm(value).normalize('NFKC').toLowerCase()
  .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'')
  .replace(/[\u0640\u064b-\u065f\u0670]/g,'')
  .replace(/[أإآٱ]/g,'ا').replace(/\s+/g,' ').trim().replace(/[:：.]$/,'').trim()
const aliasGroups: Record<keyof ImportRow,string[]> = {
  name:['الصنف','اسم الصنف','اسم المنتج','المنتج','الدواء','اسم الدواء','البيان','الوصف','وصف الصنف','المادة','اسم المادة','اسم السلعة','product','product name','item name','item','description','item description','article'],
  barcode:['الباركود','باركود','رمز الباركود','الرمز الشريطي','barcode','bar code','ean','upc'],
  quantity:['الكمية','كمية','العدد','عدد','عدد الوحدات','quantity','qty','qtty','count'],
  unit:['الوحدة','وحدة','وحدة الشراء','وحدة القياس','نوع الوحدة','unit','uom','unit of measure'],
  cost:['التكلفة','تكلفة الوحدة','سعر الوحدة','سعر الشراء','تكلفة الوحدة الأساسية','سعر الحبة','سعر القطعة','price','unit cost','unit price','purchase price','rate'],
  total:['الإجمالي','إجمالي البند','إجمالي الصنف','اجمالي','المبلغ','قيمة البند','القيمة الإجمالية','إجمالي المبلغ','line total','total','amount','line amount','extended price'],
  lot:['التشغيلة','رقم التشغيلة','رقم الدفعة','الدفعة','batch','batch no','batch number','lot','lot no','lot number'],
  expiry:['الصلاحية','تاريخ الصلاحية','تاريخ الانتهاء','انتهاء الصلاحية','expiry','expiry date','expiration date','exp date'],
  made:['الإنتاج','تاريخ الإنتاج','تاريخ التصنيع','production','production date','manufacture date','mfg date'],
  location:['موقع التخزين','location','storage location'],
}
const aliases=new Map<string,keyof ImportRow>()
for(const key of fields) for(const label of aliasGroups[key]) aliases.set(headerKey(label),key)
export function invoiceColumn(value:unknown):keyof ImportRow|undefined {return aliases.get(headerKey(value))}
export function invoiceHeader(cells: unknown[]): (keyof ImportRow)[] | null {
  const keys = cells.map(invoiceColumn)
  if (keys.some(k=>!k) || new Set(keys).size!==keys.length || !['name','quantity','unit','cost','total'].every(k=>keys.includes(k as keyof ImportRow))) return null
  return keys.filter((key): key is keyof ImportRow => key !== undefined)
}
export function parseInvoiceTable(sheet: unknown[][]): ImportRow[] {
  const rows = sheet.filter(row=>row.some(v=>norm(v)))
  if (rows.length<2 || rows.length>101) throw new Error('اختر فاتورة تضم من 1 إلى 100 بند')
  const keys=invoiceHeader(rows[0])
  if (!keys) throw new Error('تعذر تمييز أعمدة الفاتورة. استخدم النموذج المرفق أو أدخل البنود يدوياً.')
  return rows.slice(1).map((cells,index)=>{
    if(cells.slice(keys.length).some(v=>norm(v))) throw new Error('عمود بلا عنوان في السطر '+(index+2))
    const result=Object.fromEntries(fields.map(k=>[k,''])) as ImportRow
    keys.forEach((key,i)=>{
      if((key==='barcode'||key==='lot') && typeof cells[i]==='number') throw new Error('احفظ الباركود والتشغيلة كنص لحماية الأصفار')
      const v=cells[i]
      result[key]=v instanceof Date ? v.toISOString().slice(0,10) : norm(v)
    })
    if(!result.name && !result.barcode) throw new Error('صنف غير محدد في السطر '+(index+2))
    if(fields.some(k=>result[k].length>200)) throw new Error('حقل طويل غير صالح في السطر '+(index+2))
    return result
  })
}
export async function readInvoiceFile(file: File): Promise<ImportRow[]> {
  if (file.size<=0 || file.size>8_000_000) throw new Error('اختر ملفاً لا يتجاوز 8 ميجابايت')
  if (/\.(png|jpe?g|webp)$/i.test(file.name)) return (await import('./invoiceOcr')).readInvoiceImage(file)
  if (/\.pdf$/i.test(file.name)) return (await import('./readInvoicePdf')).readInvoicePdf(file)
  if (/\.xlsx$/i.test(file.name)) return parseInvoiceTable(await (await import('read-excel-file/browser')).readSheet(file))
  if (/\.csv$/i.test(file.name)) return parseInvoiceTable(csvRows((await file.text()).replace(/^\uFEFF/,'')))
  throw new Error('اختر PDF أو صورة JPG/PNG/WEBP أو Excel أو CSV')
}
export function matchedProduct(row: ImportRow, products: Product[]): string {
  const eligible=products.filter(p=>!p.archived)
  const matches=eligible.filter(p=>row.barcode ? [p.barcode,p.unitBarcode,p.cartonBarcode].includes(row.barcode) :
    [p.name,[p.name,p.attributes?.strength,p.attributes?.form].filter(Boolean).join(' ')].some(n=>norm(n).toLowerCase()===norm(row.name).toLowerCase()))
  return matches.length===1?matches[0].id:''
}
const unitMap: Record<string,SaleQuantityUnit> = {'حبة':'piece','قطعة':'piece','كرتون':'carton','كيلو':'kilogram','كيلوغرام':'kilogram','نصف كيلو':'half_kilogram','ربع كيلو':'quarter_kilogram','جرام':'gram',piece:'piece',carton:'carton',kg:'kilogram',g:'gram'}
export type ReviewRow = ImportRow & { productId: string; variantId: string }
export type RetailImportLine = { productId:string; variantId?:string; quantity:string; unit:SaleQuantityUnit; unitCost:string }
function validDate(v:string) {return /^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v}
export function validateImportRow(row: ReviewRow, products: Product[], variants: ProductVariant[], pharmacy: boolean, today: string): { retail?: RetailImportLine; pharmacy?: Line; total:number } {
  const product=products.find(p=>p.id===row.productId&&!p.archived)
  if(!product) throw new Error('طابق الصنف أو عرّفه أولاً')
  const quantity=positive(row.quantity)
  const cost=parseIntegerAmount(row.cost)
  const total=parseIntegerAmount(row.total)
  if(cost<0||total<0) throw new Error('التكلفة أو الإجمالي غير صالح')
  if(pharmacy){
    if(product.attributes?.pharmacy!=='1') throw new Error('الصنف ليس تعريفاً صيدلياً')
    const choice=units(product.attributes||{}).find(u=>norm(u.label)===norm(row.unit))
    if(!choice) throw new Error('اختر وحدة توريد مسجلة')
    if(cost<=0 || multiply(multiply(quantity,choice.factor),cost)!==total) throw new Error('الإجمالي لا يطابق تكلفة الوحدة الأساسية ومعامل التعبئة')
    if(!row.lot.trim()||row.lot.length>100||!validDate(row.expiry)||row.expiry<=today||(row.made&&(!validDate(row.made)||row.made>today||row.made>=row.expiry))) throw new Error('راجع التشغيلة والصلاحية والإنتاج')
    return {pharmacy:{productId:product.id,quantity,factor:choice.factor,price:cost,number:row.lot.trim(),expires:row.expiry,made:row.made,location:row.location},total}
  }
  const unit=unitMap[norm(row.unit).toLowerCase()]
  if(!unit||!getPurchaseUnits(product.unit).includes(unit)) throw new Error('وحدة الشراء غير مطابقة للصنف')
  const active=variants.filter(v=>v.productId===product.id&&!v.archived)
  const variant=active.find(v=>v.id===row.variantId)
  if((active.length&&!variant)||(row.variantId&&!variant)) throw new Error('حدد خيار الصنف الصحيح')
  if(variant&&unit!=='piece') throw new Error('اختر الحبة للخيار')
  if(calculatePurchaseLineTotal(quantity,cost,unit)!==total) throw new Error('إجمالي البند لا يطابق الكمية والتكلفة؛ راجع الخصم أو الضريبة')
  return {retail:{productId:product.id,variantId:variant?.id,quantity:String(quantity),unit,unitCost:String(cost)},total}
}
export function checkInvoiceTotal(lines: {total:number}[], declared: string) {
  const amount=parseIntegerAmount(declared)
  if(!lines.length||amount!==sumSafeIntegers(lines.map(l=>l.total))) throw new Error('مجموع البنود لا يطابق إجمالي فاتورة المورد')
  return amount
}

/** One stable purchase key for a confirmed supplier reference on every device.
 * Uses the existing purchase idempotency contract; no new ledger operation. */
export async function importedPurchaseKey(storeId:string,supplierId:string,reference:string):Promise<string>{
  if(!storeId||!supplierId||!reference.trim())throw new Error('حدد المحل والمورد ورقم الفاتورة')
  const input=JSON.stringify(['purchase-invoice-v1',storeId,supplierId,normalizeSupplierInvoiceReference(reference)])
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))).slice(0,16)
  bytes[6]=(bytes[6]&15)|80
  bytes[8]=(bytes[8]&63)|128
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}
