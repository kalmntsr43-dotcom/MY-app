import { db } from '../data/db'
import { adenDateKey } from './ledger'
import { subtractSafeIntegers, sumSafeIntegers } from './money'
import type { EntityId } from './types'

export type ReportPeriod = 'today' | 'week' | 'month' | 'year' | 'custom'

export interface ReportRange {
  start: string
  end: string
}

export function getReportRange(period: ReportPeriod, date = new Date(), custom?: ReportRange): ReportRange {
  if (period === 'custom') {
    if (!custom) throw new Error('حدد بداية الفترة ونهايتها')
    const isValidDateKey = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
      const parsed = new Date(value + 'T00:00:00.000Z')
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    }
    if (!isValidDateKey(custom.start) || !isValidDateKey(custom.end) || custom.start > custom.end) {
      throw new Error('فترة التقرير غير صالحة؛ تحقق من تاريخ البداية والنهاية')
    }
    return custom
  }
  const end = adenDateKey(date)
  const parts = end.split('-').map(Number)
  const current = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  if (period === 'today') return { start: end, end }
  if (period === 'week') {
    current.setUTCDate(current.getUTCDate() - 6)
  } else if (period === 'month') {
    current.setUTCDate(1)
  } else {
    current.setUTCMonth(0, 1)
  }
  const start = `${current.getUTCFullYear()}-${String(current.getUTCMonth() + 1).padStart(2, '0')}-${String(current.getUTCDate()).padStart(2, '0')}`
  return { start, end }
}

