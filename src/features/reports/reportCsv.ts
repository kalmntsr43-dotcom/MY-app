import type { buildStoreReport } from '../../domain/reports'
import { subtractSafeIntegers } from '../../domain/money'
import type { StockMovement, Store } from '../../domain/types'

export type ReportData = Awaited<ReturnType<typeof buildStoreReport>>
type CsvCell = string | number

const HEADERS = ['القسم', 'البيان', 'التصنيف', 'الكمية', 'القيمة', 'التكلفة', 'الربح', 'ملاحظات']

function safeText(value: string): string {
  return /^[\s]*[=+@\- \t\r]/.test(value) ? "'" + value : value
}

function encodeCell(value: CsvCell): string {
  const text = typeof value === 'string' ? safeText(value) : String(value)
  return '"' + text.replace(/"/g, '""') + '"'
}

function stockMovementDetails(byType: Record<StockMovement['type'], number>): string {
  return [
    'افتتاح: ' + byType.opening, 'شراء: ' + byType.purchase, 'بيع: ' + byType.sale,
    'مرتجع بيع: ' + byType.sale_return, 'مرتجع شراء: ' + byType.purchase_return,
    'تالف: ' + byType.damage, 'جرد: ' + byType.count,
    'إلغاء بيع: ' + byType.sale_cancel, 'إلغاء شراء: ' + byType.purchase_cancel,
  ].join('؛ ')
}

export function buildReportCsv(report: ReportData, activity?: Store['activity']): string {
  const rows: CsvCell[][] = [HEADERS, ['الفترة', report.range.start, '', '', report.range.end]]
  const summary: Array<[string, number | string]> = [
    ['صافي المبيعات', report.sales], ['إجمالي المبيعات قبل المرتجعات', report.grossSales],
    ['مرتجعات وإلغاءات المبيعات', report.returnedSales], ['منها إلغاءات المبيعات', report.cancelledSalesAmount], ['تكلفة البضاعة المباعة', report.costOfGoods],
    ['المصروفات', report.expenses], ['تكلفة التالف', report.damageCost],
    ['صافي الربح التقديري قبل الأجور', report.profitAvailable ? report.profit : report.unresolvedCancellationCount > 0 ? 'غير متاح لتعذر مطابقة تواريخ الإلغاءات' : 'غير متاح لوجود مبيعات دون تكلفة مكتملة'], ['المقبوضات', report.cashIn],
    ['المدفوعات', report.cashOut], ['صافي الحركة النقدية للفترة (دون الافتتاح)', report.netCashFlow], ['رصيد الصندوق الحالي', report.cashBalance],
    ['رصيد قبل بداية الفترة (حسب الحركات)', report.periodOpeningCash], ['الرصيد الافتتاحي المسجل خلال الفترة', report.openingCashInPeriod],
    ['رصيد نهاية الفترة (حسب الحركات)', report.periodClosingCash], ['فرق مطابقة الصندوق', report.cashLedgerDifference],
    ['ديون العملاء الحالية', report.currentCustomerDebt], ['ديون الموردين الحالية', report.currentSupplierDebt],
    ['إجمالي المشتريات', report.purchaseAmount], ['مرتجعات وإلغاءات المشتريات', report.purchaseReturnAmount], ['منها إلغاءات المشتريات', report.cancelledPurchaseAmount],
    ['صافي المشتريات', report.netPurchaseAmount], ['مدفوع المشتريات نقداً', report.purchaseCashPaid],
    ['المشتريات الآجلة', report.purchaseCreditPaid],
  ]
  for (const [label, value] of summary) rows.push(['الملخص', label, '', '', value])
  if (activity === 'restaurant') {
    rows.push(['المطاعم', 'عدد فواتير المطاعم', '', report.restaurantSummary.invoiceCount])
    rows.push(['المطاعم', 'إجمالي مبيعات المطاعم', '', '', report.restaurantSummary.grossSales])
    rows.push(['المطاعم', 'مرتجعات المطاعم', '', '', report.restaurantSummary.returnedSales])
    rows.push(['المطاعم', 'صافي مبيعات المطاعم (دون تكلفة الوصفات)', '', '', report.restaurantSummary.netSales])
    rows.push(['المطاعم', 'عدد المرتجعات والإلغاءات', '', report.restaurantSummary.returnCount])
  }
  for (const item of report.customerSalesAnalysis) {
    rows.push(['تحليل العملاء', item.name, item.phone, item.invoiceCount, item.netSales, item.creditSales, '', 'إجمالي المبيعات: ' + item.grossSales + '؛ المرتجعات: ' + item.returnedSales + '؛ الرصيد الحالي: ' + item.currentBalance])
  }
  for (const item of report.lowStockAnalysis) {
    rows.push(['إعادة الطلب', item.productName, item.variantLabel, item.quantity, item.reorderLevel, '', '', 'النقص عن حد إعادة الطلب: ' + item.shortage])
  }
  for (const item of report.insights) {
    rows.push(['مؤشرات وتنبيهات', item.title, item.code, '', '', '', '', item.level + '؛ ' + item.detail])
  }


  rows.push(['الملخص','ديون العملاء في نهاية الفترة','','',report.periodClosingCustomerDebt ?? 'غير متاح'])
  rows.push(['الملخص','ديون الموردين في نهاية الفترة','','',report.periodClosingSupplierDebt ?? 'غير متاح'])
  if(report.periodClosingCustomerDebt === null || report.periodClosingSupplierDebt === null) rows.push(['تنبيه','الديون التاريخية','','','','','','تعذر مطابقة سجل الديون التاريخية'])
  if(report.payrollSyncMismatch) rows.push(['تنبيه','مزامنة الأجور','','','','','','سجل الأجور السحابي لا يطابق النسخة المالية المحلية'])
  if (report.payrollExpense !== null) {
    rows.push(['الملخص', 'صافي مصروف الأجور', '', '', report.payrollExpense])
    if (report.profitAvailable && report.profitAfterPayroll !== null) {
      rows.push(['الملخص', 'الربح التقديري بعد الأجور', '', '', report.profitAfterPayroll])
    }
  } else {
    rows.push(['تنبيه', 'استحقاقات الموظفين', '', '', '', '', '', 'الربح لا يشمل استحقاقات سجل الأجور المستقل'])
  }
  if (!report.profitAvailable) {
    rows.push(['تنبيه', 'الربح الكلي', '', '', '', '', '', report.unresolvedCancellationCount > 0 ? 'غير متاح لتعذر مطابقة تواريخ الإلغاءات؛ راجع السجلات قبل اعتماد التقرير' : 'غير متاح لوجود مبيعات أو مرتجعات دون تكلفة مكتملة؛ لا يُعرض رقم جزئي على أنه ربح المحل'])
  }
  if (report.unresolvedCancellationCount > 0) rows.push(['تنبيه', 'تواريخ الإلغاءات', '', report.unresolvedCancellationCount, '', '', '', 'تعذر تحديد تاريخ العكس؛ التقرير يحتاج إلى مراجعة'])
  if (!report.cashLedgerMatchesBalance) rows.push(['تنبيه', 'مطابقة الصندوق', '', '', '', '', '', 'رصيد الصندوق الحالي لا يطابق سجل الحركات؛ الأرصدة التاريخية تحتاج إلى مراجعة'])
  if (report.hasUnknownCosts) rows.push(['تنبيه', 'تكاليف غير مكتملة', '', report.unknownCostLineCount, '', '', '', activity === 'restaurant' ? 'راجع تكاليف الأصناف ووصفات المطعم؛ لا تعتمد على الربح الكلي قبل اكتمال التكلفة' : 'راجع تكاليف الأصناف المسجلة؛ لا تعتمد على الربح الكلي قبل اكتمال التكلفة'])
  for (const item of report.productQuantities) rows.push(['كميات المنتجات', item.name, '', item.quantity])
  for (const item of report.categoryProfitability) {
    rows.push(['ربحية التصنيفات', item.name, item.category, item.netQuantity, item.netSales, item.netCost, item.grossProfit,
      item.unknownCostLines ? 'تكلفة مجهولة في ' + item.unknownCostLines + ' سطر' : ''])
  }
  for (const item of report.variantProfitability) {
    rows.push(['ربحية الخيارات', item.name, item.category, item.netQuantity, item.netSales, item.netCost, item.grossProfit,
      item.unknownCostLines ? 'تكلفة مجهولة في ' + item.unknownCostLines + ' سطر' : ''])
  }
  for (const item of report.supplierPurchaseAnalysis) {
    rows.push(['تحليل الموردين', item.name, '', item.invoiceCount, item.netPurchaseAmount, item.returnedAmount, '',
      'نقداً: ' + item.cashPaid + '؛ آجل: ' + item.creditPaid])
  }
  for (const item of report.productPurchaseAnalysis) {
    rows.push(['تكلفة شراء الأصناف', item.productName, item.category, item.netQuantity, item.netAmount, item.netQuantity > 0 ? item.averageUnitCost : 'غير متاح', '',
      item.variantLabel + '؛ تكلفة الوحدة ' + item.costUnitLabel])
    for (const supplier of item.supplierComparison) {
      rows.push(['مقارنة الموردين', supplier.name, item.productName, supplier.netQuantity, supplier.netAmount, supplier.averageUnitCost, '',
        supplier.invoiceCount + ' فاتورة'])
    }
  }
  for (const item of report.dailyTrend) {
    rows.push(['الاتجاه الزمني', item.label, item.start + ' — ' + item.end, item.invoiceCount, item.netSales, subtractSafeIntegers(item.costOfGoods, item.returnedCost, 'صافي تكلفة المخطط غير صالحة'), report.profitAvailable && item.profitAvailable ? item.profit : 'غير متاح',
      (activity === 'restaurant' ? 'صافي مبيعات المطعم: ' + item.restaurantNetSales + '؛ ' : '') + 'مصروفات: ' + item.expenses + '؛ صافي المشتريات: ' + item.netPurchaseAmount])
  }
  for (const item of report.stockMovementAnalysis) {
    rows.push(['حركة المخزون', item.productName, '', item.movementCount, item.quantityChange, item.costImpact, '',
      stockMovementDetails(item.byType)])
  }
  for (const item of report.variantStockMovementAnalysis) {
    rows.push(['حركة خيارات المخزون', item.productName, item.variantLabel, item.movementCount, item.quantityChange, item.costImpact, '',
      stockMovementDetails(item.byType)])
  }
  if (report.payrollByEmployee !== null) {
    for (const item of report.payrollByEmployee) {
      rows.push(['أجور الموظفين', item.name, item.jobTitle, item.movementCount, item.earned, item.deductions, item.payrollExpense,
        'مدفوع: ' + item.paid + '؛ سلف مصروفة: ' + item.advancesIssued + '؛ تسويات سلف: ' + item.advanceRepayments + '؛ استرداد: ' + item.advanceRecoveries])
    }
  }
  for (const item of report.purchaseCostHistory) {
    rows.push(['سجل تكلفة الشراء', item.productName, item.supplierName, item.enteredQuantity, item.lineTotal, item.unitCost, '',
      item.dateKey + '؛ ' + item.variantLabel + '؛ ' + item.enteredUnit])
  }
  return '\uFEFF' + rows.map((row) => row.map(encodeCell).join(',')).join('\r\n') + '\r\n'
}
