import type { Product, SaleQuantityUnit } from '../../domain/types'
import { parseIntegerAmount } from '../../domain/money'
import { calculatePackageLineTotal, calculatePerKilogramLineTotal } from '../../domain/quantity'

export function getPurchaseUnits(stockUnit: Product['unit']): SaleQuantityUnit[] {
  return stockUnit === 'gram'
    ? ['kilogram', 'half_kilogram', 'quarter_kilogram', 'gram']
    : ['piece', 'carton']
}

export function calculatePurchaseLineTotal(quantity: number, unitCost: number, unit: SaleQuantityUnit = 'piece'): number {
  try {
    return unit === 'gram'
      ? calculatePerKilogramLineTotal(quantity, unitCost)
      : calculatePackageLineTotal(quantity, unitCost)
  } catch {
    throw new Error('إجمالي سطر الشراء يتجاوز الحد المالي المسموح')
  }
}

export interface PurchaseDraftAmountLine {
  quantity: number
  unitCost: number
  unit?: SaleQuantityUnit
}

export interface PurchaseSettlement {
  cashPaid: number
  creditPaid: number
  total: number
}

export function calculatePurchaseDraftTotal(lines: readonly PurchaseDraftAmountLine[]): number {
  if (lines.length === 0) throw new Error('يجب إضافة صنف واحد على الأقل')
  let total = 0
  for (const line of lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
      throw new Error('كمية الشراء يجب أن تكون عدداً صحيحاً موجباً')
    }
    if (!Number.isSafeInteger(line.unitCost) || line.unitCost < 0) {
      throw new Error('تكلفة الشراء يجب أن تكون عدداً صحيحاً غير سالب')
    }
    const lineTotal = calculatePurchaseLineTotal(line.quantity, line.unitCost, line.unit)
    if (!Number.isSafeInteger(lineTotal)) throw new Error('إجمالي سطر الشراء يتجاوز الحد المالي المسموح')
    total += lineTotal
    if (!Number.isSafeInteger(total)) throw new Error('إجمالي فاتورة الشراء يتجاوز الحد المالي المسموح')
  }
  return total
}

export function calculatePurchaseSettlement(
  total: number,
  enteredCashPaid: number | null,
  hasSupplier: boolean,
): PurchaseSettlement {
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('إجمالي فاتورة الشراء غير صالح')
  const cashPaid = enteredCashPaid === null ? total : enteredCashPaid
  if (!Number.isSafeInteger(cashPaid) || cashPaid < 0 || cashPaid > total) {
    throw new Error('المبلغ النقدي يجب أن يكون عدداً صحيحاً من صفر إلى إجمالي الفاتورة')
  }
  const creditPaid = total - cashPaid
  if (creditPaid > 0 && !hasSupplier) {
    throw new Error('الشراء الآجل يحتاج إلى مورد')
  }
  return { cashPaid, creditPaid, total }
}

/** The preview never substitutes zero for an invalid amount or skips a line. */
export function previewPurchaseDraft(
  lines: readonly { quantity: string; unitCost: string; unit: SaleQuantityUnit }[],
  cashInput: string,
  hasSupplier: boolean,
): { total: number | null; settlement: PurchaseSettlement | null; error: string; requiresSupplier: boolean; ready: boolean } {
  if (!lines.length) return { total: null, settlement: null, error: '', requiresSupplier: false, ready: false }
  let total: number
  try {
    total = calculatePurchaseDraftTotal(lines.map(line => ({
      quantity: parseIntegerAmount(line.quantity), unitCost: parseIntegerAmount(line.unitCost), unit: line.unit,
    })))
  } catch (caught) {
    return { total: null, settlement: null, error: caught instanceof Error ? caught.message : 'تحقق من بنود الفاتورة', requiresSupplier: false, ready: false }
  }
  try {
    // Calculate amounts even before a supplier is selected, but do not enable saving.
    const settlement = calculatePurchaseSettlement(total, cashInput.trim() === '' ? null : parseIntegerAmount(cashInput), true)
    const requiresSupplier = settlement.creditPaid > 0 && !hasSupplier
    return { total, settlement, error: requiresSupplier ? 'اختر المورد لتسجيل الدين عليه.' : '', requiresSupplier, ready: !requiresSupplier }
  } catch (caught) {
    return { total, settlement: null, error: caught instanceof Error ? caught.message : 'تحقق من مبلغ التسديد', requiresSupplier: false, ready: false }
  }
}
