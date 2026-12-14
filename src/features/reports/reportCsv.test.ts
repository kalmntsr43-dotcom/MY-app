import { describe, expect, it } from 'vitest'
import { buildReportCsv, type ReportData } from './reportCsv'

const report = {
  range: { start: '2026-12-10', end: '2026-12-10' },
  sales: 1250, grossSales: 1500, returnedSales: 250, costOfGoods: 700,
  unknownCostLineCount: 1, hasUnknownCosts: true, expenses: 100, damageCost: 20,
  profit: 430, profitAvailable: true, payrollExpense: null, profitAfterPayroll: null, cashIn: 1000, cashOut: 300, netCashFlow: 700, cashBalance: 5000,
  periodOpeningCash: 4300, openingCashInPeriod: 0, periodClosingCash: 5000, cashLedgerBalance: 5000, cashLedgerDifference: 0, cashLedgerMatchesBalance: true,
  cancelledSalesAmount: 0, cancelledPurchaseAmount: 0, unresolvedCancellationCount: 0,
  currentCustomerDebt: 200, currentSupplierDebt: 300, periodClosingCustomerDebt: 250, periodClosingSupplierDebt: 350, payrollSyncMismatch: false,
  purchaseAmount: 900, purchaseReturnAmount: 100, netPurchaseAmount: 800,
  purchaseCashPaid: 600, purchaseCreditPaid: 300,
  restaurantSummary: { invoiceCount: 1, grossSales: 500, returnedSales: 50, netSales: 450, returnCount: 1 },
  dailyTrend: [{ key: '2026-12-10', label: '12-10', start: '2026-12-10', end: '2026-12-10', grossSales: 1500, returns: 250, netSales: 1250, restaurantGrossSales: 500, restaurantReturns: 50, restaurantNetSales: 450, inventoryGrossSales: 1000, inventoryReturns: 200, inventoryNetSales: 800, costOfGoods: 600, returnedCost: 120, expenses: 100, damageCost: 20, purchaseAmount: 900, purchaseReturns: 100, netPurchaseAmount: 800, invoiceCount: 2, profit: 60 }],
  stockMovementAnalysis: [{ productId: 'p1', productName: 'قهوة', movementCount: 3, quantityChange: 2, costImpact: 300, byType: { opening: 0, purchase: 5, sale: -2, sale_return: 0, purchase_return: 0, damage: -1, count: 0, sale_cancel: 0, purchase_cancel: 0 } }],
  variantStockMovementAnalysis: [{ variantId: 'v1', productId: 'p1', productName: 'هاتف', variantLabel: '128GB · أسود', movementCount: 2, quantityChange: 1, costImpact: 100, byType: { opening: 0, purchase: 2, sale: -1, sale_return: 0, purchase_return: 0, damage: 0, count: 0, sale_cancel: 0, purchase_cancel: 0 } }],
  lowStockAnalysis: [{ key: 'variant:v1', productId: 'p1', variantId: 'v1', productName: 'هاتف', variantLabel: '128GB · أسود', quantity: 1, reorderLevel: 3, shortage: 2 }],
  payrollByEmployee: null,
  customerSalesAnalysis: [{ customerId: 'c1', name: 'ليلى', phone: '700', invoiceCount: 1, grossSales: 1000, returnedSales: 100, netSales: 900, creditSales: 500, currentBalance: 250 }],
  insights: [{ code: 'low_stock', level: 'warning', title: 'أصناف وصلت إلى حد إعادة الطلب', detail: 'يوجد صنف واحد.' }],
  productQuantities: [{ productId: 'p1', name: 'قهوة', quantity: 4 }],
  categoryProfitability: [{
    key: 'food', name: 'مواد غذائية', category: 'مواد غذائية',
    quantitySold: 5, quantityReturned: 1, sales: 1500, returnedSales: 250,
    cost: 800, returnedCost: 100, unknownCostLines: 1,
    netQuantity: 4, netSales: 1250, netCost: 700, grossProfit: 550,
  }],
  variantProfitability: [],
  supplierPurchaseAnalysis: [{
    supplierId: 's1', name: 'مورد، رئيسي', invoiceCount: 2, lines: 3,
    purchaseAmount: 900, returnedAmount: 100, netPurchaseAmount: 800,
    cashPaid: 600, creditPaid: 300,
  }],
  productPurchaseAnalysis: [{
    key: 'p1', productId: 'p1', productName: 'قهوة', category: 'مواد غذائية',
    variantLabel: 'كيس "كبير"', quantity: 5, returnedQuantity: 1, netQuantity: 4,
    amount: 900, returnedAmount: 100, netAmount: 800, averageUnitCost: 160,
    costUnitLabel: 'للحبة',
    supplierComparison: [{
      supplierId: 's1', name: 'مورد، رئيسي', quantity: 5, amount: 900,
      netQuantity: 4, netAmount: 800, averageUnitCost: 200, invoiceCount: 2,
    }],
  }],
  purchaseCostHistory: [{
    key: 'line-1', dateKey: '2026-12-10', productName: '=HYPERLINK("x")',
    variantLabel: 'عادي', supplierName: 'مورد', quantity: 5, unitCost: 180,
    enteredQuantity: 5, enteredUnit: 'حبة', lineTotal: 900,
  }],
} as unknown as ReportData

