import { describe, expect, it } from 'vitest'
import { calculatePosCheckoutTotals, calculateRequiredStockUnits, createInvoiceId, createPosProductSearch, createSaleSubmissionSignature, filterPosProducts, findInsufficientStockProduct, getCartCheckoutDetails, shouldAcceptCameraBarcode, updateCartCheckoutDetails } from './posSearch'

const products = [
  { id: '1', name: 'سكر ناعم', unitBarcode: '62810001', cartonBarcode: 'C-100', extraField: 'مواد غذائية' },
  { id: '2', name: 'زيت طبخ', unitBarcode: '62810002', cartonBarcode: 'C-200', extraField: 'زيوت' },
  { id: '3', name: 'حليب', barcode: '62810003', category: 'ألبان' },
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

  it('يبحث في حقل الباركود الأساسي والتصنيف', () => {
    expect(filterPosProducts(products, '62810003').map((item) => item.id)).toEqual(['3'])
    expect(filterPosProducts(products, 'ألبان').map((item) => item.id)).toEqual(['3'])
  })

  it('يبحث في الوصف الإضافي للصنف', () => {
    expect(filterPosProducts(products, 'زيوت').map((item) => item.id)).toEqual(['2'])
  })

  it('يعيد قائمة فارغة عند عدم وجود تطابق', () => {
    expect(filterPosProducts(products, 'غير موجود')).toEqual([])
  })
})

