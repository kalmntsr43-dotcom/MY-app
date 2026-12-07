import { db } from '../data/db'
import { adenDateKey } from './ledger'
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
      quantityByProduct.set(line.productId, (quantityByProduct.get(line.productId) ?? 0) + line.quantity)
    }
  }
  for (const returned of returns) {
    for (const line of returned.lines) {
      quantityByProduct.set(line.productId, (quantityByProduct.get(line.productId) ?? 0) - line.quantity)
    }
  }

  const grossSales = sales.reduce((sum, sale) => sum + sale.total, 0)
  const returnedSales = returns.reduce((sum, item) => sum + item.totalAmount, 0)
  const netSales = grossSales - returnedSales
  const saleLines = sales.flatMap((sale) => sale.lines)
  const soldCost = saleLines.reduce((sum, line) => sum + line.cost, 0)
  const unknownCostLineCount = saleLines.filter((line) => !line.costKnown).length
  const returnedCost = returns.flatMap((item) => item.lines).reduce((sum, line) => sum + line.cost, 0)
  const costOfGoods = soldCost - returnedCost
  const expenseTotal = expenses.reduce((sum, item) => sum + item.amount, 0)
  const damageCost = damages.reduce((sum, item) => sum + item.cost, 0)
  // Opening cash is a starting balance, not revenue or a period receipt.
  const operatingCashMovements = movements.filter((movement) => movement.type !== 'opening')
  const cashIn = operatingCashMovements.filter((movement) => movement.direction === 'in').reduce((sum, movement) => sum + movement.amount, 0)
  const cashOut = operatingCashMovements.filter((movement) => movement.direction === 'out').reduce((sum, movement) => sum + movement.amount, 0)

  const customerDebts = (await db.debts.where('storeId').equals(storeId).toArray())
    .filter((debt) => debt.partyType === 'customer' && !debt.settled)
  const supplierDebts = (await db.debts.where('storeId').equals(storeId).toArray())
    .filter((debt) => debt.partyType === 'supplier' && !debt.settled)
  // The cash account is a store-wide running balance, not a daily account.
  const cashAccounts = await db.cashAccounts.where('storeId').equals(storeId).toArray()
  const cashBalance = cashAccounts[0]?.balance ?? 0

  const products = await db.products.where('storeId').equals(storeId).toArray()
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
    profit: netSales - costOfGoods - expenseTotal - damageCost,
    cashIn,
    cashOut,
    cashBalance,
    // These are current outstanding balances, not balances reconstructed at range.end.
    currentCustomerDebt: customerDebts.reduce((sum, debt) => sum + debt.remainingAmount, 0),
    currentSupplierDebt: supplierDebts.reduce((sum, debt) => sum + debt.remainingAmount, 0),
    // Keep the legacy names for existing screens until the UI migration is completed.
    customerDebt: customerDebts.reduce((sum, debt) => sum + debt.remainingAmount, 0),
    supplierDebt: supplierDebts.reduce((sum, debt) => sum + debt.remainingAmount, 0),
    productQuantities,
  }
}