describe('تصدير التقارير إلى CSV', () => {
  it('يضيف UTF-8 BOM ويصدر الملخص والتفاصيل العربية والقيم المالية', () => {
    const csv = buildReportCsv(report)
    expect(csv.charCodeAt(0)).toBe(0xFEFF)
    expect(csv).toContain('"صافي الربح التقديري قبل الأجور"')
    expect(csv).toContain('الربح لا يشمل استحقاقات سجل الأجور المستقل')
    expect(csv).toContain('"قهوة"')
    expect(csv).toContain('"1250"')
    expect(csv).toContain('"مورد، رئيسي"')
    expect(csv).toContain('"كيس ""كبير""؛ تكلفة الوحدة للحبة"')
    expect(csv.endsWith('\r\n')).toBe(true)
  })
  it('يصدر صافي التدفق النقدي الموجب والسالب والصفر', () => {
    for (const value of [700, -150, 0]) {
      const csv = buildReportCsv({ ...report, netCashFlow: value })
      expect(csv).toContain('"الملخص","صافي الحركة النقدية للفترة (دون الافتتاح)","","","' + value + '"')
      expect(csv).not.toContain('"undefined"')
    }
  })
  it('does not export a zero average for return-only purchases', () => {
    const csv = buildReportCsv({ ...report, productPurchaseAnalysis: report.productPurchaseAnalysis.map(item => ({ ...item, netQuantity: -1, netAmount: -100, averageUnitCost: 0, supplierComparison: [] })) })
    expect(csv).toContain('"-1","-100","غير متاح"')
  })
  it('يحمي النصوص التي قد تفسرها برامج الجداول كصيغ', () => {
    const csv = buildReportCsv(report)
    expect(csv).toContain('"\'=HYPERLINK(""x"")"')
  })
})

it('exports payroll-adjusted profit including zero and negative values only when available', () => {
  for (const payrollExpense of [0, 500, -100]) {
    const profitAfterPayroll = report.profit - payrollExpense
    const csv = buildReportCsv({ ...report, payrollExpense, profitAfterPayroll })
    expect(csv).toContain('"الملخص","صافي مصروف الأجور","","","' + payrollExpense + '"')
    expect(csv).toContain('"الملخص","الربح التقديري بعد الأجور","","","' + profitAfterPayroll + '"')
    expect(csv).not.toContain('الربح لا يشمل استحقاقات سجل الأجور المستقل')
  }
  expect(buildReportCsv(report)).not.toContain('"الربح التقديري بعد الأجور"')
})

it('exports historical cash balances separately and flags ledger mismatches', () => {
  const csv = buildReportCsv({...report,periodClosingCash: 4700,cashLedgerDifference: -20,cashLedgerMatchesBalance:false})
  expect(csv).toContain('"الملخص","رصيد نهاية الفترة (حسب الحركات)","","","4700"')
  expect(csv).toContain('"الملخص","فرق مطابقة الصندوق","","","-20"')
  expect(csv).toContain('الأرصدة التاريخية تحتاج إلى مراجعة')
})

it('distinguishes historical debt from current amounts and exports unavailable history explicitly',()=>{
  expect(buildReportCsv(report)).toContain('"الملخص","ديون العملاء في نهاية الفترة","","","250"')
  const csv=buildReportCsv({...report,periodClosingCustomerDebt:null,payrollSyncMismatch:true})
  expect(csv).toContain('"الملخص","ديون العملاء في نهاية الفترة","","","غير متاح"')
  expect(csv).toContain('سجل الأجور السحابي لا يطابق النسخة المالية المحلية')
})


it('exports restaurant, time-series and stock movement analytics', () => {
  const csv = buildReportCsv(report, 'restaurant')
  expect(csv).toContain('"المطاعم","صافي مبيعات المطاعم (دون تكلفة الوصفات)"')
  expect(csv).toContain('"الاتجاه الزمني","12-10"')
  expect(csv).toContain('"حركة المخزون","قهوة"')
})

it('exports per-employee payroll detail only when the authoritative payroll ledger is available', () => {
  const csv = buildReportCsv({
    ...report,
    payrollByEmployee: [{
      employeeId: 'employee-1', name: 'أحمد', jobTitle: 'بائع', movementCount: 3,
      earned: 500, deductions: 50, payrollExpense: 450, paid: 200,
      advancesIssued: 100, advanceRepayments: 0, advanceRecoveries: 0,
    }],
  } as ReportData)
  expect(csv).toContain('"أجور الموظفين","أحمد","بائع","3","500","50","450"')
  expect(buildReportCsv(report)).not.toContain('"أجور الموظفين"')
})


