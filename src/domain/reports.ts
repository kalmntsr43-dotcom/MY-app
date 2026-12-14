import { db } from '../data/db'
import { adenDateKey } from './ledger'
import { subtractSafeIntegers, sumSafeIntegers } from './money'
import { calculatePeriodPayrollExpense } from './employeeLedger'
import { historicalDebtBalances } from './historicalDebt'
import { matchingPayrollLedger } from './reportPayroll'
import type { Employee, EmployeeLedgerEntry, EntityId, ProductVariant, SaleReturn, PurchaseReturn, StockMovement } from './types'

export type ReportPeriod = 'today' | 'week' | 'month' | 'year' | 'custom'

export interface ReportRange {
  start: string
  end: string
}

function isValidReportDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false
  const parsed = new Date(value + 'T00:00:00.000Z')
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export function getReportRange(period: ReportPeriod, date = new Date(), custom?: ReportRange): ReportRange {
  if (period === 'custom') {
    if (!custom) throw new Error('حدد بداية الفترة ونهايتها')
    if (!isValidReportDateKey(custom.start) || !isValidReportDateKey(custom.end) || custom.start > custom.end) {
      throw new Error('فترة التقرير غير صالحة؛ تحقق من تاريخ البداية والنهاية')
    }
    return custom
  }
  const end = adenDateKey(date)
  if (!isValidReportDateKey(end)) throw new Error('فترة التقرير غير صالحة؛ تحقق من التاريخ')
  const current = new Date(end + 'T00:00:00.000Z')
  if (period === 'today') return { start: end, end }
  if (period === 'week') {
    current.setUTCDate(current.getUTCDate() - 6)
  } else if (period === 'month') {
    current.setUTCDate(1)
  } else {
    current.setUTCMonth(0, 1)
  }
  const start = current.toISOString().slice(0, 10)
  if (!isValidReportDateKey(start)) throw new Error('فترة التقرير غير صالحة؛ تحقق من تاريخ البداية')
  return { start, end }
}

export function getPreviousReportRange(range: ReportRange): ReportRange {
  const parseDate = (value: string) => {
    if (!isValidReportDateKey(value)) throw new Error('فترة التقرير غير صالحة للمقارنة')
    return new Date(value + 'T00:00:00.000Z')
  }
  const start = parseDate(range.start)
  const end = parseDate(range.end)
  const duration = end.getTime() - start.getTime()
  if (duration < 0 || duration % 86400000 !== 0) throw new Error('فترة التقرير غير صالحة للمقارنة')
  const previousEnd = new Date(start.getTime() - 86400000)
  const previousStart = new Date(previousEnd.getTime() - duration)
  const key = (date: Date) => date.toISOString().slice(0, 10)
  const previous = { start: key(previousStart), end: key(previousEnd) }
  if (!isValidReportDateKey(previous.start) || !isValidReportDateKey(previous.end)) throw new Error('فترة التقرير غير صالحة للمقارنة')
  return previous
}

type ReportPayroll = EmployeeLedgerEntry[] | 'local' | {linked: EmployeeLedgerEntry[]}

export async function buildStoreReport(storeId: EntityId, period: ReportPeriod, date = new Date(), custom?: ReportRange, payrollLedger?: ReportPayroll) {
  const range = getReportRange(period, date, custom)
  const reportFor = await readReportSnapshot(storeId, payrollLedger)
  return reportFor(range)
}

// A single request owns this reader. Share the committed rows across both
// comparison periods without caching them globally or returning raw records.
export async function readReportSnapshot(storeId: EntityId, payrollLedger?: ReportPayroll) {
  const rows = await loadReportRows(storeId, payrollLedger)
  return (range: ReportRange) => ({
    ...buildReportFromSnapshot(rows, getReportRange('custom', undefined, range)),
    payrollSyncMismatch: rows.payrollSyncMismatch,
  })
}

async function loadReportRows(storeId: EntityId, payrollLedger?: ReportPayroll) {
  // Read all financial tables in one committed IndexedDB snapshot.
  return db.transaction('r', [
    db.sales, db.expenses, db.saleReturns, db.damages, db.cashMovements,
    db.debts, db.cashAccounts, db.products, db.productVariants, db.purchases, db.purchaseReturns, db.suppliers, db.stockMovements, db.audits, db.employeeLedgerEntries, db.payments, db.paymentAllocations, db.customers, db.employees, db.syncCursors, db.syncEntityMappings,
  ], async () => {
    let ledger: EmployeeLedgerEntry[] | undefined
    let payrollSyncMismatch=false
    if (payrollLedger === 'local') ledger=await db.employeeLedgerEntries.where('storeId').equals(storeId).toArray()
    else if (payrollLedger && !Array.isArray(payrollLedger)) {
      const [local, mappings, cursor] = await Promise.all([
        db.employeeLedgerEntries.where('storeId').equals(storeId).toArray(),
        db.syncEntityMappings.where('storeId').equals(storeId).toArray(),
        db.syncCursors.get(storeId),
      ])
      if(cursor && matchingPayrollLedger(storeId,local,payrollLedger.linked,mappings)) ledger=local
      else payrollSyncMismatch=true
    } else ledger=payrollLedger
    const [
      allSales, allCashMovements, allStockMovements, audits, allExpenses, allSaleReturns,
      allDamages, allDebts, customers, cashAccounts, allPurchases, payrollEmployees,
      products, productVariants, allPurchaseReturns, suppliers, payments, allocations,
    ] = await Promise.all([
      db.sales.where('storeId').equals(storeId).toArray(),
      db.cashMovements.where('storeId').equals(storeId).toArray(),
      db.stockMovements.where('storeId').equals(storeId).toArray(),
      db.audits.where('storeId').equals(storeId).toArray(),
      db.expenses.where('storeId').equals(storeId).toArray(),
      db.saleReturns.where('storeId').equals(storeId).toArray(),
      db.damages.where('storeId').equals(storeId).toArray(),
      db.debts.where('storeId').equals(storeId).toArray(),
      db.customers.where('storeId').equals(storeId).toArray(),
      db.cashAccounts.where('storeId').equals(storeId).toArray(),
      db.purchases.where('storeId').equals(storeId).toArray(),
      ledger === undefined ? [] : db.employees.where('storeId').equals(storeId).toArray(),
      db.products.where('storeId').equals(storeId).toArray(),
      db.productVariants.where('storeId').equals(storeId).toArray(),
      db.purchaseReturns.where('storeId').equals(storeId).toArray(),
      db.suppliers.where('storeId').equals(storeId).toArray(),
      db.payments.where('storeId').equals(storeId).toArray(),
      db.paymentAllocations.where('storeId').equals(storeId).toArray(),
    ])
    return {
      storeId, payrollLedger: ledger, payrollSyncMismatch,
      allSales, allCashMovements, allStockMovements, audits, allExpenses, allSaleReturns,
      allDamages, allDebts, customers, cashAccounts, allPurchases, payrollEmployees,
      products, productVariants, allPurchaseReturns, suppliers, payments, allocations,
    }
  })
}

