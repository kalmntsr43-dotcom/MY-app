import { describe, expect, it } from 'vitest'
import { calculatePurchaseDraftTotal, calculatePurchaseSettlement, calculatePurchaseLineTotal, getPurchaseUnits } from './purchaseDraft'

describe('إجمالي فاتورة الشراء متعددة الأصناف', () => {
  it('يجمع إجماليات عدة أصناف بدقة', () => {
    expect(calculatePurchaseDraftTotal([
      { quantity: 3, unitCost: 100 },
      { quantity: 2, unitCost: 250 },
    ])).toBe(800)
  })

  it('يرفض الفاتورة الفارغة والكمية أو التكلفة غير الصحيحة', () => {
    expect(() => calculatePurchaseDraftTotal([])).toThrow('يجب إضافة صنف')
    expect(() => calculatePurchaseDraftTotal([{ quantity: 0, unitCost: 10 }])).toThrow('كمية الشراء')
    expect(() => calculatePurchaseDraftTotal([{ quantity: 1, unitCost: -1 }])).toThrow('تكلفة الشراء')
  })

  it('يرفض تجاوز حدود الأعداد الآمنة في السطر أو الفاتورة', () => {
    expect(() => calculatePurchaseDraftTotal([
      { quantity: Number.MAX_SAFE_INTEGER, unitCost: 2 },
    ])).toThrow('إجمالي سطر الشراء')
    expect(() => calculatePurchaseDraftTotal([
      { quantity: Number.MAX_SAFE_INTEGER, unitCost: 1 },
      { quantity: 1, unitCost: 1 },
    ])).toThrow('إجمالي فاتورة الشراء')
  })
})

describe('وحدات الشراء المتاحة', () => {
  it('يعرض وحدات الوزن ذات تكلفة صحيحة لكل إدخال ولا يعرض تكلفة جرام مقربة', () => {
    expect(getPurchaseUnits('gram')).toEqual(['kilogram', 'half_kilogram', 'quarter_kilogram', 'gram'])
  })

  it('يحسب شراء 250 جراماً من تكلفة الكيلو دون تقريب تكلفة الجرام', () => {
    expect(calculatePurchaseLineTotal(250, 1200, 'gram')).toBe(300)
    expect(calculatePurchaseDraftTotal([{ quantity: 250, unitCost: 1200, unit: 'gram' }])).toBe(300)
  })

  it('يعرض الحبة والكرتون للأصناف العددية فقط', () => {
    expect(getPurchaseUnits('piece')).toEqual(['piece', 'carton'])
  })
})

describe('تسوية فاتورة الشراء', () => {
  it('يجعل الفاتورة نقدية بالكامل عند ترك خانة المدفوع فارغة', () => {
    expect(calculatePurchaseSettlement(900, null, false)).toEqual({
      cashPaid: 900, creditPaid: 0, total: 900,
    })
  })

  it('يحسب الجزء الآجل المتبقي للمورد', () => {
    expect(calculatePurchaseSettlement(900, 500, true)).toEqual({
      cashPaid: 500, creditPaid: 400, total: 900,
    })
  })

  it('يرفض الدين دون مورد مسجل', () => {
    expect(() => calculatePurchaseSettlement(900, 500, false)).toThrow('الشراء الآجل يحتاج إلى مورد')
  })

  it('يرفض الدفع السالب أو الزائد أو الكسري', () => {
    expect(() => calculatePurchaseSettlement(900, -1, true)).toThrow('المبلغ النقدي')
    expect(() => calculatePurchaseSettlement(900, 901, true)).toThrow('المبلغ النقدي')
    expect(() => calculatePurchaseSettlement(900, 10.5, true)).toThrow('المبلغ النقدي')
  })
})
