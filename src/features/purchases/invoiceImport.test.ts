import { describe,it,expect } from 'vitest'
import type { Product } from '../../domain/types'
import { parseInvoiceTable,matchedProduct,validateImportRow,checkInvoiceTotal,invoiceColumns,importedPurchaseKey } from './invoiceImport'
const product:Product={id:'p',storeId:'s',createdAt:'',updatedAt:'',name:'أرز',barcode:'001',quantity:0,unit:'piece',unitsPerCarton:10,stockValue:0,lastKnownCost:0,retailPrice:200,wholesalePrice:150,reorderLevel:0,archived:false}
describe('invoice import is a draft, not a stock or financial write',()=>{
  const parsed=parseInvoiceTable([['الصنف','الباركود','الكمية','الوحدة','التكلفة','الإجمالي'],['أرز','001','2','كرتون','1000','2000']])[0]
  it('matches exact identity, preserves zeros and validates totals and units',()=>{
    expect(matchedProduct(parsed,[product])).toBe('p')
    expect(matchedProduct(parsed,[product,{...product,id:'p2'}])).toBe('')
    const row={...parsed,productId:'p',variantId:''}
    expect(validateImportRow(row,[product],[],false,'2026-12-14').retail).toEqual({productId:'p',variantId:undefined,quantity:'2',unit:'carton',unitCost:'1000'})
    expect(()=>validateImportRow({...row,total:'1999'},[product],[],false,'2026-12-14')).toThrow()
    expect(()=>validateImportRow({...row,unit:'كيلو'},[product],[],false,'2026-12-14')).toThrow()
    expect(()=>checkInvoiceTotal([{total:2000}],'1999')).toThrow()
    expect(checkInvoiceTotal([{total:2000}],'٢٠٠٠')).toBe(2000)
  })
  it('rejects lost barcode zeros and unidentified columns',()=>{
    expect(()=>parseInvoiceTable([[...invoiceColumns],['أرز',1,'2','حبة','100','200']])).toThrow()
    expect(()=>parseInvoiceTable([['الصنف','الكمية'],['أرز','2']])).toThrow()
  })
  it('requires valid pharmaceutical lots and explicit base-unit cost',()=>{
    const drug={...product,attributes:{pharmacy:'1',base:'حبة',pack:'علبة',count:'10',split:'لا'}}
    const row={...parsed,productId:'p',variantId:'',unit:'علبة',cost:'100',total:'2000',lot:'B01',expiry:'2028-12-31',made:'2026-01-01'}
    expect(validateImportRow(row,[drug],[],true,'2026-12-14').pharmacy).toMatchObject({factor:10,price:100,quantity:2,number:'B01'})
    expect(()=>validateImportRow({...row,expiry:'2026-12-14'},[drug],[],true,'2026-12-14')).toThrow()
    expect(()=>validateImportRow({...row,lot:''},[drug],[],true,'2026-12-14')).toThrow()
  })
})

it('keeps supplier invoice keys stable across retries and separated by shop and supplier',async()=>{
  const a=await importedPurchaseKey('s','supplier',' INV-001 ')
  expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(await importedPurchaseKey('s','supplier','inv-001')).toBe(a)
  expect(await importedPurchaseKey('s','supplier','IMP-٠٠١')).toBe(await importedPurchaseKey('s','supplier','IMP-001'))
  expect(await importedPurchaseKey('s','supplier','ＩＮＶ-۱۲۳')).toBe(await importedPurchaseKey('s','supplier','INV-123'))
  expect(await importedPurchaseKey('s','supplier','inv-1')).not.toBe(a)
  expect(await importedPurchaseKey('other','supplier','inv-001')).not.toBe(a)
  expect(await importedPurchaseKey('s','other','inv-001')).not.toBe(a)
})