function buildReportFromSnapshot(rows: Awaited<ReturnType<typeof loadReportRows>>, range: ReportRange) {
  const {
    storeId, payrollLedger,
    allSales, allCashMovements, allStockMovements, audits, allExpenses, allSaleReturns,
    allDamages, allDebts, customers, cashAccounts, allPurchases, payrollEmployees,
    products, productVariants, allPurchaseReturns, suppliers, payments, allocations,
  } = rows
  const saleById = new Map(allSales.map(sale => [sale.id, sale]))
  // Existing reversal entries carry business dates, unlike updatedAt (a sync timestamp).
  const cancellationDates = new Map<string, Set<string>>()
  const recordCancellation = (type: string, id: string, dateKey: string) => {
    if (type !== 'sale_cancel' && type !== 'purchase_cancel') return
    const key = type + ':' + id
    const dates = cancellationDates.get(key) ?? new Set<string>()
    dates.add(dateKey)
    cancellationDates.set(key, dates)
  }
  for (const movement of allCashMovements) recordCancellation(movement.type, movement.referenceId, movement.dateKey)
  for (const movement of allStockMovements) recordCancellation(movement.type, movement.referenceId, movement.dateKey)
  for (const audit of audits) recordCancellation(audit.action, audit.referenceId, audit.dateKey)
  for (const sale of allSales) {
    if (sale.status==='cancelled' && (sale.sourceType==='restaurant'||sale.restaurantOrderId) && sale.restaurantCancelledDateKey) recordCancellation('sale_cancel',sale.id,sale.restaurantCancelledDateKey)
  }
  const unresolvedCancellations = new Set<string>()
  const cancellationDate = (kind: 'sale' | 'purchase', invoice: {id: string; dateKey: string; status: string}) => {
    if (invoice.status !== 'cancelled') return undefined
    const key = kind + '_cancel:' + invoice.id
    const dates = cancellationDates.get(key)
    const day = dates?.size === 1 ? [...dates][0] : undefined
    if (!day || !isValidReportDateKey(day) || !isValidReportDateKey(invoice.dateKey) || day < invoice.dateKey) {
      if (invoice.dateKey <= range.end) unresolvedCancellations.add(key)
      return undefined
    }
    return day
  }
  const inRange = (day: string) => day >= range.start && day <= range.end
  const saleReversals: SaleReturn[] = []
  const sales = allSales.filter(sale => {
    const day = cancellationDate('sale', sale)
    if (day && inRange(day)) saleReversals.push({
      id: 'report-reversal:' + sale.id, storeId, createdAt: sale.createdAt, updatedAt: sale.updatedAt,
      dateKey: day, saleId: sale.id, totalAmount: sale.total, refundMode: 'cash', idempotencyKey: 'report-reversal:' + sale.id,
      lines: sale.lines.map(line => ({saleLineId: line.lineId, productId: line.productId, variantId: line.variantId, variantLabelSnapshot: line.variantLabelSnapshot, categorySnapshot: line.categorySnapshot, quantity: line.quantity, amount: line.lineTotal, cost: line.cost})),
    })
    return (sale.status === 'confirmed' || day !== undefined) && inRange(sale.dateKey)
  })
  // Legacy restaurant invoices may have an order link even if the sourceType discriminator is absent.
  const isRestaurantSale = (sale: (typeof sales)[number]) => sale.sourceType === 'restaurant' || Boolean(sale.restaurantOrderId)
  const restaurantSales = sales.filter(isRestaurantSale)
  const inventorySales = sales.filter((sale) => !isRestaurantSale(sale))
  const expenses = allExpenses
    .filter((expense) => expense.dateKey >= range.start && expense.dateKey <= range.end)

  const actualReturns = allSaleReturns.filter(item => inRange(item.dateKey))
  const returns = [...actualReturns, ...saleReversals]
  const inventoryReturns = returns.filter(item => {
    const source = saleById.get(item.saleId)
    return !source || !isRestaurantSale(source)
  })
  const damages = allDamages
    .filter((item) => item.dateKey >= range.start && item.dateKey <= range.end)
  const movements = allCashMovements.filter((movement) => movement.dateKey >= range.start && movement.dateKey <= range.end)

  const quantityByProduct = new Map<string, number>()
  for (const sale of inventorySales) {
    for (const line of sale.lines) {
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new Error('توجد كمية مبيعات غير صالحة في سجل التقرير')
      quantityByProduct.set(line.productId, sumSafeIntegers([quantityByProduct.get(line.productId) ?? 0, line.quantity], 'كمية المبيعات تتجاوز الحد الحسابي الآمن'))
    }
  }
  for (const returned of inventoryReturns) {
    for (const line of returned.lines) {
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new Error('توجد كمية مرتجعات غير صالحة في سجل التقرير')
      quantityByProduct.set(line.productId, subtractSafeIntegers(quantityByProduct.get(line.productId) ?? 0, line.quantity, 'كمية المرتجعات تتجاوز الحد الحسابي الآمن'))
    }
  }

  const requireMoney = (value: number, label: string) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`قيمة ${label} غير صالحة؛ تعذر إعداد التقرير المالي`)
    return value
  }
  const sumMoney = (values: number[], label: string) =>
    sumSafeIntegers(values.map((value) => requireMoney(value, label)), `إجمالي ${label} يتجاوز الحد الحسابي الآمن`)
  const restaurantReturns = returns.filter(item => {
    const source = saleById.get(item.saleId)
    return source ? isRestaurantSale(source) : false
  })
  const restaurantGrossSales = sumMoney(restaurantSales.map(sale => sale.total), 'مبيعات المطاعم')
  const restaurantReturnedSales = sumMoney(restaurantReturns.map(item => item.totalAmount), 'عكس مبيعات المطاعم')
  const unknownCostSalesTotal = subtractSafeIntegers(restaurantGrossSales, restaurantReturnedSales)
  const restaurantSummary = {
    invoiceCount: new Set(restaurantSales.map(sale => sale.restaurantOrderId ?? sale.id)).size,
    grossSales: restaurantGrossSales,
    returnedSales: restaurantReturnedSales,
    netSales: unknownCostSalesTotal,
    returnCount: restaurantReturns.length,
  }

  for (const movement of allCashMovements) {
    requireMoney(movement.amount, 'حركات الصندوق')
    if (movement.direction !== 'in' && movement.direction !== 'out') {
      throw new Error('اتجاه إحدى حركات الصندوق غير صالح؛ تعذر إعداد التقرير المالي')
    }
  }

  const grossSales = sumMoney(sales.map((sale) => sale.total), 'المبيعات')
  const returnedSales = sumMoney(returns.map((item) => item.totalAmount), 'المرتجعات')
  const netSales = subtractSafeIntegers(grossSales, returnedSales, 'صافي المبيعات يتجاوز الحد الحسابي الآمن')
  const saleLines = inventorySales.flatMap((sale) => sale.lines)
  const soldCost = sumMoney(saleLines.map((line) => line.cost), 'تكلفة البضاعة المباعة')
  // Use the same original-invoice cost evidence in the summary and both
  // profitability breakdowns, including returns from earlier report periods.
  const returnHasUnknownCost = (returned: SaleReturn, line: SaleReturn['lines'][number]) =>
    saleById.get(returned.saleId)?.lines.some(original =>
      original.productId === line.productId && (!line.saleLineId || original.lineId === line.saleLineId) && !original.costKnown
    ) ?? false
  const unknownCostLineCount = saleLines.filter(line => !line.costKnown).length +
    inventoryReturns.reduce((count, item) => count + item.lines.filter(line => returnHasUnknownCost(item, line)).length, 0)
  const returnedCost = sumMoney(inventoryReturns.flatMap((item) => item.lines).map((line) => line.cost), 'تكلفة المرتجعات والإلغاءات')
  const costOfGoods = subtractSafeIntegers(soldCost, returnedCost, 'صافي تكلفة البضاعة يتجاوز الحد الحسابي الآمن')
  const expenseTotal = sumMoney(expenses.map((item) => item.amount), 'المصروفات')
  const damageCost = sumMoney(damages.map((item) => item.cost), 'تكلفة التالف')
  // Opening cash is a starting balance, not revenue or a period receipt.
  const operatingCashMovements = movements.filter((movement) => movement.type !== 'opening')
  const cashIn = sumMoney(operatingCashMovements.filter((movement) => movement.direction === 'in').map((movement) => movement.amount), 'المقبوضات')
  const cashOut = sumMoney(operatingCashMovements.filter((movement) => movement.direction === 'out').map((movement) => movement.amount), 'المدفوعات')
  const netCashFlow = subtractSafeIntegers(cashIn, cashOut)

  const customerById = new Map(customers.map(customer => [customer.id, customer]))
  const customerDebts = allDebts.filter(debt => debt.partyType === 'customer' && !debt.settled)
  const supplierDebts = allDebts.filter(debt => debt.partyType === 'supplier' && !debt.settled)
  // The cash account is a store-wide running balance, not a daily account.

  if (cashAccounts.length > 1) throw new Error('توجد حسابات صندوق مكررة للمحل؛ يلزم مراجعتها')
  const cashBalance = cashAccounts[0]?.balance ?? 0
  // An explicitly authorized cash deficit is a valid signed balance.
  if (!Number.isSafeInteger(cashBalance)) throw new Error('رصيد الصندوق غير صالح؛ تعذر إعداد التقرير المالي')
  // Opening balance entries are capital, not operating receipts.
  // Date cutoffs are ledger-based and remain distinct from today's balance.
  const signedCashTotal = (items: typeof allCashMovements) => sumSafeIntegers(
    items.map(movement => movement.direction === 'in' ? movement.amount : -movement.amount),
    'رصيد سجل حركات الصندوق يتجاوز الحد الحسابي الآمن',
  )
  const periodOpeningCash = signedCashTotal(allCashMovements.filter(movement => movement.dateKey < range.start))
  const openingCashInPeriod = signedCashTotal(movements.filter(movement => movement.type === 'opening'))
  const periodClosingCash = signedCashTotal(allCashMovements.filter(movement => movement.dateKey <= range.end))
  const cashLedgerBalance = signedCashTotal(allCashMovements)
  const cashLedgerDifference = subtractSafeIntegers(cashBalance, cashLedgerBalance, 'فرق مطابقة الصندوق يتجاوز الحد الحسابي الآمن')
  const cashLedgerMatchesBalance = cashLedgerDifference === 0 && (cashAccounts.length === 1 || allCashMovements.length === 0)
  const currentCustomerDebt = sumMoney(customerDebts.map((debt) => debt.remainingAmount), 'ديون العملاء')
  const currentSupplierDebt = sumMoney(supplierDebts.map((debt) => debt.remainingAmount), 'ديون الموردين')
  type CustomerSalesBucket = {
    customerId: string; name: string; phone: string; invoiceCount: number
    grossSales: number; returnedSales: number; creditSales: number; currentBalance: number
  }
  const customerBuckets = new Map<string, CustomerSalesBucket>()
  const ensureCustomerBucket = (customerId: string) => {
    const customer = customerById.get(customerId)
    const bucket = customerBuckets.get(customerId) ?? {
      customerId, name: customer?.name ?? 'عميل غير مسجل', phone: customer?.phone ?? '',
      invoiceCount: 0, grossSales: 0, returnedSales: 0, creditSales: 0, currentBalance: 0,
    }
    customerBuckets.set(customerId, bucket)
    return bucket
  }
  for (const sale of sales) {
    if (!sale.customerId) continue
    const bucket = ensureCustomerBucket(sale.customerId)
    bucket.invoiceCount += 1
    bucket.grossSales = sumSafeIntegers([bucket.grossSales, sale.total], 'مبيعات العميل تتجاوز الحد الحسابي الآمن')
    bucket.creditSales = sumSafeIntegers([bucket.creditSales, sale.creditPaid], 'مبيعات العميل الآجلة تتجاوز الحد الحسابي الآمن')
  }
  for (const returned of returns) {
    const customerId = saleById.get(returned.saleId)?.customerId
    if (!customerId) continue
    const bucket = ensureCustomerBucket(customerId)
    bucket.returnedSales = sumSafeIntegers([bucket.returnedSales, returned.totalAmount], 'مرتجعات العميل تتجاوز الحد الحسابي الآمن')
  }
  for (const debt of customerDebts) {
    const bucket = ensureCustomerBucket(debt.partyId)
    bucket.currentBalance = sumSafeIntegers([bucket.currentBalance, debt.remainingAmount], 'رصيد العميل يتجاوز الحد الحسابي الآمن')
  }
  const customerSalesAnalysis = Array.from(customerBuckets.values()).map(bucket => ({
    ...bucket,
    netSales: subtractSafeIntegers(bucket.grossSales, bucket.returnedSales, 'صافي مبيعات العميل غير صالح'),
  })).sort((a, b) => b.currentBalance - a.currentBalance || b.netSales - a.netSales || a.name.localeCompare(b.name, 'ar'))
  const inventoryGrossSales = sumMoney(inventorySales.map((sale) => sale.total), 'مبيعات المنتجات ذات التكلفة المسجلة')
  const inventoryNetSales = subtractSafeIntegers(inventoryGrossSales, sumMoney(inventoryReturns.map(item => item.totalAmount), 'عكس مبيعات المنتجات'), 'صافي مبيعات المنتجات ذات التكلفة المسجلة غير صالح')
  const profitBeforeExpenses = subtractSafeIntegers(inventoryNetSales, costOfGoods, 'الربح يتجاوز الحد الحسابي الآمن')
  const profitAfterExpenses = subtractSafeIntegers(profitBeforeExpenses, expenseTotal, 'الربح يتجاوز الحد الحسابي الآمن')
  const profit = subtractSafeIntegers(profitAfterExpenses, damageCost, 'الربح يتجاوز الحد الحسابي الآمن')

  // Check both invoice kinds before publishing any profit indicator. An
  // unknown reversal date makes the affected historical range uncertifiable.
  for (const purchase of allPurchases) cancellationDate('purchase', purchase)
  const profitAvailable = unresolvedCancellations.size === 0 && restaurantSummary.invoiceCount === 0 && restaurantSummary.returnCount === 0
  const payrollExpense = payrollLedger === undefined ? null : calculatePeriodPayrollExpense(payrollLedger, storeId, range.start, range.end)
  const profitAfterPayroll = payrollExpense === null || !profitAvailable ? null : subtractSafeIntegers(profit, payrollExpense, 'الربح بعد الأجور يتجاوز الحد الحسابي الآمن')

  const payrollEmployeeById = new Map<string, Employee>(payrollEmployees.map(employee => [employee.id, employee]))
  const payrollByEmployee = payrollLedger === undefined ? null : (() => {
    type EmployeePayrollBucket = {
      employeeId: string; name: string; jobTitle: string; movementCount: number
      earned: bigint; deductions: bigint; payrollExpense: bigint; paid: bigint
      advancesIssued: bigint; advanceRepayments: bigint; advanceRecoveries: bigint
    }
    const buckets = new Map<string, EmployeePayrollBucket>()
    const safe = (value: bigint): number => {
      if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error('إجمالي أجور الموظف للفترة يتجاوز الحد الحسابي الآمن')
      return Number(value)
    }
    const ledgerById = new Map(payrollLedger.map(row => [row.id, row]))
    for (const row of payrollLedger) {
      if (row.storeId !== storeId || !inRange(row.dateKey)) continue
      const source = row.movementType === 'reversal' ? ledgerById.get(row.reversalOfId!) : row
      if (!source) throw new Error('تعذر مطابقة عكس حركة أجور في التقرير.')
      const employee = payrollEmployeeById.get(row.employeeId)
      const bucket = buckets.get(row.employeeId) ?? {
        employeeId: row.employeeId,
        name: employee?.fullName ?? 'موظف محذوف أو غير متزامن',
        jobTitle: employee?.jobTitle ?? '',
        movementCount: 0,
        earned: 0n, deductions: 0n, payrollExpense: 0n, paid: 0n,
        advancesIssued: 0n, advanceRepayments: 0n, advanceRecoveries: 0n,
      }
      const sign = row.movementType === 'reversal' ? -1n : 1n
      const amount = sign * BigInt(source.amountYer)
      bucket.movementCount += 1
      switch (source.movementType) {
        case 'wage_accrual':
        case 'bonus_accrual':
          bucket.earned += amount
          bucket.payrollExpense += amount
          break
        case 'deduction':
          bucket.deductions += amount
          bucket.payrollExpense += -amount
          break
        case 'payment':
          bucket.paid += amount
          break
        case 'advance_issued':
          bucket.advancesIssued += amount
          break
        case 'advance_repayment':
          bucket.advanceRepayments += amount
          break
        case 'advance_recovery':
          bucket.advanceRecoveries += amount
          break
      }
      buckets.set(row.employeeId, bucket)
    }
    return Array.from(buckets.values(), bucket => ({
      ...bucket,
      earned: safe(bucket.earned), deductions: safe(bucket.deductions),
      payrollExpense: safe(bucket.payrollExpense), paid: safe(bucket.paid),
      advancesIssued: safe(bucket.advancesIssued), advanceRepayments: safe(bucket.advanceRepayments),
      advanceRecoveries: safe(bucket.advanceRecoveries),
    })).sort((a, b) => b.payrollExpense - a.payrollExpense || a.name.localeCompare(b.name, 'ar'))
  })()

  const productById = new Map(products.map((product) => [product.id, product]))
  const variantById = new Map(productVariants.map((variant) => [variant.id, variant]))
  const variantLabel = (variant: ProductVariant | undefined) => variant ? [
    variant.size, variant.color, variant.model,
    ...Object.entries(variant.attributes ?? {}).filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '').map(([key, value]) => key + ': ' + String(value)),
  ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0).join(' · ') || 'خيار بدون وصف محفوظ' : 'خيار غير متاح'
  const periodStockMovements = allStockMovements.filter(item => inRange(item.dateKey))
  const stockMovementBuckets = new Map<string, {
    productId: string; productName: string; movementCount: number; quantityChange: number; costImpact: number
    byType: Record<StockMovement['type'], number>
  }>()
  const emptyMovementTypes = (): Record<StockMovement['type'], number> => ({
    opening: 0, purchase: 0, sale: 0, sale_return: 0, purchase_return: 0,
    damage: 0, count: 0, sale_cancel: 0, purchase_cancel: 0,
  })
  for (const movement of periodStockMovements) {
    if (!Number.isSafeInteger(movement.quantityChange) || !Number.isSafeInteger(movement.costImpact)) {
      throw new Error('توجد حركة مخزون بقيمة غير صحيحة؛ تعذر إعداد تقرير المخزون.')
    }
    const key = movement.productId
    const product = productById.get(movement.productId)
    const bucket = stockMovementBuckets.get(key) ?? {
      productId: movement.productId,
      productName: product?.name ?? 'صنف محذوف',
      movementCount: 0,
      quantityChange: 0,
      costImpact: 0,
      byType: emptyMovementTypes(),
    }
    bucket.movementCount += 1
    bucket.quantityChange = sumSafeIntegers([bucket.quantityChange, movement.quantityChange], 'صافي حركة المخزون يتجاوز الحد الحسابي الآمن')
    bucket.costImpact = sumSafeIntegers([bucket.costImpact, movement.costImpact], 'قيمة حركة المخزون تتجاوز الحد الحسابي الآمن')
    bucket.byType[movement.type] = sumSafeIntegers([bucket.byType[movement.type], movement.quantityChange], 'حركة الصنف حسب النوع تتجاوز الحد الحسابي الآمن')
    stockMovementBuckets.set(key, bucket)
  }
  const stockMovementAnalysis = Array.from(stockMovementBuckets.values())
    .sort((a, b) => b.movementCount - a.movementCount || a.productName.localeCompare(b.productName, 'ar'))
  const variantStockMovementBuckets = new Map<string, {
    variantId: string; productId: string; productName: string; variantLabel: string
    movementCount: number; quantityChange: number; costImpact: number
    byType: Record<StockMovement['type'], number>
  }>()
  for (const movement of periodStockMovements) {
    if (!movement.variantId) continue
    if (!Number.isSafeInteger(movement.quantityChange) || !Number.isSafeInteger(movement.costImpact)) {
      throw new Error('توجد حركة خيار مخزون بقيمة غير صحيحة؛ تعذر إعداد تقرير الخيارات.')
    }
    const variant = variantById.get(movement.variantId!)
    const product = productById.get(movement.productId)
    const key = movement.variantId!
    const bucket = variantStockMovementBuckets.get(key) ?? {
      variantId: key,
      productId: movement.productId,
      productName: product?.name ?? 'صنف محذوف',
      variantLabel: variant?.productId === movement.productId ? variantLabel(variant) : 'خيار غير مطابق للصنف',
      movementCount: 0,
      quantityChange: 0,
      costImpact: 0,
      byType: emptyMovementTypes(),
    }
    bucket.movementCount += 1
    bucket.quantityChange = sumSafeIntegers([bucket.quantityChange, movement.quantityChange], 'صافي حركة خيار المخزون يتجاوز الحد الحسابي الآمن')
    bucket.costImpact = sumSafeIntegers([bucket.costImpact, movement.costImpact], 'قيمة حركة خيار المخزون تتجاوز الحد الحسابي الآمن')
    bucket.byType[movement.type] = sumSafeIntegers([bucket.byType[movement.type], movement.quantityChange], 'حركة الخيار حسب النوع تتجاوز الحد الحسابي الآمن')
    variantStockMovementBuckets.set(key, bucket)
  }
  const variantStockMovementAnalysis = Array.from(variantStockMovementBuckets.values())
    .sort((a, b) => b.movementCount - a.movementCount || a.productName.localeCompare(b.productName, 'ar') || a.variantLabel.localeCompare(b.variantLabel, 'ar'))
  const activeVariants = productVariants.filter(variant => !variant.archived && !productById.get(variant.productId)?.archived)
  const productsWithActiveVariants = new Set(activeVariants.map(variant => variant.productId))
  const lowStockAnalysis = [
    ...products.filter(product => !product.archived && !productsWithActiveVariants.has(product.id) && product.reorderLevel > 0 && product.quantity <= product.reorderLevel)
      .map(product => ({ key: 'product:' + product.id, productId: product.id, variantId: undefined as string | undefined, productName: product.name, variantLabel: '', quantity: product.quantity, reorderLevel: product.reorderLevel, shortage: product.reorderLevel - product.quantity })),
    ...activeVariants.filter(variant => variant.reorderLevel > 0 && variant.quantity <= variant.reorderLevel)
      .map(variant => ({ key: 'variant:' + variant.id, productId: variant.productId, variantId: variant.id, productName: productById.get(variant.productId)?.name ?? 'صنف محذوف', variantLabel: variantLabel(variant), quantity: variant.quantity, reorderLevel: variant.reorderLevel, shortage: variant.reorderLevel - variant.quantity })),
  ].sort((a, b) => b.shortage - a.shortage || a.productName.localeCompare(b.productName, 'ar') || a.variantLabel.localeCompare(b.variantLabel, 'ar'))
  const insights: Array<{ code: string; level: 'warning' | 'info'; title: string; detail: string }> = []
  if (unresolvedCancellations.size > 0) insights.push({ code: 'unresolved_cancellations', level: 'warning', title: 'التقرير التاريخي غير مكتمل', detail: 'تعذر تحديد تاريخ عكس بعض الفواتير الملغاة؛ استُبعدت مؤقتاً ولا يمكن اعتماد الربح حتى مراجعة السجلات.' })
  if (profitAvailable && profit < 0) insights.push({ code: 'negative_profit', level: 'warning', title: 'الفترة سجلت خسارة تقديرية', detail: `الخسارة التقديرية قبل الأجور: ${Math.abs(profit).toLocaleString('en-US')} ر.ي.` })
  if (profitAvailable && profitAfterPayroll !== null && profitAfterPayroll < 0 && profit >= 0) insights.push({ code: 'payroll_turns_profit_negative', level: 'warning', title: 'الأجور تحول الربح إلى خسارة', detail: `النتيجة التقديرية بعد الأجور: ${Math.abs(profitAfterPayroll).toLocaleString('en-US')} ر.ي خسارة.` })
  if (cashBalance < 0) insights.push({ code: 'negative_cash_balance', level: 'warning', title: 'رصيد الصندوق الحالي سالب', detail: `الرصيد الحالي: ${cashBalance.toLocaleString('en-US')} ر.ي.` })
  if (netCashFlow < 0) insights.push({ code: 'negative_cash_flow', level: 'warning', title: 'المدفوعات تجاوزت المقبوضات', detail: `صافي الحركة النقدية للفترة: ${netCashFlow.toLocaleString('en-US')} ر.ي.` })
  if (grossSales > 0 && returnedSales / grossSales >= 0.2) insights.push({ code: 'high_returns_ratio', level: 'info', title: 'نسبة المرتجعات والإلغاءات مرتفعة', detail: `بلغت ${(returnedSales / grossSales * 100).toFixed(1)}% من إجمالي المبيعات.` })
  if (lowStockAnalysis.length > 0) {
    const baseCount = lowStockAnalysis.filter(item => !item.variantId).length
    const variantCount = lowStockAnalysis.length - baseCount
    insights.push({ code: 'low_stock', level: 'warning', title: 'أصناف أو خيارات وصلت إلى حد إعادة الطلب', detail: `يوجد ${baseCount} صنفاً و${variantCount} خياراً نشطاً عند حد إعادة الطلب أو دونه.` })
  }
  if (unknownCostLineCount > 0 || restaurantSummary.invoiceCount > 0 || restaurantSummary.returnCount > 0) {
    const details = [
      unknownCostLineCount > 0 ? `توجد ${unknownCostLineCount} أسطر بيع لأصناف دون تكلفة معروفة.` : '',
      restaurantSummary.invoiceCount > 0 || restaurantSummary.returnCount > 0 ? `توجد مبيعات أو مرتجعات إضافية بصافي ${restaurantSummary.netSales.toLocaleString('en-US')} ر.ي دون تكلفة مكتملة.` : '',
    ].filter(Boolean)
    insights.push({ code: 'incomplete_costs', level: 'warning', title: 'تكاليف بعض المبيعات غير مكتملة', detail: details.join(' ') + ' لا يُعتمد على ربح المحل الكلي حتى تكتمل تكاليف هذه المبيعات.' })
  }
  type ProfitBucket = {
    key: string; name: string; category: string; quantitySold: number; quantityReturned: number
    sales: number; returnedSales: number; cost: number; returnedCost: number; unknownCostLines: number
  }
  const makeBucket = (key: string, name: string, category: string): ProfitBucket => ({
    key, name, category, quantitySold: 0, quantityReturned: 0,
    sales: 0, returnedSales: 0, cost: 0, returnedCost: 0, unknownCostLines: 0,
  })
  const categoryBuckets = new Map<string, ProfitBucket>()
  const variantBuckets = new Map<string, ProfitBucket>()
  const addMetric = (bucket: ProfitBucket, field: 'quantitySold' | 'quantityReturned' | 'sales' | 'returnedSales' | 'cost' | 'returnedCost' | 'unknownCostLines', value: number, label: string) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`قيمة ${label} غير صالحة في تحليل ربح الأصناف`)
    bucket[field] = sumSafeIntegers([bucket[field], value], `إجمالي ${label} يتجاوز الحد الحسابي الآمن`)
  }
  const categoryName = (productId: string) => productById.get(productId)?.category?.trim() || 'غير مصنف'
  for (const sale of inventorySales) {
    // Sale lines already contain their allocated invoice discount.
    for (const line of sale.lines) {
      const product = productById.get(line.productId)
      const category = line.categorySnapshot?.trim() || categoryName(line.productId)
      const variantName = line.variantLabelSnapshot?.trim() || (line.variantId ? 'خيار بدون وصف محفوظ' : 'منتج بدون خيارات')
      const categoryBucket = categoryBuckets.get(category) ?? makeBucket(category, category, category)
      categoryBuckets.set(category, categoryBucket)
      addMetric(categoryBucket, 'quantitySold', line.quantity, 'كمية المبيعات')
      addMetric(categoryBucket, 'sales', line.lineTotal, 'قيمة المبيعات')
      addMetric(categoryBucket, 'cost', line.cost, 'تكلفة المبيعات')
      if (!line.costKnown) addMetric(categoryBucket, 'unknownCostLines', 1, 'الأسطر ذات التكلفة المجهولة')
      const variantKey = line.variantId ? `variant:${line.variantId}` : `product:${line.productId}:base`
      const variantBucket = variantBuckets.get(variantKey) ?? makeBucket(
        variantKey,
        `${product?.name ?? 'صنف محذوف'} — ${variantName}`,
        category,
      )
      variantBuckets.set(variantKey, variantBucket)
      addMetric(variantBucket, 'quantitySold', line.quantity, 'كمية الخيار المباعة')
      addMetric(variantBucket, 'sales', line.lineTotal, 'مبيعات الخيار')
      addMetric(variantBucket, 'cost', line.cost, 'تكلفة الخيار')
      if (!line.costKnown) addMetric(variantBucket, 'unknownCostLines', 1, 'أسطر الخيار مجهولة التكلفة')
    }
  }
  for (const returned of inventoryReturns) {
    for (const line of returned.lines) {
      const source = line.saleLineId ? saleById.get(returned.saleId)?.lines.find(item => item.lineId === line.saleLineId && item.productId === line.productId) : undefined
      const variantId = line.variantId ?? source?.variantId
      const product = productById.get(line.productId)
      const category = line.categorySnapshot?.trim() || source?.categorySnapshot?.trim() || categoryName(line.productId)
      const categoryBucket = categoryBuckets.get(category) ?? makeBucket(category, category, category)
      categoryBuckets.set(category, categoryBucket)
      addMetric(categoryBucket, 'quantityReturned', line.quantity, 'كمية المرتجعات')
      addMetric(categoryBucket, 'returnedSales', line.amount, 'قيمة المرتجعات')
      addMetric(categoryBucket, 'returnedCost', line.cost, 'تكلفة المرتجعات')
      if (returnHasUnknownCost(returned, line)) addMetric(categoryBucket, 'unknownCostLines', 1, 'الأسطر المرتجعة ذات التكلفة المجهولة')
      const variantName = line.variantLabelSnapshot?.trim() || source?.variantLabelSnapshot?.trim() || (variantId ? 'خيار بدون وصف محفوظ' : 'منتج بدون خيارات')
      const variantKey = variantId ? `variant:${variantId}` : `product:${line.productId}:base`
      const variantBucket = variantBuckets.get(variantKey) ?? makeBucket(
        variantKey,
        `${product?.name ?? 'صنف محذوف'} — ${variantName}`,
        category,
      )
      variantBuckets.set(variantKey, variantBucket)
      addMetric(variantBucket, 'quantityReturned', line.quantity, 'كمية الخيار المرتجعة')
      addMetric(variantBucket, 'returnedSales', line.amount, 'مرتجعات الخيار')
      addMetric(variantBucket, 'returnedCost', line.cost, 'تكلفة مرتجعات الخيار')
      if (returnHasUnknownCost(returned, line)) addMetric(variantBucket, 'unknownCostLines', 1, 'أسطر الخيار المرتجعة مجهولة التكلفة')
    }
  }
  const presentProfit = (bucket: ProfitBucket) => ({
    ...bucket,
    netQuantity: subtractSafeIntegers(bucket.quantitySold, bucket.quantityReturned, 'صافي كمية الصنف غير صالح'),
    netSales: subtractSafeIntegers(bucket.sales, bucket.returnedSales, 'صافي مبيعات الصنف غير صالح'),
    netCost: subtractSafeIntegers(bucket.cost, bucket.returnedCost, 'صافي تكلفة الصنف غير صالحة'),
    grossProfit: subtractSafeIntegers(
      subtractSafeIntegers(bucket.sales, bucket.returnedSales, 'صافي مبيعات الصنف غير صالح'),
      subtractSafeIntegers(bucket.cost, bucket.returnedCost, 'صافي تكلفة الصنف غير صالحة'),
      'ربح الصنف غير صالح',
    ),
  })
  const categoryProfitability = Array.from(categoryBuckets.values()).map(presentProfit)
    .sort((a, b) => b.grossProfit - a.grossProfit)
  const variantProfitability = Array.from(variantBuckets.values()).map(presentProfit)
    .sort((a, b) => b.grossProfit - a.grossProfit)

  const purchaseReversals: PurchaseReturn[] = []
  const purchases = allPurchases.filter(purchase => {
    const day = cancellationDate('purchase', purchase)
    if (day && inRange(day)) purchaseReversals.push({
      id: 'report-reversal:' + purchase.id, storeId, createdAt: purchase.createdAt, updatedAt: purchase.updatedAt,
      dateKey: day, purchaseId: purchase.id, totalAmount: purchase.total, idempotencyKey: 'report-reversal:' + purchase.id,
      lines: purchase.lines.map(line => ({purchaseLineId: line.lineId, productId: line.productId, variantId: line.variantId, variantLabelSnapshot: line.variantLabelSnapshot, quantity: line.quantity, amount: line.lineTotal})),
    })
    return (purchase.status === 'confirmed' || day !== undefined) && inRange(purchase.dateKey)
  })

  const actualPurchaseReturns = allPurchaseReturns.filter(item => inRange(item.dateKey))
  const purchaseReturns = [...actualPurchaseReturns, ...purchaseReversals]

  const supplierById = new Map(suppliers.map((supplier) => [supplier.id, supplier]))
  const allPurchaseById = new Map(allPurchases.map((purchase) => [purchase.id, purchase]))
  type SupplyBucket = {
    key: string; productId: string; productName: string; category: string; variantLabel: string
    quantity: number; returnedQuantity: number; amount: number; returnedAmount: number
    suppliers: Map<string, { name: string; quantity: number; amount: number; returnedQuantity: number; returnedAmount: number; invoices: Set<string> }>
  }
  const supplyBuckets = new Map<string, SupplyBucket>()
  const supplierTotals = new Map<string, { supplierId: string; name: string; invoiceIds: Set<string>; purchaseAmount: number; returnedAmount: number; cashPaid: number; creditPaid: number; lines: number }>()
  const costHistory: Array<{ key: string; dateKey: string; productName: string; variantLabel: string; supplierName: string; quantity: number; unitCost: number; enteredQuantity: number; enteredUnit: string; lineTotal: number }> = []
  const ensureSupply = (productId: string, variantId?: string, variantLabel?: string) => {
    const product = productById.get(productId)
    const key = variantId ? `variant:${variantId}` : `product:${productId}:base`
    let bucket = supplyBuckets.get(key)
    if (!bucket) {
      bucket = { key, productId, productName: product?.name ?? 'صنف محذوف', category: product?.category?.trim() || 'غير مصنف', variantLabel: variantLabel || 'بدون خيارات', quantity: 0, returnedQuantity: 0, amount: 0, returnedAmount: 0, suppliers: new Map() }
      supplyBuckets.set(key, bucket)
    }
    return bucket
  }
  const addSupplyAmount = (current: number, value: number, label: string) => {
    requireMoney(value, label)
    return sumSafeIntegers([current, value], `إجمالي ${label} يتجاوز الحد الحسابي الآمن`)
  }
  for (const purchase of purchases) {
    const supplier = purchase.supplierId ? supplierById.get(purchase.supplierId) : undefined
    if (purchase.supplierId) {
      const supplierId = purchase.supplierId
      const total = supplierTotals.get(supplierId) ?? { supplierId, name: supplier?.name ?? 'مورد غير معروف', invoiceIds: new Set<string>(), purchaseAmount: 0, returnedAmount: 0, cashPaid: 0, creditPaid: 0, lines: 0 }
      total.invoiceIds.add(purchase.id)
      total.purchaseAmount = addSupplyAmount(total.purchaseAmount, purchase.total, 'مشتريات المورد')
      total.cashPaid = addSupplyAmount(total.cashPaid, purchase.cashPaid, 'مدفوعات شراء المورد')
      total.creditPaid = addSupplyAmount(total.creditPaid, purchase.creditPaid, 'آجل المورد')
      total.lines += purchase.lines.length
      supplierTotals.set(supplierId, total)
    }
    for (const line of purchase.lines) {
      const bucket = ensureSupply(line.productId, line.variantId, line.variantLabelSnapshot)
      bucket.quantity = addSupplyAmount(bucket.quantity, line.quantity, 'كمية المشتريات')
      bucket.amount = addSupplyAmount(bucket.amount, line.lineTotal, 'قيمة المشتريات')
      if (purchase.supplierId) {
        const supplierId = purchase.supplierId
        const entry = bucket.suppliers.get(supplierId) ?? { name: supplier?.name ?? 'مورد غير معروف', quantity: 0, amount: 0, returnedQuantity: 0, returnedAmount: 0, invoices: new Set<string>() }
        entry.quantity = addSupplyAmount(entry.quantity, line.quantity, 'كمية المورد')
        entry.amount = addSupplyAmount(entry.amount, line.lineTotal, 'قيمة مشتريات المورد')
        entry.invoices.add(purchase.id)
        bucket.suppliers.set(supplierId, entry)
      }
      costHistory.push({
        key: `${purchase.id}:${line.lineId ?? line.productId}`,
        dateKey: purchase.dateKey,
        productName: bucket.productName,
        variantLabel: line.variantLabelSnapshot || bucket.variantLabel,
        supplierName: supplier?.name ?? 'مورد غير مسجل',
        quantity: line.quantity,
        unitCost: line.unitCost,
        enteredQuantity: line.enteredQuantity,
        enteredUnit: line.enteredUnit,
        lineTotal: line.lineTotal,
      })
    }
  }
  for (const returned of purchaseReturns) {
    const purchase = allPurchaseById.get(returned.purchaseId)
    const supplierId = purchase?.supplierId
    for (const line of returned.lines) {
      const source = line.purchaseLineId ? purchase?.lines.find(item => item.lineId === line.purchaseLineId && item.productId === line.productId) : undefined
      const bucket = ensureSupply(line.productId, line.variantId ?? source?.variantId, line.variantLabelSnapshot || source?.variantLabelSnapshot)
      bucket.returnedQuantity = addSupplyAmount(bucket.returnedQuantity, line.quantity, 'كمية مرتجعات الشراء')
      bucket.returnedAmount = addSupplyAmount(bucket.returnedAmount, line.amount, 'قيمة مرتجعات الشراء')
      if (supplierId) {
        const supplier = supplierById.get(supplierId)
        const total = supplierTotals.get(supplierId) ?? { supplierId, name: supplier?.name ?? 'مورد غير معروف', invoiceIds: new Set<string>(), purchaseAmount: 0, returnedAmount: 0, cashPaid: 0, creditPaid: 0, lines: 0 }
        total.returnedAmount = addSupplyAmount(total.returnedAmount, line.amount, 'مرتجعات المورد')
        supplierTotals.set(supplierId, total)
        const supplierLine = bucket.suppliers.get(supplierId) ?? { name: supplier?.name ?? 'مورد غير معروف', quantity: 0, amount: 0, returnedQuantity: 0, returnedAmount: 0, invoices: new Set<string>() }
        {
          supplierLine.returnedQuantity = addSupplyAmount(supplierLine.returnedQuantity, line.quantity, 'كمية مرتجعات المورد')
          supplierLine.returnedAmount = addSupplyAmount(supplierLine.returnedAmount, line.amount, 'قيمة مرتجعات المورد')
          bucket.suppliers.set(supplierId, supplierLine)
        }
      }
    }
  }
  const purchaseAmount = sumMoney(purchases.map((purchase) => purchase.total), 'إجمالي المشتريات')
  const purchaseReturnAmount = sumMoney(purchaseReturns.map((item) => item.totalAmount), 'مرتجعات المشتريات')
  const netPurchaseAmount = subtractSafeIntegers(purchaseAmount, purchaseReturnAmount, 'صافي المشتريات غير صالح')
  const purchaseCashPaid = sumMoney(purchases.map((purchase) => purchase.cashPaid), 'المدفوع نقداً للمشتريات')
  const purchaseCreditPaid = sumMoney(purchases.map((purchase) => purchase.creditPaid), 'المشتريات الآجلة')
  const supplierPurchaseAnalysis = Array.from(supplierTotals.values()).map((item) => ({
    supplierId: item.supplierId, name: item.name, invoiceCount: item.invoiceIds.size, lines: item.lines,
    purchaseAmount: item.purchaseAmount, returnedAmount: item.returnedAmount,
    netPurchaseAmount: subtractSafeIntegers(item.purchaseAmount, item.returnedAmount, 'صافي مشتريات المورد غير صالح'),
    cashPaid: item.cashPaid, creditPaid: item.creditPaid,
  })).sort((a, b) => b.netPurchaseAmount - a.netPurchaseAmount)
  const productPurchaseAnalysis = Array.from(supplyBuckets.values()).map((item) => ({
    key: item.key, productId: item.productId, productName: item.productName, category: item.category, variantLabel: item.variantLabel,
    quantity: item.quantity, returnedQuantity: item.returnedQuantity,
    netQuantity: subtractSafeIntegers(item.quantity, item.returnedQuantity, 'صافي كمية المشتريات غير صالح'),
    amount: item.amount, returnedAmount: item.returnedAmount,
    netAmount: subtractSafeIntegers(item.amount, item.returnedAmount, 'صافي تكلفة المشتريات غير صالح'),
    averageUnitCost: item.quantity > item.returnedQuantity ? Math.round(subtractSafeIntegers(item.amount, item.returnedAmount, 'صافي تكلفة المشتريات غير صالح') / subtractSafeIntegers(item.quantity, item.returnedQuantity, 'صافي كمية المشتريات غير صالح') * (productById.get(item.productId)?.unit === 'gram' ? 1000 : 1)) : 0,
    costUnitLabel: productById.get(item.productId)?.unit === 'gram' ? 'للكيلو' : 'للحبة',
    supplierComparison: Array.from(item.suppliers.entries()).map(([supplierId, entry]) => ({
      supplierId, name: entry.name, quantity: entry.quantity, amount: entry.amount,
      netQuantity: subtractSafeIntegers(entry.quantity, entry.returnedQuantity, 'صافي كمية المورد غير صالح'),
      netAmount: subtractSafeIntegers(entry.amount, entry.returnedAmount, 'صافي قيمة المورد غير صالح'),
      averageUnitCost: entry.quantity > entry.returnedQuantity ? Math.round(subtractSafeIntegers(entry.amount, entry.returnedAmount, 'صافي قيمة المورد غير صالح') / subtractSafeIntegers(entry.quantity, entry.returnedQuantity, 'صافي كمية المورد غير صالح') * (productById.get(item.productId)?.unit === 'gram' ? 1000 : 1)) : 0,
      invoiceCount: entry.invoices.size,
    })).filter((entry) => entry.netQuantity > 0).sort((a, b) => a.averageUnitCost - b.averageUnitCost),
  })).sort((a, b) => b.netAmount - a.netAmount)
  costHistory.sort((a, b) => b.dateKey.localeCompare(a.dateKey))

  const rangeStartMs = new Date(range.start + 'T00:00:00.000Z').getTime()
  const rangeEndMs = new Date(range.end + 'T00:00:00.000Z').getTime()
  const rangeDays = Math.floor((rangeEndMs - rangeStartMs) / 86400000) + 1
  const trendInterval: 'day' | 'week' | 'month' = rangeDays <= 31 ? 'day' : rangeDays <= 180 ? 'week' : 'month'
  type TrendBucket = {
    key: string; label: string; start: string; end: string
    grossSales: number; returns: number; restaurantGrossSales: number; restaurantReturns: number
    inventoryGrossSales: number; inventoryReturns: number; costOfGoods: number; returnedCost: number
    expenses: number; damageCost: number; purchaseAmount: number; purchaseReturns: number; invoiceCount: number
  }
  const trendBuckets = new Map<string, TrendBucket>()
  const dateKeyFor = (date: Date) => date.toISOString().slice(0, 10)
  const makeTrendBucket = (key: string, start: string, end: string, label: string): TrendBucket => ({
    key, label, start, end, grossSales: 0, returns: 0, restaurantGrossSales: 0, restaurantReturns: 0,
    inventoryGrossSales: 0, inventoryReturns: 0, costOfGoods: 0, returnedCost: 0,
    expenses: 0, damageCost: 0, purchaseAmount: 0, purchaseReturns: 0, invoiceCount: 0,
  })
  if (trendInterval === 'day') {
    for (let offset = 0; offset < rangeDays; offset += 1) {
      const day = dateKeyFor(new Date(rangeStartMs + offset * 86400000))
      trendBuckets.set(day, makeTrendBucket(day, day, day, day.slice(5)))
    }
  } else if (trendInterval === 'week') {
    for (let offset = 0; offset < rangeDays; offset += 7) {
      const start = dateKeyFor(new Date(rangeStartMs + offset * 86400000))
      const end = dateKeyFor(new Date(Math.min(rangeEndMs, rangeStartMs + (offset + 6) * 86400000)))
      trendBuckets.set(start, makeTrendBucket(start, start, end, start.slice(5) + ' – ' + end.slice(5)))
    }
  } else {
    const first = new Date(rangeStartMs)
    const cursor = new Date(first)
    cursor.setUTCDate(1)
    while (cursor.getTime() <= rangeEndMs) {
      const monthStart = cursor.getTime()
      const nextMonth = new Date(cursor)
      nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1)
      const start = dateKeyFor(new Date(Math.max(monthStart, rangeStartMs)))
      const end = dateKeyFor(new Date(Math.min(nextMonth.getTime() - 86400000, rangeEndMs)))
      const key = start.slice(0, 7)
      trendBuckets.set(key, makeTrendBucket(key, start, end, key))
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }
  }
  const trendBucketFor = (day: string) => {
    if (!inRange(day)) return undefined
    const key = trendInterval === 'day' ? day : trendInterval === 'month'
      ? day.slice(0, 7)
      : dateKeyFor(new Date(rangeStartMs + Math.floor((new Date(day + 'T00:00:00.000Z').getTime() - rangeStartMs) / (7 * 86400000)) * 7 * 86400000))
    return trendBuckets.get(key)
  }
  const trendAdd = (bucket: TrendBucket, field: keyof Pick<TrendBucket,
    'grossSales' | 'returns' | 'restaurantGrossSales' | 'restaurantReturns' | 'inventoryGrossSales' |
    'inventoryReturns' | 'costOfGoods' | 'returnedCost' | 'expenses' | 'damageCost' |
    'purchaseAmount' | 'purchaseReturns' | 'invoiceCount'>, value: number, label: string) => {
    bucket[field] = sumSafeIntegers([bucket[field], value], `إجمالي ${label} في المخطط يتجاوز الحد الحسابي الآمن`)
  }
  for (const sale of sales) {
    const bucket = trendBucketFor(sale.dateKey)
    if (!bucket) continue
    trendAdd(bucket, 'grossSales', sale.total, 'المبيعات')
    trendAdd(bucket, 'invoiceCount', 1, 'عدد الفواتير')
    if (isRestaurantSale(sale)) {
      trendAdd(bucket, 'restaurantGrossSales', sale.total, 'مبيعات المطاعم')
    } else {
      trendAdd(bucket, 'inventoryGrossSales', sale.total, 'مبيعات الأصناف')
      trendAdd(bucket, 'costOfGoods', sumMoney(sale.lines.map(line => line.cost), 'تكلفة البضاعة المباعة'), 'تكلفة البضاعة')
    }
  }
  for (const returned of returns) {
    const bucket = trendBucketFor(returned.dateKey)
    if (!bucket) continue
    trendAdd(bucket, 'returns', returned.totalAmount, 'المرتجعات')
    const source = saleById.get(returned.saleId)
    if (source && isRestaurantSale(source)) {
      trendAdd(bucket, 'restaurantReturns', returned.totalAmount, 'مرتجعات المطاعم')
    } else {
      trendAdd(bucket, 'inventoryReturns', returned.totalAmount, 'مرتجعات الأصناف')
      trendAdd(bucket, 'returnedCost', sumMoney(returned.lines.map(line => line.cost), 'تكلفة المرتجعات'), 'تكلفة المرتجعات')
    }
  }
  for (const expense of expenses) {
    const bucket = trendBucketFor(expense.dateKey)
    if (bucket) trendAdd(bucket, 'expenses', expense.amount, 'المصروفات')
  }
  for (const damage of damages) {
    const bucket = trendBucketFor(damage.dateKey)
    if (bucket) trendAdd(bucket, 'damageCost', damage.cost, 'تكلفة التالف')
  }
  for (const purchase of purchases) {
    const bucket = trendBucketFor(purchase.dateKey)
    if (bucket) trendAdd(bucket, 'purchaseAmount', purchase.total, 'المشتريات')
  }
  for (const returned of purchaseReturns) {
    const bucket = trendBucketFor(returned.dateKey)
    if (bucket) trendAdd(bucket, 'purchaseReturns', returned.totalAmount, 'مرتجعات المشتريات')
  }
  const dailyTrend = Array.from(trendBuckets.values()).map(bucket => {
    const netSales = subtractSafeIntegers(bucket.grossSales, bucket.returns, 'صافي مبيعات المخطط غير صالح')
    const restaurantNetSales = subtractSafeIntegers(bucket.restaurantGrossSales, bucket.restaurantReturns, 'صافي مبيعات المطاعم في المخطط غير صالح')
    const inventoryNetSales = subtractSafeIntegers(bucket.inventoryGrossSales, bucket.inventoryReturns, 'صافي مبيعات الأصناف في المخطط غير صالح')
    const netCost = subtractSafeIntegers(bucket.costOfGoods, bucket.returnedCost, 'صافي تكلفة المخطط غير صالحة')
    const profit = subtractSafeIntegers(subtractSafeIntegers(subtractSafeIntegers(inventoryNetSales, netCost), bucket.expenses), bucket.damageCost)
    return {
      ...bucket,
      netSales,
      restaurantNetSales,
      inventoryNetSales,
      profitAvailable: unresolvedCancellations.size === 0 && bucket.restaurantGrossSales === 0 && bucket.restaurantReturns === 0,
      netPurchaseAmount: subtractSafeIntegers(bucket.purchaseAmount, bucket.purchaseReturns, 'صافي المشتريات في المخطط غير صالح'),
      profit,
    }
  })

    const productQuantities = Array.from(quantityByProduct.entries())
    .map(([productId, quantity]) => ({
      productId,
      name: productById.get(productId)?.name ?? 'صنف محذوف',
      quantity,
    }))
    .sort((a, b) => b.quantity - a.quantity)

  const historicalDebt = historicalDebtBalances({storeId,end:range.end,debts:allDebts,payments,allocations,sales:allSales,purchases:allPurchases,saleReturns:allSaleReturns,purchaseReturns:allPurchaseReturns,customers,suppliers,cashMovements:allCashMovements,cancelDate:cancellationDate})
  return {
    range,
    ...historicalDebt,
    sales: netSales,
    grossSales,
    returnedSales,
    costOfGoods,
    unknownCostLineCount,
    hasUnknownCosts: unknownCostLineCount > 0 || restaurantSales.length > 0 || restaurantReturns.length > 0,
    cancelledSalesAmount: sumMoney(saleReversals.map(item => item.totalAmount), 'إلغاءات المبيعات'),
    cancelledPurchaseAmount: sumMoney(purchaseReversals.map(item => item.totalAmount), 'إلغاءات المشتريات'),
    unresolvedCancellationCount: unresolvedCancellations.size,
    unknownCostSalesTotal,
    restaurantSummary,
    profitAvailable,
    customerSalesAnalysis,
    insights,
    dailyTrend,
    stockMovementAnalysis,
    variantStockMovementAnalysis,
    lowStockAnalysis,
    payrollByEmployee,
    expenses: expenseTotal,
    damageCost,
    profit,
    payrollExpense,
    profitAfterPayroll,
    cashIn,
    cashOut,
    netCashFlow,
    cashBalance,
    periodOpeningCash,
    openingCashInPeriod,
    periodClosingCash,
    cashLedgerBalance,
    cashLedgerDifference,
    cashLedgerMatchesBalance,
    // These are current outstanding balances, not balances reconstructed at range.end.
    currentCustomerDebt,
    currentSupplierDebt,
    // Keep the legacy names for existing screens until the UI migration is completed.
    customerDebt: currentCustomerDebt,
    supplierDebt: currentSupplierDebt,
    productQuantities,
    categoryProfitability,
    variantProfitability,
    purchaseAmount,
    purchaseReturnAmount,
    netPurchaseAmount,
    purchaseCashPaid,
    purchaseCreditPaid,
    supplierPurchaseAnalysis,
    productPurchaseAnalysis,
    purchaseCostHistory: costHistory.slice(0, 100),
  }
}