describe('PERF10 — catalog search index', () => {
  it('matches the original search exactly, preserving order, identity and individual field boundaries', () => {
    const catalog = [...products, { id: '4', name: 'USB Cable', barcode: 'ABC-123', category: 'Accessories', extraField: 'Type-C' }]
    const indexed = createPosProductSearch(catalog)
    for (const query of ['', '  ', 'سكر', '  c-100 ', '62810003', 'ألبان', 'زيوت', 'USB', 'abc-123', 'TYPE-c', 'Cable ABC', 'غير موجود']) {
      const result = indexed(query)
      expect(result).toEqual(filterPosProducts(catalog, query))
      for (const product of result) expect(product).toBe(catalog.find(item => item.id === product.id))
    }
  })

  it('reads searchable fields once per snapshot instead of once per keystroke for a large catalog', () => {
    let reads = 0
    const catalog = Array.from({ length: 10000 }, (_, i) => ({
      id: String(i), get name() { reads++; return 'صنف ' + i }, unitBarcode: 'U-' + i,
    }))
    const indexed = createPosProductSearch(catalog)
    expect(reads).toBe(10000)
    for (const query of ['ص', 'صن', 'صنف', 'صنف 1234', 'U-9999', 'غير موجود']) indexed(query)
    expect(reads).toBe(10000)
    expect(indexed('U-9999').map(item => item.id)).toEqual(['9999'])
    const refreshed = createPosProductSearch([{ id: 'new', name: 'صنف جديد', unitBarcode: 'NEW' }])
    expect(refreshed('U-9999')).toEqual([])
    expect(refreshed('new').map(item => item.id)).toEqual(['new'])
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

describe('احتساب المخزون المطلوب للبيع', () => {
  it('يجمع الحبة والكرتون للصنف نفسه مع تحويل الكرتون إلى وحدات', () => {
    const required = calculateRequiredStockUnits([
      { productId: 'p1', saleMode: 'unit', qty: 2, unitsPerCarton: 12 },
      { productId: 'p1', saleMode: 'carton', qty: 1, unitsPerCarton: 12 },
    ])
    expect(required.get('p1')).toBe(14)
  })

  it('يحسب أوزان نصف وربع الكيلو بوحدات مخزون كسرية', () => {
    const required = calculateRequiredStockUnits([
      { productId: 'p2', saleMode: 'half_kg', qty: 1, unitsPerCarton: 1 },
      { productId: 'p2', saleMode: 'quarter_kg', qty: 2, unitsPerCarton: 1 },
    ])
    expect(required.get('p2')).toBe(1)
  })

  it('يفصل احتياج المخزون بين الأصناف المختلفة', () => {
    const required = calculateRequiredStockUnits([
      { productId: 'p1', saleMode: 'unit', qty: 3, unitsPerCarton: 10 },
      { productId: 'p2', saleMode: 'carton', qty: 2, unitsPerCarton: 6 },
    ])
    expect([...required.entries()]).toEqual([['p1', 3], ['p2', 12]])
  })
})

describe('بيانات الدفع المستقلة لكل سلة', () => {
  const firstCart = {
    discountInput: 100,
    settlementType: 'آجل' as const,
    paidAmountInput: 50,
    selectedCustomerId: 'customer-a',
    selectedWallet: 'نقد كاش',
  }
  const secondCart = {
    discountInput: 0,
    settlementType: 'نقد' as const,
    paidAmountInput: 0,
    selectedCustomerId: '',
    selectedWallet: 'محفظة ثانية',
  }

  it('يحتفظ بعميل وخصم وطريقة سداد كل سلة دون تسريبها للأخرى', () => {
    const details = [firstCart, secondCart]
    const updated = updateCartCheckoutDetails(details, 1, { selectedCustomerId: 'customer-b' })
    expect(getCartCheckoutDetails(updated, 0)).toEqual(firstCart)
    expect(getCartCheckoutDetails(updated, 1)).toEqual({ ...secondCart, selectedCustomerId: 'customer-b' })
  })

  it('ينشئ إعدادات افتراضية مستقلة للسلة الجديدة', () => {
    const updated = updateCartCheckoutDetails([firstCart], 1, { settlementType: 'نقد' }, 'customer-default')
    expect(getCartCheckoutDetails(updated, 1)).toEqual({
      discountInput: 0,
      settlementType: 'نقد',
      paidAmountInput: 0,
      selectedCustomerId: 'customer-default',
      selectedWallet: 'نقد كاش',
    })
    expect(getCartCheckoutDetails(updated, 0)).toEqual(firstCart)
  })
})

describe('المسح المستمر بالكاميرا', () => {
  it('يقبل باركوداً جديداً فوراً', () => {
    const result = shouldAcceptCameraBarcode('62810001', { lastCode: '', emptyFrames: 0 })
    expect(result.accepted).toBe(true)
    expect(result.next.lastCode).toBe('62810001')
  })

  it('لا يعيد إضافة الباركود نفسه ما دام ظاهراً أمام الكاميرا', () => {
    const first = shouldAcceptCameraBarcode('62810001', { lastCode: '', emptyFrames: 0 })
    expect(shouldAcceptCameraBarcode('62810001', first.next).accepted).toBe(false)
  })

  it('يسمح بقراءة المنتج نفسه مجدداً بعد اختفائه من مجال الرؤية', () => {
    let gate = shouldAcceptCameraBarcode('62810001', { lastCode: '', emptyFrames: 0 }).next
    gate = shouldAcceptCameraBarcode(null, gate).next
    gate = shouldAcceptCameraBarcode(null, gate).next
    gate = shouldAcceptCameraBarcode(null, gate).next
    expect(shouldAcceptCameraBarcode('62810001', gate).accepted).toBe(true)
  })

  it('يقبل باركود منتج مختلف مباشرة', () => {
    const first = shouldAcceptCameraBarcode('62810001', { lastCode: '', emptyFrames: 0 })
    expect(shouldAcceptCameraBarcode('62810002', first.next).accepted).toBe(true)
  })

  it('يرفض نتيجة فارغة ولا يعيد التسليح قبل ثلاث إطارات فارغة', () => {
    const first = shouldAcceptCameraBarcode('62810001', { lastCode: '', emptyFrames: 0 })
    const empty = shouldAcceptCameraBarcode('  ', first.next)
    expect(empty.accepted).toBe(false)
    expect(shouldAcceptCameraBarcode('62810001', empty.next).accepted).toBe(false)
  })
})

describe('حساب إجماليات البيع والتحصيل', () => {
  const base = {
    subtotal: 1000,
    cost: 650,
    discount: 0,
    paid: 0,
    settlementType: 'آجل' as const,
    allowDiscount: true,
  }

  it('يمنع الخصم السالب', () => {
    const totals = calculatePosCheckoutTotals({ ...base, discount: -100 })
    expect(totals.cleanDiscountDisplay).toBe(0)
    expect(totals.totalDisplay).toBe(1000)
  })

  it('لا يسمح بأن يتجاوز الخصم قيمة الفاتورة', () => {
    const totals = calculatePosCheckoutTotals({ ...base, discount: 1500 })
    expect(totals.cleanDiscountDisplay).toBe(1000)
    expect(totals.totalDisplay).toBe(0)
  })

  it('يلغي خصم الكاشير عندما لا يملك الصلاحية', () => {
    const totals = calculatePosCheckoutTotals({ ...base, discount: 200, allowDiscount: false })
    expect(totals.cleanDiscountDisplay).toBe(0)
    expect(totals.totalDisplay).toBe(1000)
  })

  it('يحسب البيع الآجل مع دفعة جزئية وباقٍ مستحق', () => {
    const totals = calculatePosCheckoutTotals({ ...base, paid: 300 })
    expect(totals.paidDisplay).toBe(300)
    expect(totals.dueDisplay).toBe(700)
    expect(totals.profitYer).toBe(350)
  })

  it('يجعل البيع النقدي كاملاً مدفوعاً افتراضياً ويحد المبلغ الزائد', () => {
    const unpaidCash = calculatePosCheckoutTotals({ ...base, settlementType: 'نقد' })
    const overpaidCredit = calculatePosCheckoutTotals({ ...base, paid: 1500 })
    expect(unpaidCash.paidDisplay).toBe(1000)
    expect(unpaidCash.dueDisplay).toBe(0)
    expect(overpaidCredit.paidDisplay).toBe(1000)
    expect(overpaidCredit.dueDisplay).toBe(0)
  })
})

describe('منع البيع عند عدم كفاية المخزون', () => {
  const stock = [
    { id: 'p1', stockUnits: 10, name: 'سكر' },
    { id: 'p2', stockUnits: 4, name: 'زيت' },
  ]

  it('يرفض أول صنف تتجاوز كميته المطلوبة الرصيد المتاح', () => {
    const required = new Map([['p1', 2], ['p2', 5]])
    expect(findInsufficientStockProduct(stock, required)?.id).toBe('p2')
  })

  it('يسمح بالبيع عندما تساوي الكمية المطلوبة المخزون المتاح', () => {
    const required = new Map([['p1', 10], ['p2', 4]])
    expect(findInsufficientStockProduct(stock, required)).toBeUndefined()
  })

  it('لا يتأثر الأصناف التي لا توجد في خريطة الكميات المطلوبة', () => {
    expect(findInsufficientStockProduct(stock, new Map())).toBeUndefined()
  })
})
