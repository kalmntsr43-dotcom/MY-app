import { describe, expect, it } from 'vitest'
import { createInvoiceId, createSaleSubmissionSignature, filterPosProducts } from './posSearch'

const products = [
  { id: '1', name: 'سكر ناعم', unitBarcode: '62810001', cartonBarcode: 'C-100', extraField: 'مواد غذائية' },
  { id: '2', name: 'زيت طبخ', unitBarcode: '62810002', cartonBarcode: 'C-200', extraField: 'زيوت' },
]

describe('بحث أصناف نقطة البيع', () => {
  it('يعرض جميع الأصناف عند ترك البحث فارغاً', () => {
    expect(filterPosProducts(products, '  ')).toEqual(products)
  })

  it('يبحث بالاسم مع تجاهل المسافات واختلاف حالة الأحرف', () => {
    expect(filterPosProducts(products, '  سكر ').map((item) => item.id)).toEqual(['1'])
  })

  it('يبحث برقم باركود الحبة أو الكرتون', () => {
    expect(filterPosProducts(products, '62810002').map((item) => item.id)).toEqual(['2'])
    expect(filterPosProducts(products, 'C-100').map((item) => item.id)).toEqual(['1'])
  })

  it('يبحث في الوصف الإضافي للصنف', () => {
    expect(filterPosProducts(products, 'زيوت').map((item) => item.id)).toEqual(['2'])
  })

  it('يعيد قائمة فارغة عند عدم وجود تطابق', () => {
    expect(filterPosProducts(products, 'غير موجود')).toEqual([])
  })
})

describe('مرجع فاتورة البيع', () => {
  it('ينشئ مرجعاً واضحاً ويختلف عند اختلاف الجزء الفريد', () => {
    expect(createInvoiceId(1234, 'abcdef12-0000')).toBe('INV-1234-ABCDEF12')
    expect(createInvoiceId(1234, '12345678-0000')).not.toBe('INV-1234-ABCDEF12')
  })
})

describe('منع تكرار إرسال الفاتورة', () => {
  const request = {
    cart: [{ productId: 'p-1', saleMode: 'unit', qty: 2, unitPriceYer: 150 }],
    discount: 10,
    paid: 200,
    due: 90,
    customerId: 'c-1',
    wallet: 'نقد كاش',
  }

  it('يعطي نفس البصمة لنفس طلب البيع', () => {
    expect(createSaleSubmissionSignature(request)).toBe(createSaleSubmissionSignature(request))
  })

  it('يميز طلب البيع عند تغيير العميل أو المبلغ المدفوع أو محتوى السلة', () => {
    const original = createSaleSubmissionSignature(request)
    expect(createSaleSubmissionSignature({ ...request, customerId: 'c-2' })).not.toBe(original)
    expect(createSaleSubmissionSignature({ ...request, paid: 250 })).not.toBe(original)
    expect(createSaleSubmissionSignature({
      ...request,
      cart: [{ ...request.cart[0], qty: 3 }],
    })).not.toBe(original)
  })
})