it('exports customer balances and rule-based insights', () => {
  const csv = buildReportCsv(report)
  expect(csv).toContain('"تحليل العملاء","ليلى","700","1","900","500"')
  expect(csv).toContain('"مؤشرات وتنبيهات","أصناف وصلت إلى حد إعادة الطلب","low_stock"')
})


it('keeps restaurant-only rows and trend labels out of non-restaurant activity exports', () => {
  const csv = buildReportCsv(report, 'grocery')
  expect(csv).not.toContain('المطاعم')
  expect(csv).not.toContain('مطعم')
  expect(csv).not.toContain('صافي مبيعات المطعم:')
  expect(csv).toContain('"حركة خيارات المخزون","هاتف","128GB · أسود"')
  expect(csv).toContain('"إعادة الطلب","هاتف","128GB · أسود"')
})

it('marks overall profit unavailable when restaurant recipe costs are not included', () => {
  const csv = buildReportCsv({ ...report, profitAvailable: false, profit: -250 }, 'restaurant')
  expect(csv).toContain('"الملخص","صافي الربح التقديري قبل الأجور","","","غير متاح لوجود مبيعات دون تكلفة مكتملة"')
  expect(csv).not.toContain('"الملخص","صافي الربح التقديري قبل الأجور","","","-250"')
})


it('exports available payroll expense without fabricating profit-after-payroll when total profit is unavailable', () => {
  const csv = buildReportCsv({
    ...report,
    profitAvailable: false,
    payrollExpense: 120,
    profitAfterPayroll: null,
  } as ReportData, 'restaurant')
  expect(csv).toContain('"الملخص","صافي مصروف الأجور","","","120"')
  expect(csv).not.toContain('"الملخص","الربح التقديري بعد الأجور"')
  expect(csv).toContain('"تنبيه","الربح الكلي"')
})

it('FIN03-010 does not export historical profit when cancellation evidence is missing', () => {
  const csv = buildReportCsv({
    ...report,
    unresolvedCancellationCount: 1,
    profitAvailable: false,
    profitAfterPayroll: null,
    dailyTrend: report.dailyTrend.map(bucket=>({...bucket,profitAvailable:true})),
  })
  expect(csv).toContain('"صافي الربح التقديري قبل الأجور","","","غير متاح لتعذر مطابقة تواريخ الإلغاءات"')
  expect(csv).toContain('تعذر تحديد تاريخ العكس؛ التقرير يحتاج إلى مراجعة')
  const trend=csv.split('\r\n').find(line=>line.startsWith('"الاتجاه الزمني"'))
  expect(trend).toContain(',"غير متاح",')
  expect(csv).not.toContain('"الربح التقديري بعد الأجور"')
})

it('REP08 exports signed net trend cost after returns, matching the financial summary', () => {
  const csv = buildReportCsv({
    ...report,
    costOfGoods: 480,
    dailyTrend: report.dailyTrend.map(bucket=>({...bucket,profitAvailable:true})),
  })
  expect(csv).toContain('"الملخص","تكلفة البضاعة المباعة","","","480"')
  expect(csv).toContain('"الاتجاه الزمني","12-10","2026-12-10 — 2026-12-10","2","1250","480","60"')
  const returnOnly = buildReportCsv({
    ...report,
    dailyTrend: report.dailyTrend.map(bucket=>({...bucket,costOfGoods:0,returnedCost:120,profitAvailable:true})),
  })
  expect(returnOnly).toContain('"الاتجاه الزمني","12-10","2026-12-10 — 2026-12-10","2","1250","-120","60"')
})

it('REP08 exports every signed stock movement type for both products and variants', () => {
  const byType = { opening:10,purchase:5,sale:-3,sale_return:2,purchase_return:-1,damage:-2,count:1,sale_cancel:3,purchase_cancel:-5 }
  const csv=buildReportCsv({
    ...report,
    stockMovementAnalysis:report.stockMovementAnalysis.map(item=>({...item,byType,quantityChange:10})),
    variantStockMovementAnalysis:report.variantStockMovementAnalysis.map(item=>({...item,byType,quantityChange:10})),
  })
  const details='افتتاح: 10؛ شراء: 5؛ بيع: -3؛ مرتجع بيع: 2؛ مرتجع شراء: -1؛ تالف: -2؛ جرد: 1؛ إلغاء بيع: 3؛ إلغاء شراء: -5'
  for(const section of ['حركة المخزون','حركة خيارات المخزون']){
    const row=csv.split('\r\n').find(line=>line.startsWith('"'+section+'"'))
    expect(row).toContain('"10",')
    expect(row).toContain(details)
  }
})