export async function buildStoreReport(storeId: EntityId, period: ReportPeriod, date = new Date(), custom?: ReportRange) {
  const range = getReportRange(period, date, custom)
  const sales = (await db.sales.where('storeId').equals(storeId).toArray())
    .filter((sale) => sale.status === 'confirmed' && sale.dateKey >= range.start && sale.dateKey <= range.end)
  const expenses = (await db.expenses.where('storeId').equals(storeId).toArray())
    .filter((expense) => expense.dateKey >= range.start && expense.dateKey <= range.end)
  const returns = (await db.saleReturns.where('storeId').equals(storeId).toArray())
    .filter((item) => item.dateKey >= range.start && item.dateKey <= range.end)
  const damages = (await db.damages.where('storeId').equals(storeId).toArray())
    .filter((item) => item.dateKey >= range.start && item.dateKey <= range.end)
  const movements = (await db.cashMovements.where('storeId').equals(storeId).toArray())
    .filter((movement) => movement.dateKey >= range.start && movement.dateKey <= range.end)

  const quantityByProduct = new Map<string, number>()
  for (const sale of sales) {
    for (const line of sale.lines) {
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new Error('توجد كمية مبيعات غير صالحة في سجل التقرير')
      quantityByProduct.set(line.productId, sumSafeIntegers([quantityByProduct.get(line.productId) ?? 0, line.quantity], 'كمية المبيعات تتجاوز الحد الحسابي الآمن'))
    }
  }
  for (const returned of returns) {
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

  for (const movement of movements) {
    requireMoney(movement.amount, 'حركات الصندوق')
    if (movement.direction !== 'in' && movement.direction !== 'out') {
      throw new Error('اتجاه إحدى حركات الصندوق غير صالح؛ تعذر إعداد التقرير المالي')
    }
  }

  const grossSales = sumMoney(sales.map((sale) => sale.total), 'المبيعات')
  const returnedSales = sumMoney(returns.map((item) => item.totalAmount), 'المرتجعات')
  const netSales = subtractSafeIntegers(grossSales, returnedSales, 'صافي المبيعات يتجاوز الحد الحسابي الآمن')
  const saleLines = sales.flatMap((sale) => sale.lines)
  const soldCost = sumMoney(saleLines.map((line) => line.cost), 'تكلفة البضاعة المباعة')
  const unknownCostLineCount = saleLines.filter((line) => !line.costKnown).length
  const returnedCost = sumMoney(returns.flatMap((item) => item.lines).map((line) => line.cost), 'تكلفة المرتجعات')
  const costOfGoods = subtractSafeIntegers(soldCost, returnedCost, 'صافي تكلفة البضاعة يتجاوز الحد الحسابي الآمن')
  const expenseTotal = sumMoney(expenses.map((item) => item.amount), 'المصروفات')
  const damageCost = sumMoney(damages.map((item) => item.cost), 'تكلفة التالف')
  // Opening cash is a starting balance, not revenue or a period receipt.
  const operatingCashMovements = movements.filter((movement) => movement.type !== 'opening')
  const cashIn = sumMoney(operatingCashMovements.filter((movement) => movement.direction === 'in').map((movement) => movement.amount), 'المقبوضات')
  const cashOut = sumMoney(operatingCashMovements.filter((movement) => movement.direction === 'out').map((movement) => movement.amount), 'المدفوعات')

  const customerDebts = (await db.debts.where('storeId').equals(storeId).toArray())
    .filter((debt) => debt.partyType === 'customer' && !debt.settled)
  const supplierDebts = (await db.debts.where('storeId').equals(storeId).toArray())
    .filter((debt) => debt.partyType === 'supplier' && !debt.settled)
  // The cash account is a store-wide running balance, not a daily account.
  const cashAccounts = await db.cashAccounts.where('storeId').equals(storeId).toArray()
  const cashBalance = cashAccounts[0]?.balance ?? 0
  requireMoney(cashBalance, 'رصيد الصندوق')
  const currentCustomerDebt = sumMoney(customerDebts.map((debt) => debt.remainingAmount), 'ديون العملاء')
  const currentSupplierDebt = sumMoney(supplierDebts.map((debt) => debt.remainingAmount), 'ديون الموردين')
  const profitBeforeExpenses = subtractSafeIntegers(netSales, costOfGoods, 'الربح يتجاوز الحد الحسابي الآمن')
  const profitAfterExpenses = subtractSafeIntegers(profitBeforeExpenses, expenseTotal, 'الربح يتجاوز الحد الحسابي الآمن')
  const profit = subtractSafeIntegers(profitAfterExpenses, damageCost, 'الربح يتجاوز الحد الحسابي الآمن')

  const products = await db.products.where('storeId').equals(storeId).toArray()

  const productById = new Map(products.map((product) => [product.id, product]))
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
  for (const sale of sales) {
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
  for (const returned of returns) {
    for (const line of returned.lines) {
      const product = productById.get(line.productId)
      const category = line.categorySnapshot?.trim() || categoryName(line.productId)
      const categoryBucket = categoryBuckets.get(category) ?? makeBucket(category, category, category)
      categoryBuckets.set(category, categoryBucket)
      addMetric(categoryBucket, 'quantityReturned', line.quantity, 'كمية المرتجعات')
      addMetric(categoryBucket, 'returnedSales', line.amount, 'قيمة المرتجعات')
      addMetric(categoryBucket, 'returnedCost', line.cost, 'تكلفة المرتجعات')
      const variantName = line.variantLabelSnapshot?.trim() || (line.variantId ? 'خيار بدون وصف محفوظ' : 'منتج بدون خيارات')
      const variantKey = line.variantId ? `variant:${line.variantId}` : `product:${line.productId}:base`
      const variantBucket = variantBuckets.get(variantKey) ?? makeBucket(
        variantKey,
        `${product?.name ?? 'صنف محذوف'} — ${variantName}`,
        category,
      )
      variantBuckets.set(variantKey, variantBucket)
      addMetric(variantBucket, 'quantityReturned', line.quantity, 'كمية الخيار المرتجعة')
      addMetric(variantBucket, 'returnedSales', line.amount, 'مرتجعات الخيار')
      addMetric(variantBucket, 'returnedCost', line.cost, 'تكلفة مرتجعات الخيار')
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
  const productQuantities = Array.from(quantityByProduct.entries())
    .map(([productId, quantity]) => ({
      productId,
      name: products.find((product) => product.id === productId)?.name ?? 'صنف محذوف',
      quantity,
    }))
    .sort((a, b) => b.quantity - a.quantity)

  return {
    range,
    sales: netSales,
    grossSales,
    returnedSales,
    costOfGoods,
    unknownCostLineCount,
    hasUnknownCosts: unknownCostLineCount > 0,
    expenses: expenseTotal,
    damageCost,
    profit,
    cashIn,
    cashOut,
    cashBalance,
    // These are current outstanding balances, not balances reconstructed at range.end.
    currentCustomerDebt,
    currentSupplierDebt,
    // Keep the legacy names for existing screens until the UI migration is completed.
    customerDebt: currentCustomerDebt,
    supplierDebt: currentSupplierDebt,
    productQuantities,
    categoryProfitability,
    variantProfitability,
  }
}
