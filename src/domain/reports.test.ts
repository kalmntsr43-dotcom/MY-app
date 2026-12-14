import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { buildStoreReport, readReportSnapshot, getReportRange, getPreviousReportRange } from './reports'
import { getStoreProfitSnapshot } from './operations'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('التقارير', () => {
  it('keeps two periods on one scoped snapshot while later writes appear only after refresh', async () => {
    const today = { start:'2026-12-06', end:'2026-12-06' }
    const yesterday = getPreviousReportRange(today)
    const base = { storeId:'s1', createdAt:'2026-12-06', updatedAt:'2026-12-06', type:'sale' as const,
      direction:'in' as const, referenceId:'sale', description:'fixture', amount:125 }
    await db.cashMovements.bulkAdd([
      { ...base, id:'y', dateKey:yesterday.end },
      { ...base, id:'t', dateKey:today.end, amount:400 },
      { ...base, id:'other', storeId:'s2', dateKey:yesterday.end, amount:800 },
    ])
    const expected = await buildStoreReport('s1','custom',new Date(),yesterday)
    const read = await readReportSnapshot('s1')
    const current = read(today)
    expect(current.cashIn).toBe(400)
    expect(current.payrollByEmployee).toBeNull()
    await db.cashMovements.add({ ...base, id:'late', dateKey:yesterday.end, amount:75 })
    expect(read(yesterday)).toEqual(expected)
    expect(read(yesterday).cashIn).toBe(125)
    expect(read(today)).toEqual(current)
    expect((await readReportSnapshot('s1'))(yesterday).cashIn).toBe(200)
    expect(() => read({start:today.start,end:yesterday.end})).toThrow()
  })

  it('يعزل الحركات النقدية بين المحلات ويستبعد الرصيد الافتتاحي', async () => {
    const timestamp = new Date().toISOString()
    const base = { createdAt: timestamp, updatedAt: timestamp, dateKey: '2026-12-06', referenceId: 'ref', description: 'test' }
    await db.cashMovements.bulkPut([
      { ...base, id: 'a', storeId: 's1', type: 'sale', direction: 'in', amount: 300 },
      { ...base, id: 'b', storeId: 's1', type: 'expense', direction: 'out', amount: 450 },
      { ...base, id: 'c', storeId: 's1', type: 'opening', direction: 'in', amount: 1000 },
      { ...base, id: 'd', storeId: 's2', type: 'sale', direction: 'in', amount: 900 },
    ])
    const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
    expect(report.cashIn).toBe(300)
    expect(report.cashOut).toBe(450)
    expect(report.netCashFlow).toBe(-150)
    expect(report.profit).toBe(0)
  })

  it('يحسب اليوم ويحسب كمية كل منتج والداخل للمصرفات والديون', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await db.sales.put({
      id: 'sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', lines: [
        { productId: 'p1', quantity: 2, enteredQuantity: 2, enteredUnit: 'piece', unitPrice: 150, lineTotal: 300, cost: 200, costKnown: true },
        { productId: 'p2', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 100, lineTotal: 100, cost: 50, costKnown: true },
      ],
      subtotal: 400, discount: 0, total: 400, cashPaid: 250, creditPaid: 150,
      status: 'confirmed', idempotencyKey: 'sale-key',
    })
    await db.expenses.put({
      id: 'e1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', amount: 50, category: 'تشغيل',
    })
    await db.cashMovements.put({
      id: 'm1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', type: 'sale', amount: 250, direction: 'in', referenceId: 'sale', description: 'بيع',
    })
    await db.cashMovements.put({
      id: 'opening-movement', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', type: 'opening', amount: 500, direction: 'in', referenceId: 'cash1', description: 'رصيد افتتاحي',
    })
    await db.debts.put({
      id: 'd1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      partyType: 'customer', partyId: 'c1', referenceId: 'sale', originalAmount: 150,
      remainingAmount: 150, dateKey: '2026-12-06', settled: false,
    })
    // A shop has one running cash account; its opening date may be older than today.
    await db.cashAccounts.put({
      id: 'cash1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      openedDateKey: '2026-12-01', openingBalance: 500, balance: 777,
    })

    const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
    expect(report.sales).toBe(400)
    expect(report.costOfGoods).toBe(250)
    expect(report.expenses).toBe(50)
    expect(report.profit).toBe(100)
    expect(report.cashIn).toBe(250)
    expect(report.cashBalance).toBe(777)
    expect(report.customerDebt).toBe(150)
    expect(report.currentCustomerDebt).toBe(150)
    expect(report.currentSupplierDebt).toBe(0)
    expect(report.productQuantities.find((item) => item.productId === 'p1')?.quantity).toBe(2)
  })

  it('يخصم مرتجعات البيع من المبيعات والتكلفة ويحسب التالف وديون الموردين', async () => {
    const timestamp = new Date().toISOString()
    await db.sales.put({
      id: 'sale-2', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06',
      lines: [{
        productId: 'p1', quantity: 10, enteredQuantity: 10, enteredUnit: 'piece',
        unitPrice: 100, lineTotal: 1000, cost: 600, costKnown: true,
      }],
      subtotal: 1000, discount: 0, total: 1000, cashPaid: 500, creditPaid: 500,
      status: 'confirmed', idempotencyKey: 'sale-2-key',
    })
    await db.saleReturns.put({
      id: 'return-1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', saleId: 'sale-2',
      lines: [{ productId: 'p1', quantity: 2, amount: 200, cost: 120 }],
      totalAmount: 200, refundMode: 'cash', idempotencyKey: 'return-key',
    })
    await db.damages.put({
      id: 'damage-1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', productId: 'p1', quantity: 1, cost: 20,
      idempotencyKey: 'damage-key',
    })
    await db.debts.put({
      id: 'supplier-debt', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      partyType: 'supplier', partyId: 'supplier-1', referenceId: 'purchase-1',
      originalAmount: 300, remainingAmount: 300, dateKey: '2026-12-06', settled: false,
    })

    const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
    expect(report.grossSales).toBe(1000)
    expect(report.returnedSales).toBe(200)
    expect(report.sales).toBe(800)
    expect(report.costOfGoods).toBe(480)
    expect(report.damageCost).toBe(20)
    expect(report.profit).toBe(300)
    expect(report.productQuantities.find((item) => item.productId === 'p1')?.quantity).toBe(8)
    expect(report.currentSupplierDebt).toBe(300)
  })


  it('includes restaurant settlements in sales and cash but excludes unknown restaurant cost from estimated profit', async () => {
    const timestamp = new Date().toISOString()
    await db.sales.bulkPut([
      { id: 'inventory-known', storeId: 's1', createdAt: timestamp, updatedAt: timestamp, dateKey: '2026-12-06', lines: [{ productId: 'p1', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 500, lineTotal: 500, cost: 300, costKnown: true }], subtotal: 500, discount: 0, total: 500, cashPaid: 500, creditPaid: 0, status: 'confirmed', idempotencyKey: 'inventory-known-key' },
      { id: 'restaurant-sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp, dateKey: '2026-12-06', lines: [], subtotal: 2000, discount: 0, total: 2000, cashPaid: 1500, creditPaid: 500, status: 'confirmed', idempotencyKey: 'restaurant-sale-key', sourceType: 'restaurant', restaurantOrderId: 'restaurant-order-1' },
    ])
    await db.cashMovements.put({ id: 'restaurant-cash', storeId: 's1', createdAt: timestamp, updatedAt: timestamp, dateKey: '2026-12-06', type: 'sale', amount: 1500, direction: 'in', referenceId: 'restaurant-sale', description: 'تحصيل مطعم' })
    const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
    expect(report.sales).toBe(2500)
    expect(report.cashIn).toBe(1500)
    expect(report.unknownCostSalesTotal).toBe(2000)
    expect(report.hasUnknownCosts).toBe(true)
    expect(report.costOfGoods).toBe(300)
    expect(report.profit).toBe(200)
  })

  it('يرفض إعداد التقرير إذا تجاوز مجموع المبيعات حدود الحساب الآمن', async () => {
    const timestamp = new Date().toISOString()
    await db.sales.bulkPut([
      { id: 'large-sale-1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp, dateKey: '2026-12-06', lines: [], subtotal: Number.MAX_SAFE_INTEGER, discount: 0, total: Number.MAX_SAFE_INTEGER, cashPaid: Number.MAX_SAFE_INTEGER, creditPaid: 0, status: 'confirmed', idempotencyKey: 'large-1' },
      { id: 'large-sale-2', storeId: 's1', createdAt: timestamp, updatedAt: timestamp, dateKey: '2026-12-06', lines: [], subtotal: 1, discount: 0, total: 1, cashPaid: 1, creditPaid: 0, status: 'confirmed', idempotencyKey: 'large-2' },
    ])

    await expect(buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00')))
      .rejects.toThrow('إجمالي المبيعات يتجاوز الحد الحسابي الآمن')
  })

  it('يرفض حركة صندوق باتجاه غير معروف بدل إسقاطها من الإجمالي', async () => {
    const timestamp = new Date().toISOString()
    await db.cashMovements.put({
      id: 'invalid-direction', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', type: 'sale', amount: 100, direction: 'sideways' as 'in', referenceId: 'sale-1', description: 'حركة تالفة',
    })

    await expect(buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00')))
      .rejects.toThrow('اتجاه إحدى حركات الصندوق غير صالح؛ تعذر إعداد التقرير المالي')
  })

  it('يوحد ملخص الربح القديم مع مصدر التقرير المالي', async () => {
    const timestamp = new Date().toISOString()
    await db.sales.put({
      id: 'snapshot-sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', lines: [{ productId: 'p1', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 200, lineTotal: 200, cost: 120, costKnown: true }],
      subtotal: 200, discount: 0, total: 200, cashPaid: 200, creditPaid: 0, status: 'confirmed', idempotencyKey: 'snapshot-sale-key',
    })
    await db.expenses.put({ id: 'snapshot-expense', storeId: 's1', createdAt: timestamp, updatedAt: timestamp, dateKey: '2026-12-06', amount: 30, category: 'اختبار' })
    const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
    const snapshot = await getStoreProfitSnapshot('s1', '2026-12-06')
    expect(snapshot).toMatchObject({ sales: report.sales, cost: report.costOfGoods, expense: report.expenses, damage: report.damageCost, profit: report.profit, cash: report.cashBalance, customerDebt: report.currentCustomerDebt })
  })

  it('يعرض الخسارة كقيمة سالبة صحيحة ولا يخفيها', async () => {
    const timestamp = new Date().toISOString()
    await db.sales.put({
      id: 'loss-sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', lines: [{ productId: 'p1', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 100, lineTotal: 100, cost: 150, costKnown: true }],
      subtotal: 100, discount: 0, total: 100, cashPaid: 100, creditPaid: 0, status: 'confirmed', idempotencyKey: 'loss-sale-key',
    })

    const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
    expect(report.profit).toBe(-50)
  })

  it('يرفض المبالغ التالفة بدل عرض تقرير مالي مضلل', async () => {
    const timestamp = new Date().toISOString()
    await db.expenses.put({
      id: 'invalid-expense', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06', amount: Number.NaN, category: 'اختبار',
    })

    await expect(buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00')))
      .rejects.toThrow('قيمة المصروفات غير صالحة؛ تعذر إعداد التقرير المالي')
  })

  it('ينبه عندما تكون تكلفة بعض الأصناف المباعة غير معروفة', async () => {
    const timestamp = new Date().toISOString()
    await db.sales.put({
      id: 'sale-unknown-cost', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-06',
      lines: [{
        productId: 'p-unknown', quantity: 2, enteredQuantity: 2, enteredUnit: 'piece',
        unitPrice: 100, lineTotal: 200, cost: 0, costKnown: false,
      }],
      subtotal: 200, discount: 0, total: 200, cashPaid: 200, creditPaid: 0,
      status: 'confirmed', idempotencyKey: 'unknown-cost-sale',
    })

    const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
    expect(report.unknownCostLineCount).toBe(1)
    expect(report.hasUnknownCosts).toBe(true)
  })

  it('يدعم الفترة المخصصة ويرفض التاريخ غير الصحيح أو البداية المتأخرة', () => {
    const custom = { start: '2026-11-15', end: '2026-12-06' }
    expect(getReportRange('custom', new Date('2026-12-06T12:00:00Z'), custom)).toEqual(custom)
    expect(() => getReportRange('custom', new Date(), undefined)).toThrow('حدد بداية الفترة ونهايتها')
    expect(() => getReportRange('custom', new Date(), { start: '2026-12-07', end: '2026-12-06' })).toThrow('فترة التقرير غير صالحة')
    expect(() => getReportRange('custom', new Date(), { start: '2026-02-30', end: '2026-03-01' })).toThrow('فترة التقرير غير صالحة')
  })
  it('يبني نطاق الأسبوع والشهر والسنة', () => {
    const date = new Date('2026-12-06T12:00:00Z')
    expect(getReportRange('week', date)).toEqual({ start: '2026-11-30', end: '2026-12-06' })
    expect(getReportRange('month', date)).toEqual({ start: '2026-12-01', end: '2026-12-06' })
    expect(getReportRange('year', date)).toEqual({ start: '2026-01-01', end: '2026-12-06' })
  })
})

it('reconciles discounted category and variant revenue with invoice totals including rounding and zero-price lines', async () => {
  const timestamp = new Date().toISOString()
  await db.sales.put({
    id: 'discounted-sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
    dateKey: '2026-12-06', status: 'confirmed', idempotencyKey: 'discounted-sale-key',
    subtotal: 300, discount: 100, total: 200, cashPaid: 200, creditPaid: 0,
    lines: [100, 100, 100, 0].map((amount, index) => ({
      productId: 'p' + index, categorySnapshot: 'category' + index,
      quantity: 1, enteredQuantity: 1, enteredUnit: 'piece' as const,
      unitPrice: amount, lineTotal: [67, 67, 66, 0][index], cost: 0, costKnown: true,
    })),
  })
  const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
  expect(report.sales).toBe(200)
  expect(report.categoryProfitability.reduce((sum, row) => sum + row.netSales, 0)).toBe(200)
  expect(report.variantProfitability.reduce((sum, row) => sum + row.netSales, 0)).toBe(200)
  expect(report.categoryProfitability.find(row => row.category === 'category3')?.netSales).toBe(0)
  expect(report.variantProfitability.map(row => row.netSales).sort((a, b) => a - b)).toEqual([0, 66, 67, 67])
})

it('reconciles discounted sales and recorded refunds without deducting discounts twice', async () => {
  const timestamp = new Date().toISOString()
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp, dateKey: '2026-12-06' }
  await db.sales.put({ ...base, id: 'discounted-return-sale', status: 'confirmed', idempotencyKey: 'discounted-return-sale-key', subtotal: 1000, discount: 200, total: 800, cashPaid: 800, creditPaid: 0,
    lines: [{ productId: 'p1', quantity: 2, enteredQuantity: 2, enteredUnit: 'piece', unitPrice: 500, lineTotal: 800, cost: 400, costKnown: true }] })
  await db.saleReturns.put({ ...base, id: 'discounted-return', saleId: 'discounted-return-sale', lines: [{ productId: 'p1', quantity: 1, amount: 400, cost: 200 }], totalAmount: 400, refundMode: 'cash', idempotencyKey: 'discounted-return-key' })
  const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
  expect(report.sales).toBe(400)
  expect(report.costOfGoods).toBe(200)
  expect(report.profit).toBe(200)
  expect(report.categoryProfitability[0]).toMatchObject({ netSales: 400, netCost: 200, grossProfit: 200 })
  expect(report.variantProfitability[0]).toMatchObject({ netSales: 400, netCost: 200, grossProfit: 200 })
})

it('reconciles net purchase averages with supplier returns from earlier invoices', async () => {
  const timestamp = new Date().toISOString()
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
  await db.purchases.bulkPut([
    { ...base, id: 'old-purchase', dateKey: '2026-12-05', supplierId: 'supplier1', status: 'confirmed', idempotencyKey: 'old-purchase-key', total: 3000, cashPaid: 3000, creditPaid: 0, lines: [{ lineId: 'old-line', productId: 'p1', quantity: 2, enteredQuantity: 2, enteredUnit: 'piece', unitCost: 1500, lineTotal: 3000 }] },
    { ...base, id: 'new-purchase', dateKey: '2026-12-06', supplierId: 'supplier1', status: 'confirmed', idempotencyKey: 'new-purchase-key', total: 10000, cashPaid: 10000, creditPaid: 0, lines: [{ lineId: 'new-line', productId: 'p1', quantity: 10, enteredQuantity: 10, enteredUnit: 'piece', unitCost: 1000, lineTotal: 10000 }] },
  ])
  await db.purchaseReturns.put({ ...base, id: 'old-purchase-return', dateKey: '2026-12-06', purchaseId: 'old-purchase', idempotencyKey: 'old-purchase-return-key', totalAmount: 3000, lines: [{ purchaseLineId: 'old-line', productId: 'p1', quantity: 2, amount: 3000 }] })
  const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
  expect(report.netPurchaseAmount).toBe(7000)
  expect(report.supplierPurchaseAnalysis[0].netPurchaseAmount).toBe(7000)
  expect(report.productPurchaseAnalysis[0]).toMatchObject({ netQuantity: 8, netAmount: 7000, averageUnitCost: 875 })
  expect(report.productPurchaseAnalysis[0].supplierComparison[0]).toMatchObject({ netQuantity: 8, netAmount: 7000, averageUnitCost: 875 })
})

it('keeps return-only suppliers in financial totals but excludes them from price ranking', async () => {
  const timestamp = new Date().toISOString()
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
  await db.purchases.put({ ...base, id: 'prior-invoice', dateKey: '2026-12-05', supplierId: 'supplier-return-only', status: 'confirmed', idempotencyKey: 'prior-invoice-key', total: 500, cashPaid: 500, creditPaid: 0, lines: [{ productId: 'p1', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitCost: 500, lineTotal: 500 }] })
  await db.purchaseReturns.put({ ...base, id: 'return-only', dateKey: '2026-12-06', purchaseId: 'prior-invoice', idempotencyKey: 'return-only-key', totalAmount: 500, lines: [{ productId: 'p1', quantity: 1, amount: 500 }] })
  const report = await buildStoreReport('s1', 'today', new Date('2026-12-06T12:00:00+03:00'))
  expect(report.netPurchaseAmount).toBe(-500)
  expect(report.supplierPurchaseAnalysis[0]).toMatchObject({ supplierId: 'supplier-return-only', invoiceCount: 0, returnedAmount: 500, netPurchaseAmount: -500 })
  expect(report.productPurchaseAnalysis[0]).toMatchObject({ netQuantity: -1, netAmount: -500, supplierComparison: [] })
})

it('attributes legacy returns to the original variant and category even outside the report period', async () => {
  const timestamp = new Date().toISOString()
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
  await db.sales.put({...base,id:'legacy-sale',dateKey:'2026-12-05',status:'confirmed',idempotencyKey:'legacy-sale-key',subtotal:500,discount:0,total:500,cashPaid:500,creditPaid:0,lines:[{lineId:'legacy-line',productId:'p1',variantId:'v1',variantLabelSnapshot:'أحمر',categorySnapshot:'ملابس',quantity:1,enteredQuantity:1,enteredUnit:'piece',unitPrice:500,lineTotal:500,cost:300,costKnown:true}]})
  await db.saleReturns.put({...base,id:'legacy-return',dateKey:'2026-12-06',saleId:'legacy-sale',lines:[{saleLineId:'legacy-line',productId:'p1',quantity:1,amount:500,cost:300}],totalAmount:500,refundMode:'cash',idempotencyKey:'legacy-return-key'})
  const report = await buildStoreReport('s1','today',new Date('2026-12-06T12:00:00+03:00'))
  expect(report.categoryProfitability.find(row=>row.category==='ملابس')?.netSales).toBe(-500)
  expect(report.variantProfitability[0]).toMatchObject({netSales:-500,netCost:-300,grossProfit:-200})
  expect(report.variantProfitability[0].name).toContain('أحمر')
})

it('REP08 carries unknown original cost warnings into return-only category and variant reports', async () => {
  const timestamp = '2026-12-05T09:00:00.000Z'
  const base = { storeId:'s1', createdAt:timestamp, updatedAt:timestamp }
  await db.sales.put({...base,id:'unknown-original',dateKey:'2026-12-05',status:'confirmed',idempotencyKey:'unknown-original-key',subtotal:800,discount:0,total:800,cashPaid:800,creditPaid:0,lines:[
    {lineId:'unknown-line',productId:'p1',variantId:'v1',variantLabelSnapshot:'أحمر',categorySnapshot:'ملابس',quantity:1,enteredQuantity:1,enteredUnit:'piece',unitPrice:500,lineTotal:500,cost:0,costKnown:false},
    {lineId:'known-line',productId:'p2',variantId:'v2',variantLabelSnapshot:'أسود',categorySnapshot:'إلكترونيات',quantity:1,enteredQuantity:1,enteredUnit:'piece',unitPrice:300,lineTotal:300,cost:200,costKnown:true},
  ]})
  await db.saleReturns.put({...base,id:'historical-return',dateKey:'2026-12-06',saleId:'unknown-original',lines:[
    {saleLineId:'unknown-line',productId:'p1',quantity:1,amount:500,cost:0},
    {saleLineId:'known-line',productId:'p2',quantity:1,amount:300,cost:200},
  ],totalAmount:800,refundMode:'cash',idempotencyKey:'historical-return-key'})
  const report=await buildStoreReport('s1','custom',new Date(),{start:'2026-12-06',end:'2026-12-06'})
  expect(report).toMatchObject({sales:-800,costOfGoods:-200,profit:-600,unknownCostLineCount:1,hasUnknownCosts:true})
  expect(report.categoryProfitability.find(row=>row.category==='ملابس')).toMatchObject({netSales:-500,netCost:0,unknownCostLines:1})
  expect(report.categoryProfitability.find(row=>row.category==='إلكترونيات')).toMatchObject({netSales:-300,netCost:-200,unknownCostLines:0})
  expect(report.variantProfitability.find(row=>row.key==='variant:v1')).toMatchObject({unknownCostLines:1,grossProfit:-500})
  expect(report.variantProfitability.find(row=>row.key==='variant:v2')).toMatchObject({unknownCostLines:0,grossProfit:-100})
})

it('matches legacy purchase returns to the original invoice variant', async () => {
  const timestamp = new Date().toISOString()
  const base = {storeId:'s1',createdAt:timestamp,updatedAt:timestamp}
  await db.purchases.put({...base,id:'variant-purchase',dateKey:'2026-12-05',supplierId:'supplier1',status:'confirmed',idempotencyKey:'variant-purchase-key',total:500,cashPaid:500,creditPaid:0,lines:[{lineId:'variant-line',productId:'p1',variantId:'v1',variantLabelSnapshot:'أحمر',quantity:1,enteredQuantity:1,enteredUnit:'piece',unitCost:500,lineTotal:500}]})
  await db.purchaseReturns.put({...base,id:'variant-purchase-return',dateKey:'2026-12-06',purchaseId:'variant-purchase',idempotencyKey:'variant-purchase-return-key',totalAmount:500,lines:[{purchaseLineId:'variant-line',productId:'p1',quantity:1,amount:500}]})
  const report = await buildStoreReport('s1','today',new Date('2026-12-06T12:00:00+03:00'))
  expect(report.productPurchaseAnalysis[0]).toMatchObject({variantLabel:'أحمر',netQuantity:-1,netAmount:-500})
})

it('reports a confirmed signed cash deficit rather than hiding the entire report', async () => {
  const timestamp = new Date().toISOString()
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
  await db.cashAccounts.put({ ...base, id: 'negative-cash', balance: -50, openingBalance: 0, openedDateKey: '2026-12-06' })
  await db.cashMovements.put({ ...base, id: 'withdrawal-negative', dateKey: '2026-12-06', type: 'withdrawal', direction: 'out', amount: 50, referenceId: 'negative-cash', description: 'سحب مصرح' })
  const report = await buildStoreReport('s1','today',new Date('2026-12-06T12:00:00+03:00'))
  expect(report.cashBalance).toBe(-50)
  expect(report.netCashFlow).toBe(-50)
  expect(report.profit).toBe(0)
})

it('separates historical cash cutoffs from the current balance and excludes opening capital from operating receipts', async () => {
  const timestamp = new Date().toISOString()
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp, referenceId: 'cash', description: 'test' }
  await db.cashAccounts.put({ ...base, id: 'cash', openedDateKey: '2026-12-05', openingBalance: 100, balance: 170 })
  await db.cashMovements.bulkPut([
    { ...base, id: 'before', dateKey: '2026-12-05', type: 'opening', direction: 'in', amount: 100 },
    { ...base, id: 'during-in', dateKey: '2026-12-06', type: 'sale', direction: 'in', amount: 50 },
    { ...base, id: 'during-out', dateKey: '2026-12-06', type: 'expense', direction: 'out', amount: 20 },
    { ...base, id: 'after', dateKey: '2026-12-07', type: 'customer_payment', direction: 'in', amount: 40 },
    { ...base, id: 'foreign', storeId: 'other', dateKey: '2026-12-06', type: 'opening', direction: 'in', amount: 900 },
  ])
  const report = await buildStoreReport('s1','custom',new Date(),{start:'2026-12-06',end:'2026-12-06'})
  expect(report).toMatchObject({ periodOpeningCash:100, openingCashInPeriod:0, cashIn:50, cashOut:20, periodClosingCash:130, cashBalance:170, cashLedgerDifference:0, cashLedgerMatchesBalance:true })
  const openingDay = await buildStoreReport('s1','custom',new Date(),{start:'2026-12-05',end:'2026-12-05'})
  expect(openingDay).toMatchObject({ periodOpeningCash:0, openingCashInPeriod:100, cashIn:0, periodClosingCash:100 })
  await db.cashAccounts.update('cash', {balance: 171})
  const mismatch = await buildStoreReport('s1','custom',new Date(),{start:'2026-12-06',end:'2026-12-06'})
  expect(mismatch).toMatchObject({periodClosingCash:130,cashLedgerBalance:170,cashLedgerDifference:1,cashLedgerMatchesBalance:false})
})

it('posts inventory cancellations on their reversal date without rewriting an earlier period', async () => {
  const timestamp = new Date().toISOString()
  const b = {storeId:'s1',createdAt:timestamp,updatedAt:timestamp}
  await db.sales.put({...b,id:'cancel-sale',dateKey:'2026-12-05',status:'cancelled',idempotencyKey:'sale',subtotal:150,discount:0,total:150,cashPaid:0,creditPaid:150,lines:[{lineId:'sl',productId:'p1',quantity:1,enteredQuantity:1,enteredUnit:'piece',unitPrice:150,lineTotal:150,cost:100,costKnown:true}]})
  await db.purchases.put({...b,id:'cancel-purchase',dateKey:'2026-12-05',status:'cancelled',idempotencyKey:'purchase',total:100,cashPaid:0,creditPaid:100,supplierId:'supplier',lines:[{lineId:'pl',productId:'p1',quantity:1,enteredQuantity:1,enteredUnit:'piece',unitCost:100,lineTotal:100}]})
  await db.stockMovements.bulkPut([
    {...b,id:'sr',dateKey:'2026-12-06',type:'sale_cancel',productId:'p1',referenceId:'cancel-sale',quantityChange:1,costImpact:100},
    {...b,id:'pr',dateKey:'2026-12-06',type:'purchase_cancel',productId:'p1',referenceId:'cancel-purchase',quantityChange:-1,costImpact:-100},
  ])
  const report = (start:string,end=start) => buildStoreReport('s1','custom',new Date(),{start,end})
  expect(await report('2026-12-05')).toMatchObject({sales:150,costOfGoods:100,profit:50,netPurchaseAmount:100,cancelledSalesAmount:0,cancelledPurchaseAmount:0,unresolvedCancellationCount:0})
  const reversal = await report('2026-12-06')
  expect(reversal).toMatchObject({sales:-150,costOfGoods:-100,profit:-50,netPurchaseAmount:-100,cancelledSalesAmount:150,cancelledPurchaseAmount:100})
  expect(reversal.categoryProfitability[0]).toMatchObject({netSales:-150,netCost:-100,netQuantity:-1})
  expect(reversal.productPurchaseAnalysis[0]).toMatchObject({netAmount:-100,netQuantity:-1})
  expect(await report('2026-12-05','2026-12-06')).toMatchObject({sales:0,costOfGoods:0,profit:0,netPurchaseAmount:0})
  await db.stockMovements.delete('sr')
  const incomplete=await buildStoreReport('s1','custom',new Date(),{start:'2026-12-05',end:'2026-12-05'},'local')
  expect(incomplete).toMatchObject({unresolvedCancellationCount:1,sales:0,profitAvailable:false,profitAfterPayroll:null})
  expect(incomplete.dailyTrend.every(bucket=>!bucket.profitAvailable)).toBe(true)
  expect(incomplete.insights.some(item=>item.code==='unresolved_cancellations')).toBe(true)
  expect(incomplete.insights.some(item=>item.code==='negative_profit')).toBe(false)
  // Restore the sale's proof but remove the purchase's proof: the report must
  // check both kinds before deciding whether profit is safe to publish.
  await db.stockMovements.put({...b,id:'sr',dateKey:'2026-12-06',type:'sale_cancel',productId:'p1',referenceId:'cancel-sale',quantityChange:1,costImpact:100})
  await db.stockMovements.delete('pr')
  expect(await report('2026-12-05')).toMatchObject({unresolvedCancellationCount:1,sales:150,profitAvailable:false,profitAfterPayroll:null})
  await db.stockMovements.put({...b,id:'pr',dateKey:'2026-12-06',type:'purchase_cancel',productId:'p1',referenceId:'cancel-purchase',quantityChange:-1,costImpact:-100})
  expect(await report('2026-12-05')).toMatchObject({unresolvedCancellationCount:0,profitAvailable:true,profit:50})
  // FIN03-009: an impossible calendar date must not be treated as an
  // established reversal date or silently normalized into a different month.
  await db.stockMovements.put({...b,id:'sr',dateKey:'2027-02-30',type:'sale_cancel',productId:'p1',referenceId:'cancel-sale',quantityChange:1,costImpact:100})
  expect(await report('2026-12-05','2027-03-02')).toMatchObject({unresolvedCancellationCount:1,sales:0,cancelledSalesAmount:0})
  expect((await db.stockMovements.get('sr'))?.dateKey).toBe('2027-02-30')
  expect(()=>getReportRange('custom',new Date(),{start:'0000-01-01',end:'2026-12-05'})).toThrow('فترة التقرير غير صالحة')
})

it('does not include restaurant cancellation revenue in inventory profit or item profitability', async () => {
  const timestamp = new Date().toISOString()
  const b = {storeId:'s1',createdAt:timestamp,updatedAt:timestamp}
  await db.sales.put({...b,id:'restaurant-cancel',sourceType:'restaurant',dateKey:'2026-12-05',status:'cancelled',idempotencyKey:'restaurant',subtotal:200,discount:0,total:200,cashPaid:200,creditPaid:0,lines:[{productId:'menu',quantity:1,enteredQuantity:1,enteredUnit:'piece',unitPrice:200,lineTotal:200,cost:0,costKnown:false}]})
  await db.cashMovements.put({...b,id:'restaurant-reverse',dateKey:'2026-12-06',type:'sale_cancel',direction:'out',amount:200,referenceId:'restaurant-cancel',description:'cancel'})
  const report = await buildStoreReport('s1','custom',new Date(),{start:'2026-12-06',end:'2026-12-06'})
  expect(report).toMatchObject({sales:-200,costOfGoods:0,profit:0,unknownCostSalesTotal:-200,hasUnknownCosts:true,cancelledSalesAmount:200})
  expect(report.categoryProfitability).toEqual([])
})

it('reads local payroll with the financial snapshot while distinguishing unavailable payroll from zero', async () => {
  const timestamp = '2026-12-06T00:00:00Z'
  await db.employeeLedgerEntries.put({id:'wage',storeId:'s1',employeeId:'employee',createdAt:timestamp,updatedAt:timestamp,dateKey:'2026-12-06',movementType:'bonus_accrual',amountYer:75,payableDelta:75,advanceBalanceDelta:0,description:'bonus',idempotencyKey:'wage'})
  const range={start:'2026-12-06',end:'2026-12-06'}
  expect(await buildStoreReport('s1','custom',new Date(),range,'local')).toMatchObject({payrollExpense:75,profitAfterPayroll:-75})
  expect(await buildStoreReport('s1','custom',new Date(),range)).toMatchObject({payrollExpense:null,profitAfterPayroll:null})
  expect(await buildStoreReport('s2','custom',new Date(),range,'local')).toMatchObject({payrollExpense:0,profitAfterPayroll:0})
})

it('reconstructs historical debt by allocation and actual refund rather than today balance',async()=>{
  const timestamp='2026-12-05T00:00:00Z'
  const b={storeId:'s1',createdAt:timestamp,updatedAt:timestamp}
  await db.customers.put({...b,id:'customer',name:'عميل',creditLimit:500,balance:40})
  await db.suppliers.put({...b,id:'supplier',name:'مورد',balance:70})
  await db.sales.put({...b,id:'sale',customerId:'customer',dateKey:'2026-12-05',status:'confirmed',idempotencyKey:'sale',subtotal:100,discount:0,total:100,cashPaid:0,creditPaid:100,lines:[]})
  await db.debts.bulkPut([
    {...b,id:'customer-debt',partyType:'customer',partyId:'customer',referenceId:'sale',dateKey:'2026-12-05',originalAmount:100,remainingAmount:40,settled:false},
    {...b,id:'supplier-debt',partyType:'supplier',partyId:'supplier',referenceId:'s1',dateKey:'2026-12-05',originalAmount:90,remainingAmount:70,settled:false},
  ])
  await db.payments.bulkPut([
    {...b,id:'pay',partyType:'customer',partyId:'customer',dateKey:'2026-12-08',amount:40,idempotencyKey:'pay'},
    {...b,id:'supplier-pay',partyType:'supplier',partyId:'supplier',dateKey:'2026-12-09',amount:20,idempotencyKey:'supplier-pay'},
  ])
  await db.paymentAllocations.bulkPut([
    {...b,id:'allocation',paymentId:'pay',debtId:'customer-debt',allocationOrder:0,amount:40},
    {...b,id:'supplier-allocation',paymentId:'supplier-pay',debtId:'supplier-debt',allocationOrder:0,amount:20},
  ])
  await db.saleReturns.put({...b,id:'return',saleId:'sale',dateKey:'2026-12-07',totalAmount:30,refundMode:'cash',idempotencyKey:'return',lines:[]})
  await db.cashMovements.put({...b,id:'cash-refund',type:'sale_return',direction:'out',amount:10,referenceId:'return',dateKey:'2026-12-07',description:'refund'})
  const report=(end:string)=>buildStoreReport('s1','custom',new Date(),{start:'2026-12-05',end})
  expect(await report('2026-12-06')).toMatchObject({periodClosingCustomerDebt:100,periodClosingSupplierDebt:90,currentCustomerDebt:40,currentSupplierDebt:70})
  expect(await report('2026-12-07')).toMatchObject({periodClosingCustomerDebt:80,periodClosingSupplierDebt:90})
  expect(await report('2026-12-09')).toMatchObject({periodClosingCustomerDebt:40,periodClosingSupplierDebt:70})
  await db.paymentAllocations.delete('allocation')
  expect(await report('2026-12-06')).toMatchObject({periodClosingCustomerDebt:null,periodClosingSupplierDebt:90})
})

it('only combines linked payroll when its cloud and local ledger versions agree',async()=>{
  const timestamp='2026-12-06T00:00:00Z'
  const wage={id:'wage',storeId:'s1',employeeId:'employee',createdAt:timestamp,updatedAt:timestamp,dateKey:'2026-12-06',movementType:'bonus_accrual' as const,amountYer:75,payableDelta:75,advanceBalanceDelta:0,description:'bonus',idempotencyKey:'wage'}
  await db.employeeLedgerEntries.put(wage)
  await db.syncCursors.put({storeId:'s1',revision:5,updatedAt:timestamp})
  const range={start:'2026-12-06',end:'2026-12-06'}
  expect(await buildStoreReport('s1','custom',new Date(),range,{linked:[wage]})).toMatchObject({payrollExpense:75,profitAfterPayroll:-75,payrollSyncMismatch:false})
  expect(await buildStoreReport('s1','custom',new Date(),range,{linked:[{...wage,amountYer:100,payableDelta:100}]})).toMatchObject({payrollExpense:null,profitAfterPayroll:null,payrollSyncMismatch:true})
  await db.syncCursors.delete('s1')
  expect(await buildStoreReport('s1','custom',new Date(),range,{linked:[wage]})).toMatchObject({payrollExpense:null,payrollSyncMismatch:true})
})

it('keeps cancelled credit invoices outstanding until their actual reversal date',async()=>{
  const timestamp='2026-12-05T00:00:00Z'
  const b={storeId:'s1',createdAt:timestamp,updatedAt:timestamp}
  await db.customers.put({...b,id:'c',name:'عميل',creditLimit:500,balance:0})
  await db.suppliers.put({...b,id:'s',name:'مورد',balance:0})
  await db.sales.put({...b,id:'sale',customerId:'c',dateKey:'2026-12-05',status:'cancelled',idempotencyKey:'sale',subtotal:100,discount:0,total:100,cashPaid:0,creditPaid:100,lines:[]})
  await db.purchases.put({...b,id:'purchase',supplierId:'s',dateKey:'2026-12-05',status:'cancelled',idempotencyKey:'purchase',total:80,cashPaid:0,creditPaid:80,lines:[]})
  await db.debts.bulkPut([
    {...b,id:'c-debt',partyType:'customer',partyId:'c',referenceId:'sale',dateKey:'2026-12-05',originalAmount:100,remainingAmount:0,settled:true},
    {...b,id:'s-debt',partyType:'supplier',partyId:'s',referenceId:'purchase',dateKey:'2026-12-05',originalAmount:80,remainingAmount:0,settled:true},
  ])
  await db.stockMovements.bulkPut([
    {...b,id:'sale-cancel',dateKey:'2026-12-07',type:'sale_cancel',referenceId:'sale',productId:'p',quantityChange:1,costImpact:0},
    {...b,id:'purchase-cancel',dateKey:'2026-12-08',type:'purchase_cancel',referenceId:'purchase',productId:'p',quantityChange:-1,costImpact:0},
  ])
  const report=(end:string)=>buildStoreReport('s1','custom',new Date(),{start:'2026-12-05',end})
  expect(await report('2026-12-06')).toMatchObject({periodClosingCustomerDebt:100,periodClosingSupplierDebt:80})
  expect(await report('2026-12-07')).toMatchObject({periodClosingCustomerDebt:0,periodClosingSupplierDebt:80})
  expect(await report('2026-12-08')).toMatchObject({periodClosingCustomerDebt:0,periodClosingSupplierDebt:0})
  await db.stockMovements.delete('purchase-cancel')
  expect(await report('2026-12-06')).toMatchObject({periodClosingCustomerDebt:100,periodClosingSupplierDebt:null})
})

it('matches linked payroll using canonical sync identity including reversal references',async()=>{
  const timestamp='2026-12-06T00:00:00Z'
  const wage={id:'local-wage',storeId:'s1',employeeId:'local-employee',createdAt:timestamp,updatedAt:timestamp,dateKey:'2026-12-06',movementType:'bonus_accrual' as const,amountYer:75,payableDelta:75,advanceBalanceDelta:0,description:'bonus',idempotencyKey:'wage'}
  const reversal={...wage,id:'local-reversal',movementType:'reversal' as const,dateKey:'2026-12-07',payableDelta:-75,reversalOfId:'local-wage',idempotencyKey:'reversal'}
  await db.employeeLedgerEntries.bulkPut([wage,reversal])
  await db.syncCursors.put({storeId:'s1',revision:5,updatedAt:timestamp})
  await db.syncEntityMappings.bulkPut([
    {id:'m1',storeId:'s1',entityType:'employeeLedgerEntry',localId:'local-wage',remoteId:'cloud-wage',createdAt:timestamp,updatedAt:timestamp},
    {id:'m2',storeId:'s1',entityType:'employeeLedgerEntry',localId:'local-reversal',remoteId:'cloud-reversal',createdAt:timestamp,updatedAt:timestamp},
    {id:'m3',storeId:'s1',entityType:'employee',localId:'local-employee',remoteId:'cloud-employee',createdAt:timestamp,updatedAt:timestamp},
  ])
  const remote=[{...wage,id:'cloud-wage',employeeId:'cloud-employee'},{...reversal,id:'cloud-reversal',employeeId:'cloud-employee',reversalOfId:'cloud-wage'}]
  const range={start:'2026-12-07',end:'2026-12-07'}
  expect(await buildStoreReport('s1','custom',new Date(),range,{linked:remote})).toMatchObject({payrollExpense:-75,profitAfterPayroll:75,payrollSyncMismatch:false})
  expect(await buildStoreReport('s1','custom',new Date(),range,{linked:[remote[0],{...remote[1],reversalOfId:'other'}]})).toMatchObject({payrollExpense:null,payrollSyncMismatch:true})
})


describe('مقارنة الفترات الزمنية للتقارير', () => {
  it('يحسب فترة سابقة مساوية في عدد الأيام دون تداخل مع الفترة الحالية', () => {
    expect(getPreviousReportRange({start:'2026-12-01',end:'2026-12-07'})).toEqual({start:'2026-11-24',end:'2026-11-30'})
    expect(getPreviousReportRange({start:'2026-03-01',end:'2026-03-01'})).toEqual({start:'2026-02-28',end:'2026-02-28'})
    expect(getPreviousReportRange({start:'2024-03-01',end:'2024-03-02'})).toEqual({start:'2024-02-28',end:'2024-02-29'})
  })

  it('يرفض نطاقات المقارنة غير الصالحة', () => {
    expect(() => getPreviousReportRange({start:'2026-02-30',end:'2026-03-01'})).toThrow('فترة التقرير غير صالحة للمقارنة')
    expect(() => getPreviousReportRange({start:'2026-12-02',end:'2026-12-01'})).toThrow('فترة التقرير غير صالحة للمقارنة')
  })
})


describe('REP08 — report calendar boundaries', () => {
  it('uses the Aden midnight boundary for daily, monthly and yearly periods', () => {
    const before = new Date('2026-12-31T20:59:59.999Z')
    const after = new Date('2026-12-31T21:00:00.000Z')
    expect(getReportRange('today', before)).toEqual({start:'2026-12-31',end:'2026-12-31'})
    expect(getReportRange('today', after)).toEqual({start:'2027-01-01',end:'2027-01-01'})
    expect(getReportRange('month', after)).toEqual({start:'2027-01-01',end:'2027-01-01'})
    expect(getReportRange('year', after)).toEqual({start:'2027-01-01',end:'2027-01-01'})
    expect(getReportRange('week', after)).toEqual({start:'2026-12-26',end:'2027-01-01'})
  })

  it('rejects previous periods outside the supported date domain rather than returning year zero', () => {
    expect(() => getPreviousReportRange({start:'0000-12-31',end:'0001-01-01'})).toThrow('فترة التقرير غير صالحة للمقارنة')
    expect(() => getPreviousReportRange({start:'0001-01-01',end:'0001-01-01'})).toThrow('فترة التقرير غير صالحة للمقارنة')
    expect(getPreviousReportRange({start:'0001-01-02',end:'0001-01-02'})).toEqual({start:'0001-01-01',end:'0001-01-01'})
  })

  it('preserves the requested month buckets even for valid dates below year 100', async () => {
    const report = await buildStoreReport('s1','custom',new Date(),{start:'0099-01-15',end:'0099-08-20'})
    expect(report.dailyTrend.map(item=>item.key)).toEqual(['0099-01','0099-02','0099-03','0099-04','0099-05','0099-06','0099-07','0099-08'])
    expect(report.dailyTrend[0].start).toBe('0099-01-15')
    expect(report.dailyTrend[7].end).toBe('0099-08-20')
  })
})

describe('التحليلات الزمنية والمطاعم والمخزون والأجور', () => {
  it('يفصل مبيعات المطاعم عن ربح الأصناف ويحسب الاتجاه اليومي مع المرتجعات والمصروفات', async () => {
    const timestamp = '2026-12-06T09:00:00.000Z'
    const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
    await db.sales.bulkPut([
      { ...base, id: 'retail-sale', dateKey: '2026-12-06', status: 'confirmed', idempotencyKey: 'retail', subtotal: 1000, discount: 0, total: 1000, cashPaid: 1000, creditPaid: 0, lines: [{ lineId: 'retail-line', productId: 'p1', quantity: 2, enteredQuantity: 2, enteredUnit: 'piece', unitPrice: 500, lineTotal: 1000, cost: 600, costKnown: true }] },
      { ...base, id: 'restaurant-sale', dateKey: '2026-12-06', status: 'confirmed', sourceType: 'restaurant', restaurantOrderId: 'order-1', idempotencyKey: 'restaurant', subtotal: 500, discount: 0, total: 500, cashPaid: 500, creditPaid: 0, lines: [{ productId: 'menu-item', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 500, lineTotal: 500, cost: 0, costKnown: false }] },
    ])
    await db.saleReturns.bulkPut([
      { ...base, id: 'retail-return', dateKey: '2026-12-06', saleId: 'retail-sale', lines: [{ saleLineId: 'retail-line', productId: 'p1', quantity: 1, amount: 200, cost: 120 }], totalAmount: 200, refundMode: 'cash', idempotencyKey: 'retail-return' },
      { ...base, id: 'restaurant-return', dateKey: '2026-12-06', saleId: 'restaurant-sale', lines: [{ productId: 'menu-item', quantity: 1, amount: 100, cost: 0 }], totalAmount: 100, refundMode: 'cash', idempotencyKey: 'restaurant-return' },
    ])
    await db.expenses.put({ ...base, id: 'expense', dateKey: '2026-12-06', amount: 50, category: 'تشغيل' })
    await db.damages.put({ ...base, id: 'damage', dateKey: '2026-12-06', productId: 'p1', quantity: 1, cost: 20, idempotencyKey: 'damage' })
    await db.purchases.put({ ...base, id: 'purchase', dateKey: '2026-12-06', status: 'confirmed', idempotencyKey: 'purchase', total: 300, cashPaid: 300, creditPaid: 0, lines: [{ lineId: 'purchase-line', productId: 'p1', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitCost: 300, lineTotal: 300 }] })
    await db.purchaseReturns.put({ ...base, id: 'purchase-return', dateKey: '2026-12-06', purchaseId: 'purchase', lines: [{ purchaseLineId: 'purchase-line', productId: 'p1', quantity: 1, amount: 50 }], totalAmount: 50, idempotencyKey: 'purchase-return' })

    const report = await buildStoreReport('s1', 'custom', new Date(), { start: '2026-12-06', end: '2026-12-06' })
    expect(report.restaurantSummary).toEqual({ invoiceCount: 1, grossSales: 500, returnedSales: 100, netSales: 400, returnCount: 1 })
    expect(report).toMatchObject({ sales: 1200, profit: 250, profitAvailable: false, profitAfterPayroll: null, unknownCostSalesTotal: 400 })
    expect(report.dailyTrend).toHaveLength(1)
    expect(report.productQuantities.map(item => item.productId)).toEqual(['p1'])
    expect(report.dailyTrend[0]).toMatchObject({
      grossSales: 1500, returns: 300, netSales: 1200,
      restaurantGrossSales: 500, restaurantReturns: 100, restaurantNetSales: 400,
      inventoryNetSales: 800, costOfGoods: 600, returnedCost: 120,
      expenses: 50, damageCost: 20, profit: 250, profitAvailable: false, netPurchaseAmount: 250,
    })
  })

  it('يعرض حركة المخزون الموقعة لكل صنف ويعزل بيانات المحلات', async () => {
    const timestamp = '2026-12-06T09:00:00.000Z'
    const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
    await db.products.put({ ...base, id: 'p1', name: 'قهوة', quantity: 10, unit: 'piece', unitsPerCarton: 1, stockValue: 1000, lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 2, archived: false })
    await db.stockMovements.bulkPut([
      { ...base, id: 'purchase-move', dateKey: '2026-12-06', productId: 'p1', type: 'purchase', quantityChange: 5, costImpact: 500, referenceId: 'purchase' },
      { ...base, id: 'sale-move', dateKey: '2026-12-06', productId: 'p1', type: 'sale', quantityChange: -2, costImpact: -200, referenceId: 'sale' },
      { ...base, id: 'damage-move', dateKey: '2026-12-06', productId: 'p1', type: 'damage', quantityChange: -1, costImpact: -100, referenceId: 'damage' },
      { ...base, id: 'count-move', dateKey: '2026-12-06', productId: 'p1', type: 'count', quantityChange: 1, costImpact: 0, referenceId: 'count' },
      { ...base, id: 'foreign-move', storeId: 's2', dateKey: '2026-12-06', productId: 'p1', type: 'purchase', quantityChange: 900, costImpact: 900, referenceId: 'foreign' },
    ])
    const report = await buildStoreReport('s1', 'custom', new Date(), { start: '2026-12-06', end: '2026-12-06' })
    expect(report.stockMovementAnalysis).toHaveLength(1)
    expect(report.stockMovementAnalysis[0]).toMatchObject({
      productId: 'p1', productName: 'قهوة', movementCount: 4,
      quantityChange: 3, costImpact: 200,
      byType: { purchase: 5, sale: -2, damage: -1, count: 1 },
    })
  })

  it('يجمع استحقاقات الموظفين وخصوماتهم ومدفوعاتهم ويعكس الحركات الملغاة حسب الموظف', async () => {
    const timestamp = '2026-12-06T09:00:00.000Z'
    const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
    await db.employees.bulkPut([
      { ...base, id: 'employee-1', fullName: 'أحمد', jobTitle: 'بائع', status: 'active' },
      { ...base, id: 'employee-2', fullName: 'سعيد', jobTitle: 'محاسب', status: 'active' },
    ])
    await db.employeeLedgerEntries.bulkPut([
      { ...base, id: 'wage-1', employeeId: 'employee-1', dateKey: '2026-12-06', movementType: 'wage_accrual', amountYer: 100, payableDelta: 100, advanceBalanceDelta: 0, description: 'أجر', idempotencyKey: 'wage-1' },
      { ...base, id: 'wage-2', employeeId: 'employee-1', dateKey: '2026-12-06', movementType: 'wage_accrual', amountYer: 400, payableDelta: 400, advanceBalanceDelta: 0, description: 'أجر إضافي', idempotencyKey: 'wage-2' },
      { ...base, id: 'wage-reversal', employeeId: 'employee-1', dateKey: '2026-12-06', movementType: 'reversal', amountYer: 100, payableDelta: -100, advanceBalanceDelta: 0, reversalOfId: 'wage-1', description: 'عكس حركة', idempotencyKey: 'wage-reversal' },
      { ...base, id: 'deduction-1', employeeId: 'employee-1', dateKey: '2026-12-06', movementType: 'deduction', amountYer: 50, payableDelta: -50, advanceBalanceDelta: 0, description: 'خصم', idempotencyKey: 'deduction-1' },
      { ...base, id: 'payment-1', employeeId: 'employee-1', dateKey: '2026-12-06', movementType: 'payment', amountYer: 200, payableDelta: -200, advanceBalanceDelta: 0, description: 'صرف', idempotencyKey: 'payment-1' },
      { ...base, id: 'advance-1', employeeId: 'employee-1', dateKey: '2026-12-06', movementType: 'advance_issued', amountYer: 100, payableDelta: 0, advanceBalanceDelta: 100, description: 'سلفة', idempotencyKey: 'advance-1' },
      { ...base, id: 'bonus-2', employeeId: 'employee-2', dateKey: '2026-12-06', movementType: 'bonus_accrual', amountYer: 75, payableDelta: 75, advanceBalanceDelta: 0, description: 'مكافأة', idempotencyKey: 'bonus-2' },
    ])
    const report = await buildStoreReport('s1', 'custom', new Date(), { start: '2026-12-06', end: '2026-12-06' }, 'local')
    expect(report.payrollExpense).toBe(425)
    expect(report.payrollByEmployee).toEqual([
      { employeeId: 'employee-1', name: 'أحمد', jobTitle: 'بائع', movementCount: 6, earned: 400, deductions: 50, payrollExpense: 350, paid: 200, advancesIssued: 100, advanceRepayments: 0, advanceRecoveries: 0 },
      { employeeId: 'employee-2', name: 'سعيد', jobTitle: 'محاسب', movementCount: 1, earned: 75, deductions: 0, payrollExpense: 75, paid: 0, advancesIssued: 0, advanceRepayments: 0, advanceRecoveries: 0 },
    ])
  })
})


it('يعرض تحليل العملاء والتنبيهات المبنية على المبيعات والديون والمخزون', async () => {
  const timestamp = '2026-12-06T09:00:00.000Z'
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
  await db.customers.put({ ...base, id: 'customer-1', name: 'ليلى', phone: '700000000', creditLimit: 1000, balance: 80 })
  await db.products.put({ ...base, id: 'p1', name: 'قهوة', quantity: 1, unit: 'piece', unitsPerCarton: 1, stockValue: 50, lastKnownCost: 50, retailPrice: 100, wholesalePrice: 90, reorderLevel: 2, archived: false })
  await db.sales.put({
    ...base, id: 'customer-sale', dateKey: '2026-12-06', customerId: 'customer-1',
    status: 'confirmed', idempotencyKey: 'customer-sale', subtotal: 100, discount: 0,
    total: 100, cashPaid: 20, creditPaid: 80,
    lines: [{ lineId: 'customer-sale-line', productId: 'p1', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 100, lineTotal: 100, cost: 50, costKnown: true }],
  })
  await db.saleReturns.put({
    ...base, id: 'customer-return', dateKey: '2026-12-06', saleId: 'customer-sale',
    lines: [{ saleLineId: 'customer-sale-line', productId: 'p1', quantity: 1, amount: 10, cost: 5 }],
    totalAmount: 10, refundMode: 'cash', idempotencyKey: 'customer-return',
  })
  await db.debts.put({
    ...base, id: 'customer-debt', partyType: 'customer', partyId: 'customer-1',
    referenceId: 'customer-sale', dateKey: '2026-12-06', originalAmount: 80,
    remainingAmount: 80, settled: false,
  })
  await db.cashMovements.put({ ...base, id: 'customer-refund-cash', dateKey: '2026-12-06', type: 'sale_return', direction: 'out', amount: 10, referenceId: 'customer-return', description: 'رد نقدي للعميل' })
  await db.expenses.put({ ...base, id: 'large-expense', dateKey: '2026-12-06', amount: 200, category: 'تشغيل' })
  await db.cashMovements.put({ ...base, id: 'cash-out', dateKey: '2026-12-06', type: 'withdrawal', direction: 'out', amount: 50, referenceId: 'cash', description: 'مصروف نقدي' })

  const report = await buildStoreReport('s1', 'custom', new Date(), { start: '2026-12-06', end: '2026-12-06' })
  expect(report.customerSalesAnalysis).toEqual([{
    customerId: 'customer-1', name: 'ليلى', phone: '700000000',
    invoiceCount: 1, grossSales: 100, returnedSales: 10, creditSales: 80,
    currentBalance: 80, netSales: 90,
  }])
  expect(report.insights.map(item => item.code)).toEqual(expect.arrayContaining(['negative_profit', 'negative_cash_flow', 'low_stock']))
})


it('reports variant-level stock movements and reorder alerts for clothing and electronics inventory', async () => {
  const timestamp = '2026-12-06T09:00:00.000Z'
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
  await db.products.put({
    ...base, id: 'phone', name: 'هاتف', quantity: 10, unit: 'piece',
    unitsPerCarton: 1, stockValue: 10000, lastKnownCost: 1000,
    retailPrice: 1300, wholesalePrice: 1200, reorderLevel: 5, archived: false,
  })
  await db.productVariants.bulkPut([
    {
      ...base, id: 'phone-red-128', productId: 'phone', size: '128GB', color: 'أحمر',
      attributes: { ram: '8GB' }, quantity: 1, stockValue: 1000, unitCost: 1000,
      retailPrice: 1300, wholesalePrice: 1200, reorderLevel: 2, archived: false,
    },
    {
      ...base, id: 'phone-black-256', productId: 'phone', size: '256GB', color: 'أسود',
      attributes: { ram: '12GB' }, quantity: 9, stockValue: 9000, unitCost: 1000,
      retailPrice: 1500, wholesalePrice: 1400, reorderLevel: 2, archived: false,
    },
  ])
  await db.stockMovements.bulkPut([
    { ...base, id: 'variant-sale', dateKey: '2026-12-06', productId: 'phone', variantId: 'phone-red-128', type: 'sale', quantityChange: -1, costImpact: -1000, referenceId: 'sale' },
    { ...base, id: 'variant-return', dateKey: '2026-12-06', productId: 'phone', variantId: 'phone-red-128', type: 'sale_return', quantityChange: 1, costImpact: 1000, referenceId: 'return' },
    { ...base, id: 'variant-purchase', dateKey: '2026-12-06', productId: 'phone', variantId: 'phone-black-256', type: 'purchase', quantityChange: 3, costImpact: 3000, referenceId: 'purchase' },
  ])

  const report = await buildStoreReport('s1', 'custom', new Date(), { start: '2026-12-06', end: '2026-12-06' })
  expect(report.stockMovementAnalysis).toHaveLength(1)
  expect(report.stockMovementAnalysis[0]).toMatchObject({ productId: 'phone', movementCount: 3, quantityChange: 3, costImpact: 3000 })
  expect(report.variantStockMovementAnalysis).toHaveLength(2)
  expect(report.variantStockMovementAnalysis.find(item => item.variantId === 'phone-red-128')).toMatchObject({
    productName: 'هاتف', variantLabel: '128GB · أحمر · ram: 8GB',
    movementCount: 2, quantityChange: 0, byType: { sale: -1, sale_return: 1 },
  })
  expect(report.lowStockAnalysis).toEqual([{
    key: 'variant:phone-red-128', productId: 'phone', variantId: 'phone-red-128',
    productName: 'هاتف', variantLabel: '128GB · أحمر · ram: 8GB',
    quantity: 1, reorderLevel: 2, shortage: 1,
  }])
  expect(report.insights.find(item => item.code === 'low_stock')?.detail).toContain('0 صنفاً و1 خياراً')
})


it('does not report a false overall loss when restaurant revenue has no recipe cost', async () => {
  const timestamp = '2026-12-06T09:00:00.000Z'
  const base = { storeId: 's1', createdAt: timestamp, updatedAt: timestamp }
  await db.sales.put({
    ...base, id: 'restaurant-sale-only', dateKey: '2026-12-06', sourceType: 'restaurant',
    status: 'confirmed', idempotencyKey: 'restaurant-sale-only', subtotal: 500, discount: 0,
    total: 500, cashPaid: 500, creditPaid: 0,
    lines: [{ productId: 'meal', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 500, lineTotal: 500, cost: 0, costKnown: false }],
  })
  await db.expenses.put({ ...base, id: 'restaurant-expense', dateKey: '2026-12-06', amount: 900, category: 'تشغيل' })
  const report = await buildStoreReport('s1', 'custom', new Date(), { start: '2026-12-06', end: '2026-12-06' })
  expect(report.profitAvailable).toBe(false)
  expect(report.profitAfterPayroll).toBeNull()
  expect(report.insights.some(item => item.code === 'negative_profit')).toBe(false)
  expect(report.insights.some(item => item.code === 'incomplete_costs')).toBe(true)
})


it('recognizes legacy restaurant orders without sourceType and excludes their menu lines from retail stock quantities', async () => {
  const timestamp = '2026-12-06T09:00:00.000Z'
  await db.sales.put({
    id: 'legacy-restaurant-sale', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
    dateKey: '2026-12-06', restaurantOrderId: 'legacy-order-1',
    status: 'confirmed', idempotencyKey: 'legacy-restaurant-sale',
    subtotal: 300, discount: 0, total: 300, cashPaid: 300, creditPaid: 0,
    lines: [{ productId: 'menu-meal', quantity: 1, enteredQuantity: 1, enteredUnit: 'piece', unitPrice: 300, lineTotal: 300, cost: 0, costKnown: false }],
  })
  const report = await buildStoreReport('s1', 'custom', new Date(), { start: '2026-12-06', end: '2026-12-06' })
  expect(report.restaurantSummary).toMatchObject({ invoiceCount: 1, grossSales: 300, netSales: 300 })
  expect(report.profitAvailable).toBe(false)
  expect(report.productQuantities).toEqual([])
  expect(report.hasUnknownCosts).toBe(true)
  expect(report.dailyTrend[0]).toMatchObject({restaurantGrossSales:300,inventoryGrossSales:0,restaurantNetSales:300,inventoryNetSales:0,profitAvailable:false,profit:0})

  // FIN03-007: a cancellation in a later period, with only the legacy
  // restaurantOrderId discriminator, must not fabricate a retail loss.
  await db.sales.update('legacy-restaurant-sale',{status:'cancelled',restaurantCancelledDateKey:'2026-12-07'})
  const reversal=await buildStoreReport('s1','custom',new Date(),{start:'2026-12-07',end:'2026-12-07'})
  expect(reversal).toMatchObject({sales:-300,profit:0,profitAvailable:false,hasUnknownCosts:true,unknownCostSalesTotal:-300,cancelledSalesAmount:300})
  expect(reversal.dailyTrend[0]).toMatchObject({restaurantReturns:300,inventoryReturns:0,restaurantNetSales:-300,inventoryNetSales:0,profitAvailable:false,profit:0})
  expect(reversal.productQuantities).toEqual([])
  const historic=await buildStoreReport('s1','custom',new Date(),{start:'2026-12-06',end:'2026-12-06'})
  expect(historic.dailyTrend[0]).toEqual(report.dailyTrend[0])
})


it('DB01: historical restaurant debt remains intact until the dated cancellation, including allocated payments',async()=>{
 const b={storeId:'s1',createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-07T00:00:00Z'}
 await db.customers.put({...b,id:'c',name:'عميل',creditLimit:500,balance:0})
 await db.sales.put({...b,id:'sale',customerId:'c',dateKey:'2026-12-05',status:'cancelled',sourceType:'restaurant',restaurantOrderId:'order',restaurantCancelledDateKey:'2026-12-07',idempotencyKey:'sale',subtotal:150,discount:0,total:150,cashPaid:50,creditPaid:100,lines:[]})
 await db.debts.put({...b,id:'debt',partyType:'customer',partyId:'c',referenceId:'sale',dateKey:'2026-12-05',originalAmount:100,remainingAmount:0,settled:true})
 await db.payments.put({...b,id:'pay',dateKey:'2026-12-06',partyType:'customer',partyId:'c',amount:30,idempotencyKey:'pay'})
 await db.paymentAllocations.put({...b,id:'allocation',paymentId:'pay',debtId:'debt',allocationOrder:1,amount:30})
 await db.cashMovements.bulkPut([
 {...b,id:'sale-cash',dateKey:'2026-12-05',type:'sale',direction:'in',amount:50,referenceId:'sale',description:'sale'},
 {...b,id:'payment-cash',dateKey:'2026-12-06',type:'customer_payment',direction:'in',amount:30,referenceId:'pay',description:'payment'},
 {...b,id:'refund-cash',dateKey:'2026-12-07',type:'sale_return',direction:'out',amount:80,referenceId:'sale',description:'refund'},
 ])
 const report=(day:string)=>buildStoreReport('s1','custom',new Date(),{start:day,end:day})
 expect(await report('2026-12-05')).toMatchObject({sales:150,periodClosingCustomerDebt:100,unresolvedCancellationCount:0})
 expect(await report('2026-12-06')).toMatchObject({sales:0,periodClosingCustomerDebt:70,unresolvedCancellationCount:0})
 expect(await report('2026-12-07')).toMatchObject({sales:-150,periodClosingCustomerDebt:0,cancelledSalesAmount:150,unresolvedCancellationCount:0})
})

it('DB01: explicitly verified legacy opening debt is reconstructible without inventing a reference',async()=>{
 const b={storeId:'s1',createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z'}
 await db.customers.put({...b,id:'c',name:'عميل',creditLimit:500,balance:70})
 await db.debts.put({...b,id:'debt',partyType:'customer',partyId:'c',referenceId:'legacy',isOpeningDebt:true,dateKey:'2026-12-05',originalAmount:70,remainingAmount:70,settled:false})
 expect(await buildStoreReport('s1','custom',new Date(),{start:'2026-12-05',end:'2026-12-05'})).toMatchObject({periodClosingCustomerDebt:70})
 await db.debts.update('debt',{isOpeningDebt:false})
 expect(await buildStoreReport('s1','custom',new Date(),{start:'2026-12-05',end:'2026-12-05'})).toMatchObject({periodClosingCustomerDebt:null})
})

it('FIN03-011 calculates the requested payroll period without summing unrelated lifetime balances', async () => {
  const base={storeId:'s1',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z',movementType:'bonus_accrual' as const,advanceBalanceDelta:0,description:'fixture'}
  const max=Number.MAX_SAFE_INTEGER
  await db.employeeLedgerEntries.bulkPut([
    {...base,id:'old-a',employeeId:'a',dateKey:'2026-12-01',amountYer:max,payableDelta:max,idempotencyKey:'old-a'},
    {...base,id:'old-b',employeeId:'b',dateKey:'2026-12-01',amountYer:max,payableDelta:max,idempotencyKey:'old-b'},
    {...base,id:'today-c',employeeId:'c',dateKey:'2026-12-10',amountYer:75,payableDelta:75,idempotencyKey:'today-c'},
  ])
  const report=await buildStoreReport('s1','custom',new Date(),{start:'2026-12-10',end:'2026-12-10'},'local')
  expect(report).toMatchObject({payrollExpense:75,profitAfterPayroll:-75})
  expect(report.payrollByEmployee).toHaveLength(1)
  expect(report.payrollByEmployee?.[0]).toMatchObject({employeeId:'c',earned:75,payrollExpense:75})
  await expect(buildStoreReport('s1','custom',new Date(),{start:'2026-12-01',end:'2026-12-10'},'local')).rejects.toThrow('الحد الحسابي الآمن')
})

it('FIN03-011 payroll report signed totals are independent of primary-key order',async()=>{
  const base={storeId:'s1',employeeId:'a',createdAt:'2026-12-10T00:00:00Z',updatedAt:'2026-12-10T00:00:00Z',dateKey:'2026-12-10',advanceBalanceDelta:0,description:'fixture'}
  const max=Number.MAX_SAFE_INTEGER
  await db.employeeLedgerEntries.bulkPut([
    {...base,id:'a',movementType:'bonus_accrual',amountYer:max,payableDelta:max,idempotencyKey:'a'},
    {...base,id:'b',movementType:'bonus_accrual',amountYer:2,payableDelta:2,idempotencyKey:'b'},
    {...base,id:'c',movementType:'reversal',amountYer:2,payableDelta:-2,reversalOfId:'b',reason:'correction',idempotencyKey:'c'},
  ])
  const report=await buildStoreReport('s1','custom',new Date(),{start:'2026-12-10',end:'2026-12-10'},'local')
  expect(report.payrollExpense).toBe(max)
  expect(report.profitAfterPayroll).toBe(-max)
  expect(report.payrollByEmployee?.[0]).toMatchObject({earned:max,payrollExpense:max,movementCount:3})
  expect(await db.employeeLedgerEntries.count()).toBe(3)
})
