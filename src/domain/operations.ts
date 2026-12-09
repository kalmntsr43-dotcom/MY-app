import { db } from '../data/db'
import { enqueueSyncEvent } from '../data/syncOutbox'
import { adenDateKey } from './ledger'
import { isDayClosed } from './closing'
import { proportionalAllocation } from './money'
import { buildStoreReport } from './reports'
import { allocateStockCost, calculateLastKnownCost, calculatePerKilogramLineTotal, normalizeStockQuantity } from './quantity'
import type {
  AuditRecord,
  BaseRecord,
  CashAccount,
  CashMovement,
  Debt,
  Payment,
  PaymentAllocation,
  Expense,
  EntityId,
  OperationLog,
  Purchase,
  PurchaseLine,
  PurchaseLineInput,
  ProductVariant,
  Sale,
  SaleLine,
  SaleLineInput,
  SaleQuantityUnit,
  SaleReturn,
  PurchaseReturn,
  DamageRecord,
  StockCount,
} from './types'

function getUnreturnedPurchaseLotIds(sales: Sale[], returns: SaleReturn[]): Set<string> {
  const sold = new Map<string, number>()
  const restored = new Map<string, number>()
  for (const sale of sales) {
    if (sale.status !== 'confirmed') continue
    for (const line of sale.lines) {
      for (const allocation of line.lotAllocations ?? []) {
        sold.set(allocation.purchaseLineId, (sold.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
      }
    }
  }
  for (const saleReturn of returns) {
    for (const line of saleReturn.lines) {
      for (const allocation of line.lotAllocations ?? []) {
        restored.set(allocation.purchaseLineId, (restored.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
      }
    }
  }
  return new Set([...sold.entries()]
    .filter(([purchaseLineId, quantity]) => quantity > (restored.get(purchaseLineId) ?? 0))
    .map(([purchaseLineId]) => purchaseLineId))
}

export interface SaleInput {
  storeId: EntityId
  customerId?: EntityId
  lines: SaleLineInput[]
  discount?: number
  cashPaid: number
  creditPaid: number
  idempotencyKey: string
  dateKey?: string
}

export interface PurchaseInput {
  storeId: EntityId
  supplierId?: EntityId
  lines: PurchaseLineInput[]
  cashPaid: number
  creditPaid: number
  idempotencyKey: string
  dateKey?: string
}

export interface PaymentInput {
  storeId: EntityId
  partyType: 'customer' | 'supplier'
  partyId: EntityId
  amount: number
  idempotencyKey: string
  dateKey?: string
  allowNegativeCash?: boolean
  channel?: string
  note?: string
}

export interface ExpenseInput {
  storeId: EntityId
  amount: number
  category: string
  note?: string
  idempotencyKey: string
  dateKey?: string
  allowNegativeCash?: boolean
}

export interface OpeningInput {
  storeId: EntityId
  openingBalance: number
  dateKey?: string
  idempotencyKey: string
}

const uuid = () => crypto.randomUUID()

function base(storeId: EntityId): Pick<BaseRecord, 'id' | 'storeId' | 'createdAt' | 'updatedAt'> {
  const now = new Date().toISOString()
  return { id: uuid(), storeId, createdAt: now, updatedAt: now }
}

async function getOrCreateCash(storeId: EntityId, dateKey: string): Promise<CashAccount> {
  const existing = await db.cashAccounts.where('storeId').equals(storeId).first()
  if (existing) return existing
  const cash: CashAccount = {
    ...base(storeId),
    balance: 0,
    openingBalance: 0,
    openedDateKey: dateKey,
  }
  await db.cashAccounts.put(cash)
  return cash
}

export async function openCash(input: OpeningInput): Promise<CashAccount> {
  if (!Number.isSafeInteger(input.openingBalance) || input.openingBalance < 0) {
    throw new Error('الرصيد الافتتاحي يجب أن يكون عدداً صحيحاً غير سالب')
  }
  return db.transaction('rw', [db.cashAccounts, db.cashMovements, db.operations, db.syncOutbox], async () => {
    const dateKey = input.dateKey ?? adenDateKey()
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) {
      if (existingOperation.operation !== 'opening') throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف')
      const account = await db.cashAccounts.get(existingOperation.referenceId)
      const movement = await db.cashMovements
        .where('referenceId').equals(existingOperation.referenceId)
        .filter((item) => item.type === 'opening')
        .first()
      if (!account || !movement) throw new Error('تعذر استعادة الرصيد الافتتاحي')
      if (movement.amount !== input.openingBalance || (input.dateKey !== undefined && movement.dateKey !== input.dateKey)) {
        throw new Error('مفتاح الرصيد الافتتاحي مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return account
    }
    const priorCashMovement = await db.cashMovements.where('storeId').equals(input.storeId).first()
    if (priorCashMovement) throw new Error('تم تسجيل حركة في الصندوق مسبقاً؛ لا يمكن إعادة تعيين الرصيد الافتتاحي')
    let account = await getOrCreateCash(input.storeId, dateKey)
    account = { ...account, balance: input.openingBalance, openingBalance: input.openingBalance, openedDateKey: dateKey, updatedAt: new Date().toISOString() }
    await db.cashAccounts.put(account)
    const movement: CashMovement = {
      ...base(input.storeId),
      dateKey,
      type: 'opening',
      amount: input.openingBalance,
      direction: 'in',
      referenceId: account.id,
      description: 'رصيد افتتاحي',
    }
    await db.cashMovements.put(movement)
    const log: OperationLog = {
      ...base(input.storeId),
      dateKey,
      operation: 'opening',
      idempotencyKey: input.idempotencyKey,
      referenceId: account.id,
    }
    await db.operations.put(log)
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'cash.opening_created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, account, movement, operation: log } })
    return account
  })
}

function roundedProportionalAmount(total: number, part: number, whole: number): number {
  if (!Number.isSafeInteger(total) || total < 0 ||
      !Number.isSafeInteger(part) || part < 0 ||
      !Number.isSafeInteger(whole) || whole <= 0 ||
      part > whole) {
    throw new Error('بيانات توزيع المبلغ غير صالحة')
  }
  if (part === whole) return total
  const result = (BigInt(total) * BigInt(part) * 2n + BigInt(whole)) / (2n * BigInt(whole))
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('المبلغ يتجاوز الحد المسموح')
  return Number(result)
}

async function assertDayOpen(storeId: EntityId, dateKey?: string) {
  const resolved = dateKey ?? adenDateKey()
  if (await isDayClosed(storeId, resolved)) {
    throw new Error('تم إقفال هذا اليوم؛ نفذ التصحيح بقيد بتاريخ اليوم الحالي')
  }
}

function variantSnapshotLabel(variant: ProductVariant): string | undefined {
  const attributes = Object.entries(variant.attributes ?? {})
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([key, value]) => `${key}: ${String(value)}`)
  return [variant.size, variant.color, variant.model, ...attributes].filter(Boolean).join(' / ') || undefined
}

async function createPurchaseLotAllocator(storeId: EntityId): Promise<(productId: EntityId, variantId: EntityId | undefined, quantity: number, stockBeforeSale: number) => Array<{ purchaseId: EntityId; purchaseLineId: EntityId; quantity: number }>> {
  const [purchases, sales, saleReturns, purchaseReturns, damages, stockCounts] = await Promise.all([
    db.purchases.where('storeId').equals(storeId).toArray(),
    db.sales.where('storeId').equals(storeId).toArray(),
    db.saleReturns.where('storeId').equals(storeId).toArray(),
    db.purchaseReturns.where('storeId').equals(storeId).toArray(),
    db.damages.where('storeId').equals(storeId).toArray(),
    db.stockCounts.where('storeId').equals(storeId).toArray(),
  ])
  const soldByLot = new Map<string, number>()
  const restoredByLot = new Map<string, number>()
  const purchaseReturnedByLot = new Map<string, number>()
  const adjustedByLot = new Map<string, number>()
  for (const sale of sales) {
    if (sale.status !== 'confirmed') continue
    for (const line of sale.lines) for (const allocation of line.lotAllocations ?? []) {
      soldByLot.set(allocation.purchaseLineId, (soldByLot.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
    }
  }
  for (const returned of saleReturns) for (const line of returned.lines) {
    for (const allocation of line.lotAllocations ?? []) {
      restoredByLot.set(allocation.purchaseLineId, (restoredByLot.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
    }
  }
  for (const returned of purchaseReturns) for (const line of returned.lines) {
    if (line.purchaseLineId) purchaseReturnedByLot.set(line.purchaseLineId, (purchaseReturnedByLot.get(line.purchaseLineId) ?? 0) + line.quantity)
  }
  for (const damage of damages) for (const allocation of damage.lotAllocations ?? []) {
    adjustedByLot.set(allocation.purchaseLineId, (adjustedByLot.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
  }
  for (const count of stockCounts) if (count.difference < 0) for (const allocation of count.lotAllocations ?? []) {
    adjustedByLot.set(allocation.purchaseLineId, (adjustedByLot.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
  }
  const lots = purchases.flatMap((purchase) => purchase.status === 'confirmed'
    ? purchase.lines.filter((line) => line.productId && line.lineId)
      .map((line) => ({ purchase, line }))
    : [])
  const unknownLotIds = new Set<string>()
  for (const { purchase, line } of lots) {
    const unknownSale = sales.some((sale) => sale.status === 'confirmed' && sale.dateKey >= purchase.dateKey &&
      sale.lines.some((saleLine) => saleLine.productId === line.productId && saleLine.variantId === line.variantId &&
        saleLine.quantity > 0 && !saleLine.lotAllocations?.length))
    const unknownCustomerReturn = saleReturns.some((returned) => returned.dateKey >= purchase.dateKey &&
      returned.lines.some((returnLine) => returnLine.productId === line.productId && !returnLine.lotAllocations?.length))
    const unknownSupplierReturn = purchaseReturns.some((returned) => returned.dateKey >= purchase.dateKey &&
      returned.lines.some((returnLine) => returnLine.productId === line.productId && !returnLine.purchaseLineId))
    const unknownDamage = damages.some((damage) => damage.dateKey >= purchase.dateKey &&
      damage.productId === line.productId && damage.variantId === line.variantId && !damage.lotAllocations?.length)
    const unknownCount = stockCounts.some((count) => count.difference < 0 && count.dateKey >= purchase.dateKey &&
      count.productId === line.productId && count.variantId === line.variantId && !count.lotAllocations?.length)
    if (unknownSale || unknownCustomerReturn || unknownSupplierReturn || unknownDamage || unknownCount) {
      unknownLotIds.add(line.lineId!)
    }
  }

  const stockCaps = new Map<string, number>()
  return (productId, variantId, quantity, stockBeforeSale) => {
    const stockKey = `${productId}:${variantId ?? 'base'}`
    if (!stockCaps.has(stockKey)) stockCaps.set(stockKey, Math.max(0, stockBeforeSale))
    let remaining = Math.min(quantity, stockCaps.get(stockKey) ?? 0)
    const candidates = lots
      .filter(({ line }) => line.productId === productId && line.variantId === variantId)
      .map((lot) => ({
        ...lot,
        remaining: lot.line.quantity -
          (soldByLot.get(lot.line.lineId!) ?? 0) +
          (restoredByLot.get(lot.line.lineId!) ?? 0) -
          (purchaseReturnedByLot.get(lot.line.lineId!) ?? 0) -
          (adjustedByLot.get(lot.line.lineId!) ?? 0),
      }))
      .filter((lot) => !unknownLotIds.has(lot.line.lineId!) && Number.isSafeInteger(lot.remaining) && lot.remaining > 0)
      .sort((a, b) => (a.line.expiryDate ?? '9999-12-31').localeCompare(b.line.expiryDate ?? '9999-12-31') ||
        a.purchase.createdAt.localeCompare(b.purchase.createdAt))
    const allocations: Array<{ purchaseId: EntityId; purchaseLineId: EntityId; quantity: number }> = []
    for (const lot of candidates) {
      if (remaining <= 0) break
      const taken = Math.min(lot.remaining, remaining)
      if (taken <= 0) continue
      const purchaseLineId = lot.line.lineId!
      allocations.push({ purchaseId: lot.purchase.id, purchaseLineId, quantity: taken })
      soldByLot.set(purchaseLineId, (soldByLot.get(purchaseLineId) ?? 0) + taken)
      remaining -= taken
      stockCaps.set(stockKey, Math.max(0, (stockCaps.get(stockKey) ?? 0) - taken))
    }
    return allocations
  }
}

export async function createSale(input: SaleInput): Promise<Sale> {
  await assertDayOpen(input.storeId, input.dateKey)
  if (input.lines.length === 0) throw new Error('يجب إضافة صنف واحد على الأقل')
  if (!Number.isSafeInteger(input.cashPaid) || !Number.isSafeInteger(input.creditPaid) || input.cashPaid < 0 || input.creditPaid < 0) {
    throw new Error('قيمة الدفع يجب أن تكون أعداداً صحيحة غير سالبة')
  }
  if (input.lines.some((line) => !Number.isSafeInteger(line.quantity) || line.quantity <= 0)) {
    throw new Error('كمية البيع يجب أن تكون عدداً صحيحاً موجباً')
  }
  if (input.lines.some((line) => !Number.isSafeInteger(line.unitPrice) || line.unitPrice < 0)) {
    throw new Error('سعر البيع يجب أن يكون عدداً صحيحاً غير سالب')
  }

  return db.transaction('rw', [db.operations, db.products, db.productVariants, db.purchases, db.saleReturns, db.purchaseReturns, db.damages, db.stockCounts, db.stores, db.sales, db.customers, db.debts, db.cashAccounts, db.cashMovements, db.stockMovements, db.syncOutbox], async () => {
    const existingOperation = await db.operations.where('[storeId+idempotencyKey]').equals([input.storeId, input.idempotencyKey]).first()
    if (existingOperation) {
      const existing = await db.sales.get(existingOperation.referenceId)
      if (existingOperation.operation !== 'sale' || !existing) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة البيع')
      const sameLines = existing.lines.length === input.lines.length && await Promise.all(existing.lines.map(async (stored, index) => {
        const requested = input.lines[index]
        const product = await db.products.get(requested.productId)
        return Boolean(product) &&
          stored.productId === requested.productId &&
          stored.variantId === requested.variantId &&
          stored.enteredQuantity === requested.quantity &&
          stored.enteredUnit === (requested.unit ?? product!.unit) &&
          stored.unitPrice === requested.unitPrice
      })).then((matches) => matches.every(Boolean))
      const requestedSubtotal = input.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
      const requestedDiscount = input.discount ?? 0
      if (!sameLines ||
          existing.customerId !== input.customerId ||
          existing.subtotal !== requestedSubtotal ||
          existing.discount !== requestedDiscount ||
          existing.cashPaid !== input.cashPaid ||
          existing.creditPaid !== input.creditPaid ||
          (input.dateKey !== undefined && existing.dateKey !== input.dateKey)) {
        throw new Error('مفتاح البيع مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return existing
    }

    const allocateLots = await createPurchaseLotAllocator(input.storeId)
    const dateKey = input.dateKey ?? adenDateKey()
    const store = await db.stores.get(input.storeId)
    if (!store) throw new Error('المحل غير موجود')
    if (input.customerId) {
      const customer = await db.customers.get(input.customerId)
      if (!customer) throw new Error('العميل غير موجود')
      if (customer.storeId !== input.storeId) throw new Error('العميل لا ينتمي لهذا المحل')
    }

    const productLines = new Map<EntityId, Array<{ line: SaleLineInput; index: number }>>()
    input.lines.forEach((line, index) => {
      const current = productLines.get(line.productId) ?? []
      current.push({ line, index })
      productLines.set(line.productId, current)
    })

    const grossLines = await Promise.all([...productLines.entries()].map(async ([productId, entries]) => {
      const product = await db.products.get(productId)
      if (!product) throw new Error('صنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      if (!Number.isSafeInteger(product.quantity) ||
          !Number.isSafeInteger(product.stockValue) || product.stockValue < 0 ||
          !Number.isSafeInteger(product.lastKnownCost) || product.lastKnownCost < 0 ||
          (product.quantity <= 0 && product.stockValue !== 0)) {
        throw new Error('بيانات مخزون الصنف غير صالحة للبيع؛ راجع الكمية وقيمة المخزون والتكلفة')
      }
      const lines = entries.map(({ line, index }) => {
        const enteredUnit: SaleQuantityUnit = line.unit ?? product.unit
        const stockQuantity = normalizeStockQuantity(line.quantity, enteredUnit, product.unit, product.unitsPerCarton)
        return { line, index, enteredUnit, stockQuantity }
      })
      const quantity = lines.reduce((sum, entry) => sum + entry.stockQuantity, 0)
      if (!Number.isSafeInteger(quantity)) throw new Error('إجمالي كمية الصنف يتجاوز الحد المسموح')
      return { product, lines, quantity }
    }))

    const lineGrossAmounts = input.lines.map((line) => line.unitPrice * line.quantity)
    if (lineGrossAmounts.some((amount) => !Number.isSafeInteger(amount))) throw new Error('إجمالي أحد أصناف البيع يتجاوز الحد المالي المسموح')
    const subtotal = lineGrossAmounts.reduce((sum, amount) => sum + amount, 0)
    if (!Number.isSafeInteger(subtotal)) throw new Error('إجمالي البيع يتجاوز الحد المالي المسموح')
    const discount = input.discount ?? 0
    if (!Number.isSafeInteger(discount) || discount < 0 || discount > subtotal) throw new Error('الخصم غير صحيح')
    const total = subtotal - discount
    const paidTotal = input.cashPaid + input.creditPaid
    if (!Number.isSafeInteger(paidTotal) || paidTotal !== total) throw new Error('يجب توزيع قيمة الفاتورة بالكامل على النقد والآجل')
    if (input.creditPaid > 0 && !input.customerId) throw new Error('البيع الآجل يحتاج إلى عميل')

    const allocations = proportionalAllocation(discount, lineGrossAmounts)
    const lineDiscounts = new Map<number, number>()
    allocations.forEach((amount, index) => lineDiscounts.set(index, amount))
    const saleLineResults: Array<{ index: number; line: SaleLine }> = []
    for (const entry of grossLines) {
      const { product, lines, quantity } = entry
      const productVariants = await db.productVariants.where('productId').equals(product.id).toArray()
      if (productVariants.length > 0 || lines.some((item) => item.line.variantId)) {
        if (product.unit !== 'piece') throw new Error('متغيرات هذا المنتج تتطلب وحدة منفصلة مثل الحبة أو القطعة')
        if (lines.some((item) => !item.line.variantId)) {
          throw new Error('هذا الصنف مُدار بالمقاسات أو الخيارات؛ اختر المتغير لكل سطر بيع')
        }
        const byVariant = new Map<string, typeof lines>()
        for (const item of lines) {
          const key = item.line.variantId!
          const bucket = byVariant.get(key) ?? []
          bucket.push(item)
          byVariant.set(key, bucket)
        }
        let aggregateCost = 0
        for (const [variantId, variantLines] of byVariant) {
          const variant = await db.productVariants.get(variantId)
          if (!variant || variant.storeId !== input.storeId || variant.productId !== product.id || variant.archived) {
            throw new Error('متغير المنتج غير موجود أو غير نشط')
          }
          if (!Number.isSafeInteger(variant.quantity) || !Number.isSafeInteger(variant.stockValue) ||
              variant.stockValue < 0 || !Number.isSafeInteger(variant.unitCost) || variant.unitCost < 0) {
            throw new Error('بيانات مخزون المتغير غير صالحة')
          }
          const variantStockBeforeSale = variant.quantity
          const variantQuantity = variantLines.reduce((sum, item) => sum + item.stockQuantity, 0)
          if (!Number.isSafeInteger(variantQuantity)) throw new Error('كمية المتغير تتجاوز الحد المسموح')
          if (store.preventNegativeStock && variantQuantity > variant.quantity) {
            throw new Error(`لا يمكن بيع كمية تتجاوز مخزون الخيار ${[variant.size, variant.color, variant.model].filter(Boolean).join(' / ')}`)
          }
          const knownQuantity = Math.min(Math.max(variant.quantity, 0), variantQuantity)
          const knownCost = variant.quantity > 0 && variant.stockValue > 0
            ? allocateStockCost(variant.stockValue, variant.quantity, knownQuantity)
            : knownQuantity * variant.unitCost
          const excessQuantity = variantQuantity - knownQuantity
          const excessCost = excessQuantity * variant.unitCost
          const totalVariantCost = knownCost + excessCost
          if (![knownCost, excessCost, totalVariantCost].every(Number.isSafeInteger)) throw new Error('تعذر حساب تكلفة المتغير')
          variant.quantity -= variantQuantity
          variant.stockValue = Math.max(0, variant.stockValue - knownCost)
          if (variant.quantity === 0) variant.stockValue = 0
          variant.unitCost = variant.quantity > 0 && variant.stockValue > 0
            ? Math.floor(variant.stockValue / variant.quantity)
            : variant.unitCost
          variant.updatedAt = new Date().toISOString()
          await db.productVariants.put(variant)
          aggregateCost += totalVariantCost
          let remainingCost = totalVariantCost
          let remainingQuantity = variantQuantity
          for (const item of variantLines) {
            const lineCost = allocateStockCost(remainingCost, remainingQuantity, item.stockQuantity)
            const variantLabelSnapshot = variantSnapshotLabel(variant)
            const lotAllocations = allocateLots(product.id, variant.id, item.stockQuantity, variantStockBeforeSale)
            saleLineResults.push({
              index: item.index,
              line: {
                lineId: uuid(),
                productId: product.id,
                variantId: variant.id,
                variantLabelSnapshot,
                categorySnapshot: product.category?.trim() || 'غير مصنف',
                quantity: item.stockQuantity,
                enteredQuantity: item.line.quantity,
                enteredUnit: item.enteredUnit,
                conversionFactorSnapshot: item.enteredUnit === 'carton' ? product.unitsPerCarton : undefined,
                unitPrice: item.line.unitPrice,
                lineTotal: item.line.unitPrice * item.line.quantity - (lineDiscounts.get(item.index) ?? 0),
                cost: lineCost,
                costKnown: variant.stockValue > 0 || variant.unitCost > 0,
                lotAllocations: lotAllocations.length ? lotAllocations : undefined,
              },
            })
            remainingCost -= lineCost
            remainingQuantity -= item.stockQuantity
          }
        }
        const resultingQuantity = product.quantity - quantity
        if (!Number.isSafeInteger(resultingQuantity)) throw new Error('كمية المخزون بعد البيع تتجاوز الحد المسموح')
        if (store.preventNegativeStock && resultingQuantity < 0) throw new Error(`لا يمكن بيع ${product.name} بكمية تتجاوز المخزون`)
        product.quantity = resultingQuantity
        product.stockValue = Math.max(0, product.stockValue - aggregateCost)
        if (product.quantity === 0) product.stockValue = 0
        product.updatedAt = new Date().toISOString()
        await db.products.put(product)
        continue
      }
      const productStockBeforeSale = product.quantity
      const resultingQuantity = product.quantity - quantity
      if (!Number.isSafeInteger(resultingQuantity)) throw new Error('كمية المخزون بعد البيع تتجاوز الحد المسموح')
      if (store.preventNegativeStock && resultingQuantity < 0) throw new Error(`لا يمكن بيع ${product.name} بكمية تتجاوز المخزون`)

      let totalCost: number
      let costKnown: boolean
      if (product.quantity > 0) {
        const knownQuantity = Math.min(product.quantity, quantity)
        // Older/imported stock may have no carrying value while retaining a
        // valid reference cost. Use that cost for COGS instead of silently
        // recording zero cost for otherwise cost-known stock.
        const knownCost = product.stockValue > 0
          ? allocateStockCost(product.stockValue, product.quantity, knownQuantity)
          : product.unit === 'gram'
            ? calculatePerKilogramLineTotal(knownQuantity, product.lastKnownCost)
            : knownQuantity * product.lastKnownCost
        if (!Number.isSafeInteger(knownCost)) throw new Error('تكلفة الصنف تتجاوز الحد المسموح')
        const excessQuantity = quantity - knownQuantity
        if (!Number.isSafeInteger(excessQuantity) || excessQuantity < 0) {
          throw new Error('كمية المخزون الزائدة غير صالحة')
        }
        const excessCost = excessQuantity > 0
          ? product.unit === 'gram'
            ? calculatePerKilogramLineTotal(excessQuantity, product.lastKnownCost)
            : excessQuantity * product.lastKnownCost
          : 0
        if (!Number.isSafeInteger(excessCost)) throw new Error('تكلفة الصنف تتجاوز الحد المسموح')
        totalCost = knownCost + excessCost
        if (!Number.isSafeInteger(totalCost)) throw new Error('تكلفة الصنف تتجاوز الحد المسموح')
        costKnown = product.stockValue > 0 || product.lastKnownCost > 0
        product.stockValue = Math.max(0, product.stockValue - knownCost)
      } else {
        totalCost = product.unit === 'gram'
          ? calculatePerKilogramLineTotal(quantity, product.lastKnownCost)
          : quantity * product.lastKnownCost
        if (!Number.isSafeInteger(totalCost)) throw new Error('تكلفة الصنف تتجاوز الحد المسموح')
        costKnown = product.lastKnownCost > 0
      }

      product.quantity = resultingQuantity
      if (product.quantity === 0) product.stockValue = 0
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)

      let remainingCost = totalCost
      let remainingQuantity = quantity
      for (const entryLine of lines) {
        const lineCost = allocateStockCost(remainingCost, remainingQuantity, entryLine.stockQuantity)
        const gross = entryLine.line.unitPrice * entryLine.line.quantity
        const lotAllocations = allocateLots(product.id, undefined, entryLine.stockQuantity, productStockBeforeSale)
        saleLineResults.push({
          index: entryLine.index,
          line: {
            lineId: uuid(),
            productId: entryLine.line.productId,
            categorySnapshot: product.category?.trim() || 'غير مصنف',
            quantity: entryLine.stockQuantity,
            enteredQuantity: entryLine.line.quantity,
            enteredUnit: entryLine.enteredUnit,
            conversionFactorSnapshot: entryLine.enteredUnit === 'carton' ? product.unitsPerCarton : undefined,
            unitPrice: entryLine.line.unitPrice,
            lineTotal: gross - (lineDiscounts.get(entryLine.index) ?? 0),
            cost: lineCost,
            costKnown,
            lotAllocations: lotAllocations.length ? lotAllocations : undefined,
          },
        })
        remainingCost -= lineCost
        remainingQuantity -= entryLine.stockQuantity
      }
    }
    const saleLines = saleLineResults.sort((a, b) => a.index - b.index).map((entry) => entry.line)

    const sale: Sale = {
      ...base(input.storeId),
      dateKey,
      customerId: input.customerId,
      lines: saleLines,
      subtotal,
      discount,
      total,
      cashPaid: input.cashPaid,
      creditPaid: input.creditPaid,
      status: 'confirmed',
      idempotencyKey: input.idempotencyKey,
    }
    await db.sales.put(sale)
    for (const line of saleLines) {
      await db.stockMovements.put({
        id: crypto.randomUUID(), storeId: input.storeId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        dateKey, productId: line.productId, variantId: line.variantId, type: 'sale', quantityChange: -line.quantity, costImpact: -line.cost, referenceId: sale.id,
      })
    }

    if (input.cashPaid > 0) {
      const cash = await getOrCreateCash(input.storeId, dateKey)
      if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح')
      const nextCashBalance = cash.balance + input.cashPaid
      if (!Number.isSafeInteger(nextCashBalance)) throw new Error('رصيد الصندوق يتجاوز الحد الحسابي الآمن')
      cash.balance = nextCashBalance
      cash.updatedAt = new Date().toISOString()
      await db.cashAccounts.put(cash)
      await db.cashMovements.put({ ...base(input.storeId), dateKey, type: 'sale', amount: input.cashPaid, direction: 'in', referenceId: sale.id, description: 'دخل بيع نقدي' })
    }

    if (input.creditPaid > 0 && input.customerId) {
      const customer = await db.customers.get(input.customerId)
      if (!customer) throw new Error('العميل غير موجود')
      if (!Number.isSafeInteger(customer.balance) || customer.balance < 0) throw new Error('رصيد العميل غير صالح')
      const nextCustomerBalance = customer.balance + input.creditPaid
      if (!Number.isSafeInteger(nextCustomerBalance)) throw new Error('رصيد العميل يتجاوز الحد الحسابي الآمن')
      if (customer.creditLimit > 0 && nextCustomerBalance > customer.creditLimit) throw new Error('تجاوز حد الدين للعميل')
      const debt: Debt = { ...base(input.storeId), partyType: 'customer', partyId: customer.id, referenceId: sale.id, originalAmount: input.creditPaid, remainingAmount: input.creditPaid, dateKey, settled: false }
      await db.debts.put(debt)
      customer.balance = nextCustomerBalance
      customer.updatedAt = new Date().toISOString()
      await db.customers.put(customer)
    }

    const saleOperation: OperationLog = { ...base(input.storeId), dateKey, operation: 'sale', idempotencyKey: input.idempotencyKey, referenceId: sale.id }
    await db.operations.put(saleOperation)
    const saleProducts = await db.products.bulkGet([...new Set(saleLines.map((line) => line.productId))])
    const saleDebts = await db.debts.where('storeId').equals(input.storeId).filter((debt) => debt.referenceId === sale.id).toArray()
    const saleCashMovements = await db.cashMovements.where('referenceId').equals(sale.id).toArray()
    const saleCashAccount = await db.cashAccounts.where('storeId').equals(input.storeId).first()
    const saleStockMovements = await db.stockMovements.where('referenceId').equals(sale.id).toArray()
    const saleCustomer = input.customerId ? await db.customers.get(input.customerId) : undefined
    await enqueueSyncEvent({
      storeId: input.storeId,
      eventType: 'sale.created',
      idempotencyKey: input.idempotencyKey,
      payload: { schemaVersion: 1, sale, lines: saleLines, products: saleProducts.filter(Boolean), customer: saleCustomer, debts: saleDebts, cashMovements: saleCashMovements, cashAccount: saleCashAccount, stockMovements: saleStockMovements, operation: saleOperation },
    })
    return sale
  })
}

export async function createPurchase(input: PurchaseInput): Promise<Purchase> {
  await assertDayOpen(input.storeId, input.dateKey)
  if (input.lines.length === 0) throw new Error('يجب إضافة صنف واحد على الأقل')
  if (!Number.isSafeInteger(input.cashPaid) || !Number.isSafeInteger(input.creditPaid) || input.cashPaid < 0 || input.creditPaid < 0) {
    throw new Error('قيمة الدفع يجب أن تكون أعداداً صحيحة غير سالبة')
  }
  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new Error('كمية الشراء يجب أن تكون عدداً صحيحاً موجباً')
    if (!Number.isSafeInteger(line.unitCost) || line.unitCost < 0) throw new Error('تكلفة الشراء غير صحيحة')
    if (line.expiryDate !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(line.expiryDate) || !Number.isFinite(Date.parse(`${line.expiryDate}T00:00:00Z`)) || new Date(`${line.expiryDate}T00:00:00Z`).toISOString().slice(0, 10) !== line.expiryDate)) throw new Error('تاريخ انتهاء الصلاحية غير صحيح')
    const expectedLineTotal = line.quantity * line.unitCost
    if (!Number.isSafeInteger(expectedLineTotal) || (line.lineTotal !== undefined && line.lineTotal !== expectedLineTotal)) throw new Error('إجمالي سطر الشراء غير صحيح')
  }

  return db.transaction('rw', [db.operations, db.products, db.productVariants, db.stores, db.purchases, db.suppliers, db.debts, db.cashAccounts, db.cashMovements, db.stockMovements, db.syncOutbox], async () => {
    const existingOperation = await db.operations.where('[storeId+idempotencyKey]').equals([input.storeId, input.idempotencyKey]).first()
    if (existingOperation) {
      const existing = await db.purchases.get(existingOperation.referenceId)
      if (existingOperation.operation !== 'purchase' || !existing) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة الشراء')
      const sameLines = existing.lines.length === input.lines.length && await Promise.all(existing.lines.map(async (stored, index) => {
        const requested = input.lines[index]
        const product = await db.products.get(requested.productId)
        const requestedLineTotal = requested.lineTotal ?? requested.quantity * requested.unitCost
        return Boolean(product) &&
          stored.productId === requested.productId &&
          stored.variantId === requested.variantId &&
          stored.enteredQuantity === requested.quantity &&
          stored.enteredUnit === (requested.unit ?? product!.unit) &&
          stored.unitCost === requested.unitCost &&
          stored.lineTotal === requestedLineTotal &&
          stored.expiryDate === requested.expiryDate
      })).then((matches) => matches.every(Boolean))
      if (!sameLines ||
          existing.supplierId !== input.supplierId ||
          existing.cashPaid !== input.cashPaid ||
          existing.creditPaid !== input.creditPaid ||
          (input.dateKey !== undefined && existing.dateKey !== input.dateKey)) {
        throw new Error('مفتاح الشراء مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return existing
    }

    const dateKey = input.dateKey ?? adenDateKey()
    const lineTotals = input.lines.map((line) => line.quantity * line.unitCost)
    const total = lineTotals.reduce((sum, amount) => sum + amount, 0)
    if (lineTotals.some((amount) => !Number.isSafeInteger(amount)) || !Number.isSafeInteger(total)) throw new Error('إجمالي فاتورة الشراء يتجاوز الحد المالي المسموح')
    const paidTotal = input.cashPaid + input.creditPaid
    if (!Number.isSafeInteger(paidTotal) || paidTotal !== total) throw new Error('يجب توزيع قيمة فاتورة الشراء بالكامل')
    if (input.creditPaid > 0 && !input.supplierId) throw new Error('الشراء الآجل يحتاج إلى مورد')
    if (input.supplierId) {
      const supplier = await db.suppliers.get(input.supplierId)
      if (!supplier) throw new Error('المورد غير موجود')
      if (supplier.storeId !== input.storeId) throw new Error('المورد لا ينتمي لهذا المحل')
    }

    const persistedLines: PurchaseLine[] = []
    for (let index = 0; index < input.lines.length; index += 1) {
      const line = input.lines[index]
      const lineTotal = lineTotals[index]
      const product = await db.products.get(line.productId)
      if (!product) throw new Error('صنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      const productVariants = await db.productVariants.where('productId').equals(product.id).toArray()
      if (productVariants.length > 0 && !line.variantId) {
        throw new Error('هذا الصنف مُدار بالمقاسات أو الخيارات؛ اختر المتغير قبل تسجيل الشراء')
      }
      const variant = line.variantId ? await db.productVariants.get(line.variantId) : undefined
      if (line.variantId && product.unit !== 'piece') throw new Error('متغيرات هذا المنتج تتطلب وحدة منفصلة مثل الحبة أو القطعة')
      if (line.variantId && (!variant || variant.storeId !== input.storeId || variant.productId !== product.id || variant.archived)) {
        throw new Error('متغير المنتج غير موجود أو غير نشط')
      }
      const enteredUnit: SaleQuantityUnit = line.unit ?? product.unit
      const stockQuantity = normalizeStockQuantity(line.quantity, enteredUnit, product.unit, product.unitsPerCarton)
      if (!Number.isSafeInteger(product.quantity) || !Number.isSafeInteger(product.stockValue) || product.stockValue < 0 || (product.quantity <= 0 && product.stockValue !== 0)) throw new Error('رصيد مخزون الصنف غير صالح أو لا تتطابق كميته مع قيمته')
      const nextQuantity = product.quantity + stockQuantity
      if (!Number.isSafeInteger(nextQuantity)) throw new Error('كمية المخزون تتجاوز الحد المسموح')
      if (variant) {
        if (!Number.isSafeInteger(variant.quantity) || !Number.isSafeInteger(variant.stockValue) ||
            variant.stockValue < 0 || !Number.isSafeInteger(variant.unitCost) || variant.unitCost < 0) {
          throw new Error('بيانات مخزون المتغير غير صالحة')
        }
        const nextVariantQuantity = variant.quantity + stockQuantity
        const nextVariantValue = variant.stockValue + lineTotal
        if (!Number.isSafeInteger(nextVariantQuantity) || !Number.isSafeInteger(nextVariantValue)) {
          throw new Error('مخزون المتغير يتجاوز الحد المسموح')
        }
        variant.quantity = nextVariantQuantity
        variant.stockValue = nextVariantValue
        variant.unitCost = nextVariantQuantity > 0 ? Math.floor(nextVariantValue / nextVariantQuantity) : line.unitCost
        variant.retailPrice = variant.retailPrice || product.retailPrice
        variant.wholesalePrice = variant.wholesalePrice || product.wholesalePrice
        variant.updatedAt = new Date().toISOString()
        await db.productVariants.put(variant)
        const nextParentValue = product.stockValue + lineTotal
        if (!Number.isSafeInteger(nextParentValue)) throw new Error('قيمة مخزون المنتج تتجاوز الحد المسموح')
        product.quantity = nextQuantity
        product.stockValue = nextParentValue
      } else if (product.quantity < 0) {
        const remainingQuantity = nextQuantity > 0 ? nextQuantity : 0
        product.stockValue = remainingQuantity > 0 ? roundedProportionalAmount(lineTotal, remainingQuantity, stockQuantity) : 0
        product.quantity = nextQuantity
      } else {
        const nextStockValue = product.stockValue + lineTotal
        if (!Number.isSafeInteger(nextStockValue)) throw new Error('قيمة المخزون تتجاوز الحد المسموح')
        product.stockValue = nextStockValue
        product.quantity = nextQuantity
      }
      product.lastKnownCost = calculateLastKnownCost(line.unitCost, enteredUnit, product.unit, product.unitsPerCarton)
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)
      persistedLines.push({ lineId: uuid(), productId: line.productId, variantId: variant?.id, variantLabelSnapshot: variant ? variantSnapshotLabel(variant) : undefined, quantity: stockQuantity, enteredQuantity: line.quantity, enteredUnit, conversionFactorSnapshot: enteredUnit === 'carton' ? product.unitsPerCarton : undefined, unitCost: line.unitCost, lineTotal, expiryDate: line.expiryDate })
    }

    const purchase: Purchase = { ...base(input.storeId), dateKey, supplierId: input.supplierId, lines: persistedLines, total, cashPaid: input.cashPaid, creditPaid: input.creditPaid, status: 'confirmed', idempotencyKey: input.idempotencyKey }
    await db.purchases.put(purchase)
    for (const line of persistedLines) {
      await db.stockMovements.put({ ...base(input.storeId), dateKey, productId: line.productId, variantId: line.variantId, type: 'purchase', quantityChange: line.quantity, costImpact: line.lineTotal, referenceId: purchase.id })
    }

    if (input.cashPaid > 0) {
      const cash = await getOrCreateCash(input.storeId, dateKey)
      if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح')
      const nextCashBalance = cash.balance - input.cashPaid
      if (!Number.isSafeInteger(nextCashBalance)) throw new Error('رصيد الصندوق يتجاوز الحد الحسابي الآمن')
      if (nextCashBalance < 0) throw new Error('لا يمكن أن يصبح الصندوق سالباً دون تأكيد صريح')
      cash.balance = nextCashBalance
      cash.updatedAt = new Date().toISOString()
      await db.cashAccounts.put(cash)
      await db.cashMovements.put({ ...base(input.storeId), dateKey, type: 'purchase', amount: input.cashPaid, direction: 'out', referenceId: purchase.id, description: 'دفعة شراء نقدية' })
    }

    if (input.creditPaid > 0 && input.supplierId) {
      const supplier = await db.suppliers.get(input.supplierId)
      if (!supplier) throw new Error('المورد غير موجود')
      if (!Number.isSafeInteger(supplier.balance) || supplier.balance < 0) throw new Error('رصيد المورد غير صالح')
      const nextSupplierBalance = supplier.balance + input.creditPaid
      if (!Number.isSafeInteger(nextSupplierBalance)) throw new Error('رصيد المورد يتجاوز الحد الحسابي الآمن')
      const debt: Debt = { ...base(input.storeId), partyType: 'supplier', partyId: supplier.id, referenceId: purchase.id, originalAmount: input.creditPaid, remainingAmount: input.creditPaid, dateKey, settled: false }
      await db.debts.put(debt)
      supplier.balance = nextSupplierBalance
      supplier.updatedAt = new Date().toISOString()
      await db.suppliers.put(supplier)
    }

    const purchaseOperation: OperationLog = { ...base(input.storeId), dateKey, operation: 'purchase', idempotencyKey: input.idempotencyKey, referenceId: purchase.id }
    await db.operations.put(purchaseOperation)
    const purchaseProducts = await db.products.bulkGet([...new Set(persistedLines.map((line) => line.productId))])
    const purchaseDebts = await db.debts.where('storeId').equals(input.storeId).filter((debt) => debt.referenceId === purchase.id).toArray()
    const purchaseCashMovements = await db.cashMovements.where('referenceId').equals(purchase.id).toArray()
    const purchaseCashAccount = await db.cashAccounts.where('storeId').equals(input.storeId).first()
    const purchaseStockMovements = await db.stockMovements.where('referenceId').equals(purchase.id).toArray()
    const purchaseSupplier = input.supplierId ? await db.suppliers.get(input.supplierId) : undefined
    await enqueueSyncEvent({
      storeId: input.storeId,
      eventType: 'purchase.created',
      idempotencyKey: input.idempotencyKey,
      payload: { schemaVersion: 1, purchase, lines: persistedLines, products: purchaseProducts.filter(Boolean), supplier: purchaseSupplier, debts: purchaseDebts, cashMovements: purchaseCashMovements, cashAccount: purchaseCashAccount, stockMovements: purchaseStockMovements, operation: purchaseOperation },
    })
    return purchase
  })
}

export interface WithdrawalInput {
  storeId: EntityId
  amount: number
  note: string
  idempotencyKey: string
  dateKey?: string
  allowNegativeCash?: boolean
}

export async function createWithdrawal(input: WithdrawalInput): Promise<void> {
  await assertDayOpen(input.storeId, input.dateKey)
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('مبلغ السحب يجب أن يكون عدداً موجباً')
  return db.transaction('rw', [db.operations, db.cashAccounts, db.cashMovements, db.syncOutbox], async () => {
    const existing = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existing) {
      if (existing.operation !== 'withdrawal') throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف')
      const previous = await db.cashMovements.get(existing.referenceId)
      if (!previous ||
          previous.storeId !== input.storeId ||
          previous.type !== 'withdrawal' ||
          previous.amount !== input.amount ||
          previous.description !== (input.note || 'سحب شخصي') ||
          previous.dateKey !== (input.dateKey ?? existing.dateKey)) {
        throw new Error('مفتاح السحب مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return
    }
    const dateKey = input.dateKey ?? adenDateKey()
    const cash = await getOrCreateCash(input.storeId, dateKey)
    if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح')
    const nextCashBalance = cash.balance - input.amount
    if (!Number.isSafeInteger(nextCashBalance)) throw new Error('رصيد الصندوق يتجاوز الحد الحسابي الآمن')
    if (nextCashBalance < 0 && !input.allowNegativeCash) throw new Error('لا يمكن أن يصبح الصندوق سالباً دون تأكيد صريح')
    cash.balance = nextCashBalance
    cash.updatedAt = new Date().toISOString()
    await db.cashAccounts.put(cash)
    const movement: CashMovement = {
      ...base(input.storeId),
      dateKey,
      type: 'withdrawal',
      amount: input.amount,
      direction: 'out',
      referenceId: cash.id,
      description: input.note || 'سحب شخصي',
    }
    await db.cashMovements.put(movement)
    const operationLog: OperationLog = { ...base(input.storeId), dateKey, operation: 'withdrawal', idempotencyKey: input.idempotencyKey, referenceId: movement.id }
    await db.operations.put(operationLog)
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'cash.withdrawal_created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, movement, cashAccount: cash, allowNegativeCash: input.allowNegativeCash ?? false, operation: operationLog } })
  })
}

export async function createExpense(input: ExpenseInput): Promise<Expense> {
  await assertDayOpen(input.storeId, input.dateKey)
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('المبلغ المصروف يجب أن يكون عدداً موجباً')
  return db.transaction('rw', [db.operations, db.expenses, db.cashAccounts, db.cashMovements, db.syncOutbox], async () => {
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) {
      const existing = await db.expenses.get(existingOperation.referenceId)
      if (existingOperation.operation !== 'expense' || !existing) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة المصروف')
      if (existing.amount !== input.amount ||
          existing.category !== input.category ||
          (existing.note ?? '') !== (input.note ?? '') ||
          (input.dateKey !== undefined && existing.dateKey !== input.dateKey)) {
        throw new Error('مفتاح المصروف مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return existing
    }
    const dateKey = input.dateKey ?? adenDateKey()
    const cash = await getOrCreateCash(input.storeId, dateKey)
    if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح')
    const nextCashBalance = cash.balance - input.amount
    if (!Number.isSafeInteger(nextCashBalance)) throw new Error('رصيد الصندوق يتجاوز الحد الحسابي الآمن')
    if (nextCashBalance < 0 && !input.allowNegativeCash) throw new Error('لا يمكن أن يصبح الصندوق سالباً دون تأكيد صريح')
    cash.balance = nextCashBalance
    cash.updatedAt = new Date().toISOString()
    await db.cashAccounts.put(cash)
    const expense: Expense = {
      ...base(input.storeId),
      dateKey,
      amount: input.amount,
      category: input.category,
      note: input.note,
    }
    await db.expenses.put(expense)
    await db.cashMovements.put({
      ...base(input.storeId),
      dateKey,
      type: 'expense',
      amount: input.amount,
      direction: 'out',
      referenceId: expense.id,
      description: input.category,
    })
    const operationLog: OperationLog = { ...base(input.storeId), dateKey, operation: 'expense', idempotencyKey: input.idempotencyKey, referenceId: expense.id }
    await db.operations.put(operationLog)
    const cashMovements = await db.cashMovements.where('referenceId').equals(expense.id).toArray()
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'expense.created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, expense, cashMovements, cashAccount: await db.cashAccounts.where('storeId').equals(input.storeId).first(), operation: operationLog } })
    return expense
  })
}

export async function createPayment(input: PaymentInput): Promise<Payment> {
  await assertDayOpen(input.storeId, input.dateKey)
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('مبلغ التسديد يجب أن يكون عدداً موجباً')

  return db.transaction('rw', [
    db.operations, db.debts, db.customers, db.suppliers,
    db.cashAccounts, db.cashMovements, db.payments, db.paymentAllocations, db.syncOutbox,
  ], async () => {
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) {
      const existingPayment = await db.payments.get(existingOperation.referenceId)
      if (!existingPayment) throw new Error('تعذر استعادة سجل التسديد')
      if (existingOperation.operation !== (input.partyType === 'customer' ? 'customer_payment' : 'supplier_payment') ||
          existingPayment.partyType !== input.partyType ||
          existingPayment.partyId !== input.partyId ||
          existingPayment.amount !== input.amount ||
          (input.dateKey !== undefined && existingPayment.dateKey !== input.dateKey) ||
          (existingPayment.channel ?? '') !== (input.channel ?? '') ||
          (existingPayment.note ?? '') !== (input.note ?? '')) {
        throw new Error('مفتاح التسديد مستخدم لعملية مختلفة')
      }
      return existingPayment
    }

    if (input.partyType === 'customer') {
      const customer = await db.customers.get(input.partyId)
      if (!customer) throw new Error('العميل غير موجود')
      if (customer.storeId !== input.storeId) throw new Error('الحساب لا ينتمي لهذا المحل')
    } else {
      const supplier = await db.suppliers.get(input.partyId)
      if (!supplier) throw new Error('المورد غير موجود')
      if (supplier.storeId !== input.storeId) throw new Error('الحساب لا ينتمي لهذا المحل')
    }

    const dateKey = input.dateKey ?? adenDateKey()
    const debts = await db.debts
      .where('storeId')
      .equals(input.storeId)
      .filter((debt) => debt.partyType === input.partyType && debt.partyId === input.partyId && !debt.settled)
      .sortBy('dateKey')
    let outstanding = 0
    for (const debt of debts) {
      if (!Number.isSafeInteger(debt.remainingAmount) || debt.remainingAmount <= 0 ||
          !Number.isSafeInteger(outstanding + debt.remainingAmount)) {
        throw new Error('سجلات الدين غير صالحة للتسديد؛ راجع حساب العميل أو المورد')
      }
      outstanding += debt.remainingAmount
    }
    if (outstanding <= 0) throw new Error('لا توجد ديون مستحقة لهذا الحساب')
    if (input.amount > outstanding) throw new Error('مبلغ التسديد أكبر من إجمالي الدين المستحق')

    const partyBalance = input.partyType === 'customer'
      ? (await db.customers.get(input.partyId))?.balance
      : (await db.suppliers.get(input.partyId))?.balance
    if (!Number.isSafeInteger(partyBalance) || (partyBalance as number) !== outstanding) {
      throw new Error('رصيد الحساب لا يطابق إجمالي الدين المستحق؛ أوقفنا التسديد لحماية الحسابات')
    }

    const cash = await getOrCreateCash(input.storeId, dateKey)
    if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح')
    const nextCashBalance = input.partyType === 'customer'
      ? cash.balance + input.amount
      : cash.balance - input.amount
    if (!Number.isSafeInteger(nextCashBalance)) throw new Error('رصيد الصندوق يتجاوز الحد الحسابي الآمن')
    if (input.partyType === 'supplier' && nextCashBalance < 0 && !input.allowNegativeCash) {
      throw new Error('لا يمكن أن يصبح الصندوق سالباً دون تأكيد صريح')
    }

    const payment: Payment = {
      ...base(input.storeId),
      dateKey,
      partyType: input.partyType,
      partyId: input.partyId,
      amount: input.amount,
      channel: input.channel?.trim() || undefined,
      note: input.note?.trim() || undefined,
      idempotencyKey: input.idempotencyKey,
    }
    await db.payments.put(payment)

    let remaining = input.amount
    let allocationOrder = 0
    for (const debt of debts) {
      if (remaining === 0) break
      const applied = Math.min(debt.remainingAmount, remaining)
      debt.remainingAmount -= applied
      debt.settled = debt.remainingAmount === 0
      debt.updatedAt = new Date().toISOString()
      remaining -= applied
      await db.debts.put(debt)

      const allocation: PaymentAllocation = {
        ...base(input.storeId),
        paymentId: payment.id,
        debtId: debt.id,
        allocationOrder,
        amount: applied,
      }
      await db.paymentAllocations.put(allocation)
      allocationOrder += 1
    }
    if (remaining !== 0) throw new Error('تعذر توزيع مبلغ التسديد بالكامل على الديون')

    if (input.partyType === 'customer') {
      const customer = await db.customers.get(input.partyId)
      if (!customer) throw new Error('العميل غير موجود')
      customer.balance -= input.amount
      customer.updatedAt = new Date().toISOString()
      await db.customers.put(customer)
      cash.balance = nextCashBalance
      await db.cashMovements.put({
        ...base(input.storeId),
        dateKey,
        type: 'customer_payment',
        amount: input.amount,
        direction: 'in',
        referenceId: payment.id,
        description: 'تسديد دين عميل',
      })
    } else {
      const supplier = await db.suppliers.get(input.partyId)
      if (!supplier) throw new Error('المورد غير موجود')
      supplier.balance -= input.amount
      supplier.updatedAt = new Date().toISOString()
      await db.suppliers.put(supplier)
      cash.balance = nextCashBalance
      await db.cashMovements.put({
        ...base(input.storeId),
        dateKey,
        type: 'supplier_payment',
        amount: input.amount,
        direction: 'out',
        referenceId: payment.id,
        description: 'تسديد دين مورد',
      })
    }

    cash.updatedAt = new Date().toISOString()
    await db.cashAccounts.put(cash)
    const operationLog: OperationLog = { ...base(input.storeId), dateKey, operation: input.partyType === 'customer' ? 'customer_payment' : 'supplier_payment', idempotencyKey: input.idempotencyKey, referenceId: payment.id }
    await db.operations.put(operationLog)
    const allocations = await db.paymentAllocations.where('paymentId').equals(payment.id).toArray()
    const relatedDebts = await db.debts.where('storeId').equals(input.storeId).filter((debt) => allocations.some((allocation) => allocation.debtId === debt.id)).toArray()
    const cashMovements = await db.cashMovements.where('referenceId').equals(payment.id).toArray()
    const party = input.partyType === 'customer' ? await db.customers.get(input.partyId) : await db.suppliers.get(input.partyId)
    const cashAccount = await db.cashAccounts.where('storeId').equals(input.storeId).first()
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'payment.created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, payment, party, allocations, debts: relatedDebts, cashMovements, cashAccount, operation: operationLog } })
    return payment
  })
}

export interface SaleReturnInput {
  storeId: EntityId
  saleId: EntityId
  lines: Array<{ productId: EntityId; quantity: number; saleLineId?: EntityId }>
  refundMode: 'cash' | 'credit'
  idempotencyKey: string
  dateKey?: string
  allowNegativeCash?: boolean
}

export interface PurchaseReturnInput {
  storeId: EntityId
  purchaseId: EntityId
  lines: Array<{ productId: EntityId; quantity: number; purchaseLineId?: EntityId }>
  idempotencyKey: string
  dateKey?: string
  allowNegativeCash?: boolean
}

export interface DamageInput {
  storeId: EntityId
  productId: EntityId
  variantId?: EntityId
  quantity: number
  note?: string
  idempotencyKey: string
  dateKey?: string
}

export async function createSaleReturn(input: SaleReturnInput): Promise<SaleReturn> {
  await assertDayOpen(input.storeId, input.dateKey)
  if (input.refundMode !== 'cash' && input.refundMode !== 'credit') {
    throw new Error('طريقة رد مبلغ المرتجع غير صالحة')
  }
  return db.transaction('rw', [db.operations, db.saleReturns, db.sales, db.products, db.productVariants, db.debts, db.customers, db.cashAccounts, db.cashMovements, db.audits, db.stockMovements, db.syncOutbox], async () => {
    const existing = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existing) {
      const restored = await db.saleReturns.get(existing.referenceId)
      if (existing.operation !== 'sale_return' || !restored) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة مرتجع البيع')
      const hasSourceLineIds = input.lines.every((line) => Boolean(line.saleLineId)) && restored.lines.some((line) => Boolean(line.saleLineId))
      const requested = new Map<string, number>()
      for (const line of input.lines) {
        const key = hasSourceLineIds ? (line.saleLineId ?? ('product:' + line.productId)) : line.productId
        requested.set(key, (requested.get(key) ?? 0) + line.quantity)
      }
      const stored = new Map<string, number>()
      for (const line of restored.lines) {
        const key = hasSourceLineIds ? (line.saleLineId ?? ('product:' + line.productId)) : line.productId
        stored.set(key, (stored.get(key) ?? 0) + line.quantity)
      }
      const sameLines = requested.size === stored.size && [...requested].every(([id, quantity]) => stored.get(id) === quantity)
      if (restored.saleId !== input.saleId || restored.refundMode !== input.refundMode || !sameLines ||
          (input.dateKey !== undefined && restored.dateKey !== input.dateKey)) {
        throw new Error('مفتاح مرتجع البيع مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return restored
    }

    const sale = await db.sales.get(input.saleId)
    if (!sale) throw new Error('الفاتورة غير موجودة')
    if (sale.storeId !== input.storeId) throw new Error('الفاتورة لا تنتمي لهذا المحل')
    if (sale.status !== 'confirmed') throw new Error('لا يمكن إرجاع فاتورة ملغاة')

    const previousReturns = await db.saleReturns
      .where('storeId').equals(input.storeId)
      .filter((item) => item.saleId === sale.id)
      .toArray()

    const returnedByLine = new Map<string, { quantity: number; amount: number; cost: number }>()
    for (const item of previousReturns) {
      for (const line of item.lines) {
        const sourceLines = sale.lines.filter((source) => source.productId === line.productId)
        if (!line.saleLineId && sourceLines.length > 1) {
          throw new Error('توجد مرتجعات قديمة لصنف مكرر في الفاتورة دون مرجع سطر؛ يلزم مراجعتها قبل متابعة المرتجع')
        }
        const legacySourceLine = sourceLines[0]
        const key = line.saleLineId ?? legacySourceLine?.lineId ?? ('product:' + line.productId)
        const previous = returnedByLine.get(key) ?? { quantity: 0, amount: 0, cost: 0 }
        previous.quantity += line.quantity
        previous.amount += line.amount
        previous.cost += line.cost
        if (![previous.quantity, previous.amount, previous.cost].every(Number.isSafeInteger)) {
          throw new Error('سجلات المرتجعات السابقة غير صالحة')
        }
        returnedByLine.set(key, previous)
      }
    }

    const requestedByLine = new Map<string, { productId: string; saleLineId?: string; quantity: number }>()
    for (const item of input.lines) {
      if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw new Error('كمية المرتجع يجب أن تكون عدداً صحيحاً موجباً')
      const key = item.saleLineId ?? ('product:' + item.productId)
      const previous = requestedByLine.get(key)
      const combinedQuantity = (previous?.quantity ?? 0) + item.quantity
      if (!Number.isSafeInteger(combinedQuantity)) throw new Error('إجمالي كمية المرتجع أكبر من الحد المسموح')
      requestedByLine.set(key, { productId: item.productId, saleLineId: item.saleLineId, quantity: combinedQuantity })
    }

    const dateKey = input.dateKey ?? adenDateKey()
    const returnedLines: SaleReturn['lines'] = []
    let totalAmount = 0
    let totalCost = 0

    for (const [lineKey, request] of requestedByLine) {
      const candidates = sale.lines.filter((line) => line.productId === request.productId &&
        (request.saleLineId ? line.lineId === request.saleLineId : true))
      if (candidates.length === 0) throw new Error('سطر الصنف غير موجود في فاتورة البيع')
      if (candidates.length > 1) throw new Error('الصنف مكرر في الفاتورة؛ اختر سطر الفاتورة المحدد قبل تنفيذ المرتجع')
      const sourceLine = candidates[0]
      if (request.saleLineId && sourceLine.lineId !== request.saleLineId) throw new Error('مرجع سطر فاتورة البيع غير مطابق')
      const quantity = request.quantity
      const sourceLineKey = sourceLine.lineId ?? lineKey
      const previous = returnedByLine.get(sourceLineKey) ?? { quantity: 0, amount: 0, cost: 0 }
      const cumulativeQuantity = previous.quantity + quantity
      if (!Number.isSafeInteger(cumulativeQuantity) || cumulativeQuantity > sourceLine.quantity) {
        throw new Error('كمية المرتجع تتجاوز الكمية المباعة في هذا السطر')
      }
      const cumulativeAmount = roundedProportionalAmount(sourceLine.lineTotal, cumulativeQuantity, sourceLine.quantity)
      const cumulativeCost = roundedProportionalAmount(sourceLine.cost, cumulativeQuantity, sourceLine.quantity)
      const amount = cumulativeAmount - previous.amount
      const cost = cumulativeCost - previous.cost
      const previouslyRestoredLots = new Map<string, number>()
      for (const priorReturn of previousReturns) {
        for (const priorLine of priorReturn.lines) {
          if (priorLine.saleLineId !== sourceLine.lineId) continue
          for (const allocation of priorLine.lotAllocations ?? []) {
            previouslyRestoredLots.set(allocation.purchaseLineId, (previouslyRestoredLots.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
          }
        }
      }
      const lotAllocations = (sourceLine.lotAllocations ?? []).flatMap((allocation) => {
        const cumulativeRestored = roundedProportionalAmount(allocation.quantity, cumulativeQuantity, sourceLine.quantity)
        const delta = cumulativeRestored - (previouslyRestoredLots.get(allocation.purchaseLineId) ?? 0)
        return delta > 0 ? [{ ...allocation, quantity: delta }] : []
      })
      if (amount < 0 || cost < 0) throw new Error('توزيع قيمة المرتجع غير صالح')
      totalAmount += amount
      totalCost += cost
      if (!Number.isSafeInteger(totalAmount) || !Number.isSafeInteger(totalCost)) throw new Error('إجمالي المرتجع أكبر من الحد المسموح')
      returnedLines.push({ saleLineId: sourceLine.lineId, productId: request.productId, quantity, amount, cost, lotAllocations: lotAllocations.length ? lotAllocations : undefined })

      const product = await db.products.get(request.productId)
      if (!product) throw new Error('الصنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      if (!Number.isSafeInteger(product.quantity) ||
          !Number.isSafeInteger(product.stockValue) || product.stockValue < 0 ||
          (product.quantity <= 0 && product.stockValue !== 0)) {
        throw new Error('قيمة أو كمية المخزون غير صالحة لتنفيذ مرتجع البيع')
      }
      if (!Number.isSafeInteger(product.quantity + quantity) ||
          !Number.isSafeInteger(product.stockValue + cost)) {
        throw new Error('تحديث المخزون يتجاوز الحد المسموح')
      }
      if (sourceLine.variantId) {
        const variant = await db.productVariants.get(sourceLine.variantId)
        if (!variant || variant.storeId !== input.storeId || variant.productId !== product.id) {
          throw new Error('متغير سطر البيع الأصلي غير موجود؛ تعذر إرجاع الكمية بأمان')
        }
        if (!Number.isSafeInteger(variant.quantity + quantity) || !Number.isSafeInteger(variant.stockValue + cost)) {
          throw new Error('رصيد المتغير بعد المرتجع يتجاوز الحد المسموح')
        }
        variant.quantity += quantity
        variant.stockValue += cost
        variant.unitCost = variant.quantity > 0 ? Math.floor(variant.stockValue / variant.quantity) : variant.unitCost
        variant.updatedAt = new Date().toISOString()
        await db.productVariants.put(variant)
      }
      product.quantity += quantity
      product.stockValue += cost
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)
      const variant = sourceLine.variantId ? await db.productVariants.get(sourceLine.variantId) : undefined
      returnedLines[returnedLines.length - 1].variantId = sourceLine.variantId
      returnedLines[returnedLines.length - 1].categorySnapshot = sourceLine.categorySnapshot ?? product.category?.trim() ?? 'غير مصنف'
      returnedLines[returnedLines.length - 1].variantLabelSnapshot = variant ? variantSnapshotLabel(variant) : sourceLine.variantLabelSnapshot
    }

    if (returnedLines.length === 0) throw new Error('يجب إضافة صنف مرتجع')

    const saleReturn: SaleReturn = {
      ...base(input.storeId),
      dateKey,
      saleId: sale.id,
      lines: returnedLines,
      totalAmount,
      refundMode: input.refundMode,
      idempotencyKey: input.idempotencyKey,
    }
    await db.saleReturns.put(saleReturn)
    for (const line of returnedLines) {
      await db.stockMovements.put({
        ...base(input.storeId),
        dateKey,
        productId: line.productId,
        variantId: line.variantId,
        type: 'sale_return',
        quantityChange: line.quantity,
        costImpact: line.cost,
        referenceId: saleReturn.id,
      })
    }

    let remaining = totalAmount
    if (input.refundMode === 'credit') {
      if (!sale.customerId) throw new Error('لا يمكن رد المبلغ كرصيد دون ربط الفاتورة بعميل')
      const availableCustomerDebt = await db.debts
        .where('storeId').equals(input.storeId)
        .filter((debt) => debt.partyType === 'customer' && debt.partyId === sale.customerId && debt.referenceId === sale.id && !debt.settled)
        .toArray()
      const outstandingForSale = availableCustomerDebt.reduce((sum, debt) => sum + debt.remainingAmount, 0)
      if (outstandingForSale < totalAmount) {
        throw new Error('لا يمكن رد كامل المبلغ كرصيد؛ رصيد دين العميل المتبقي أقل من قيمة المرتجع. اختر الرد النقدي')
      }
    }
    if (sale.customerId) {
      const saleDebts = await db.debts
        .where('storeId').equals(input.storeId)
        .filter((debt) => debt.partyType === 'customer' && debt.partyId === sale.customerId && debt.referenceId === sale.id)
        .toArray()
      for (const debt of saleDebts) {
        if (remaining === 0) break
        if (!Number.isSafeInteger(debt.remainingAmount) || debt.remainingAmount < 0) {
          throw new Error('سجل دين العميل غير صالح لمعالجة المرتجع')
        }
        const applied = Math.min(debt.remainingAmount, remaining)
        const customer = await db.customers.get(sale.customerId)
        if (applied > 0 && (!customer || customer.storeId !== input.storeId ||
            !Number.isSafeInteger(customer.balance) || customer.balance < applied)) {
          throw new Error('رصيد العميل لا يطابق الدين المسجل؛ تعذر معالجة المرتجع بأمان')
        }
        debt.remainingAmount -= applied
        debt.settled = debt.remainingAmount === 0
        debt.updatedAt = new Date().toISOString()
        await db.debts.put(debt)
        remaining -= applied
        if (customer && applied > 0) {
          customer.balance -= applied
          customer.updatedAt = new Date().toISOString()
          await db.customers.put(customer)
        }
      }
    }

    if (remaining > 0) {
      if (input.refundMode === 'cash') {
        const cash = await getOrCreateCash(input.storeId, dateKey)
        if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح')
        const nextCashBalance = cash.balance - remaining
        if (!Number.isSafeInteger(nextCashBalance)) throw new Error('رصيد الصندوق يتجاوز الحد الحسابي الآمن')
        if (nextCashBalance < 0 && !input.allowNegativeCash) throw new Error('لا يمكن رد المبلغ نقداً دون تأكيد الصندوق')
        cash.balance = nextCashBalance
        cash.updatedAt = new Date().toISOString()
        await db.cashAccounts.put(cash)
        await db.cashMovements.put({
          ...base(input.storeId),
          dateKey,
          type: 'sale_return',
          amount: remaining,
          direction: 'out',
          referenceId: saleReturn.id,
          description: 'رد مرتجع بيع نقداً',
        })
      } else if (sale.customerId) {
        const customer = await db.customers.get(sale.customerId)
        if (!customer) throw new Error('العميل غير موجود')
        if (!Number.isSafeInteger(customer.balance) || customer.balance < 0) throw new Error('رصيد العميل غير صالح')
        const nextCustomerBalance = customer.balance + remaining
        if (!Number.isSafeInteger(nextCustomerBalance)) throw new Error('رصيد العميل يتجاوز الحد الحسابي الآمن')
        customer.balance = nextCustomerBalance
        customer.updatedAt = new Date().toISOString()
        await db.customers.put(customer)
      }
    }

    await db.operations.put({
      ...base(input.storeId),
      dateKey,
      operation: 'sale_return',
      idempotencyKey: input.idempotencyKey,
      referenceId: saleReturn.id,
    })
    const audit: AuditRecord = { ...base(input.storeId), dateKey, action: 'sale_return', referenceId: saleReturn.id, details: `إرجاع فاتورة ${sale.id} بقيمة ${totalAmount} ريال`, idempotencyKey: input.idempotencyKey }
    await db.audits.put(audit)
    const affectedProducts = await db.products.bulkGet([...new Set(saleReturn.lines.map((line) => line.productId))])
    const relatedDebts = await db.debts.where('storeId').equals(input.storeId).filter((debt) => debt.referenceId === sale.id).toArray()
    const cashMovements = await db.cashMovements.where('referenceId').equals(saleReturn.id).toArray()
    const cashAccount = await db.cashAccounts.where('storeId').equals(input.storeId).first()
    const stockMovements = await db.stockMovements.where('referenceId').equals(saleReturn.id).toArray()
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'sale_return.created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, saleReturn, sale, products: affectedProducts.filter(Boolean), debts: relatedDebts, cashMovements, cashAccount, stockMovements, allowNegativeCash: input.allowNegativeCash ?? false, audit } })
    return saleReturn
  })
}

export async function createPurchaseReturn(input: PurchaseReturnInput): Promise<PurchaseReturn> {
  await assertDayOpen(input.storeId, input.dateKey)
  return db.transaction('rw', [db.operations, db.purchaseReturns, db.purchases, db.sales, db.saleReturns, db.damages, db.stockCounts, db.products, db.productVariants, db.debts, db.suppliers, db.cashAccounts, db.cashMovements, db.audits, db.stockMovements, db.syncOutbox], async () => {
    const existing = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existing) {
      const restored = await db.purchaseReturns.get(existing.referenceId)
      if (existing.operation !== 'purchase_return' || !restored) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة مرتجع الشراء')
      const hasSourceLineIds = input.lines.every((line) => Boolean(line.purchaseLineId)) && restored.lines.some((line) => Boolean(line.purchaseLineId))
      const requested = new Map<string, number>()
      for (const line of input.lines) {
        const key = hasSourceLineIds ? (line.purchaseLineId ?? ('product:' + line.productId)) : line.productId
        requested.set(key, (requested.get(key) ?? 0) + line.quantity)
      }
      const stored = new Map<string, number>()
      for (const line of restored.lines) {
        const key = hasSourceLineIds ? (line.purchaseLineId ?? ('product:' + line.productId)) : line.productId
        stored.set(key, (stored.get(key) ?? 0) + line.quantity)
      }
      const sameLines = requested.size === stored.size && [...requested].every(([id, quantity]) => stored.get(id) === quantity)
      if (restored.purchaseId !== input.purchaseId || !sameLines ||
          (input.dateKey !== undefined && restored.dateKey !== input.dateKey)) {
        throw new Error('مفتاح مرتجع الشراء مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return restored
    }

    const purchase = await db.purchases.get(input.purchaseId)
    if (!purchase) throw new Error('فاتورة الشراء غير موجودة')
    if (purchase.storeId !== input.storeId) throw new Error('فاتورة الشراء لا تنتمي لهذا المحل')
    if (purchase.status !== 'confirmed') throw new Error('لا يمكن إرجاع فاتورة شراء ملغاة')

    const previousReturns = await db.purchaseReturns
      .where('storeId').equals(input.storeId)
      .filter((item) => item.purchaseId === purchase.id)
      .toArray()
    const returnedByLine = new Map<string, { quantity: number; amount: number }>()
    for (const item of previousReturns) {
      for (const line of item.lines) {
        const sourceLines = purchase.lines.filter((source) => source.productId === line.productId)
        if (!line.purchaseLineId && sourceLines.length > 1) {
          throw new Error('توجد مرتجعات شراء قديمة لصنف مكرر دون مرجع سطر؛ يلزم مراجعتها قبل المتابعة')
        }
        const legacySourceLine = sourceLines[0]
        const key = line.purchaseLineId ?? legacySourceLine?.lineId ?? ('product:' + line.productId)
        const previous = returnedByLine.get(key) ?? { quantity: 0, amount: 0 }
        previous.quantity += line.quantity
        previous.amount += line.amount
        if (![previous.quantity, previous.amount].every(Number.isSafeInteger)) {
          throw new Error('سجلات المرتجعات السابقة غير صالحة')
        }
        returnedByLine.set(key, previous)
      }
    }

    const requestedByLine = new Map<string, { productId: string; purchaseLineId?: string; quantity: number }>()
    for (const item of input.lines) {
      if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw new Error('كمية المرتجع يجب أن تكون عدداً صحيحاً موجباً')
      const key = item.purchaseLineId ?? ('product:' + item.productId)
      const previous = requestedByLine.get(key)
      const combinedQuantity = (previous?.quantity ?? 0) + item.quantity
      if (!Number.isSafeInteger(combinedQuantity)) throw new Error('إجمالي كمية المرتجع أكبر من الحد المسموح')
      requestedByLine.set(key, { productId: item.productId, purchaseLineId: item.purchaseLineId, quantity: combinedQuantity })
    }

    const dateKey = input.dateKey ?? adenDateKey()
    const resultLines: PurchaseReturn['lines'] = []
    const stockCostRemoved = new Map<string, number>()
    let totalAmount = 0
    for (const [lineKey, request] of requestedByLine) {
      const candidates = purchase.lines.filter((line) => line.productId === request.productId &&
        (request.purchaseLineId ? line.lineId === request.purchaseLineId : true))
      if (candidates.length === 0) throw new Error('سطر الصنف غير موجود في فاتورة الشراء')
      if (candidates.length > 1) throw new Error('الصنف مكرر في فاتورة الشراء؛ اختر سطر الفاتورة المحدد')
      const sourceLine = candidates[0]
      if (request.purchaseLineId && sourceLine.lineId !== request.purchaseLineId) throw new Error('مرجع سطر فاتورة الشراء غير مطابق')
      if (sourceLine.lineId) {
        const [salesUsingLots, returnsRestoringLots] = await Promise.all([
          db.sales.where('storeId').equals(input.storeId).toArray(),
          db.saleReturns.where('storeId').equals(input.storeId).toArray(),
        ])
        const unreturnedLots = getUnreturnedPurchaseLotIds(salesUsingLots, returnsRestoringLots)
        if (unreturnedLots.has(sourceLine.lineId)) {
          throw new Error('لا يمكن إرجاع دفعة استُهلك جزء منها في البيع؛ أعد الكمية المباعة أولاً عبر مرتجع البيع')
        }
        const [damageEvents, countEvents] = await Promise.all([
          db.damages.where('storeId').equals(input.storeId).toArray(),
          db.stockCounts.where('storeId').equals(input.storeId).toArray(),
        ])
        const adjustmentConsumedLot = damageEvents.some((event) =>
          event.productId === sourceLine.productId && event.variantId === sourceLine.variantId &&
          event.dateKey >= purchase.dateKey &&
          (!event.lotAllocations?.length || event.lotAllocations.some((allocation) =>
            allocation.purchaseLineId === sourceLine.lineId && allocation.quantity > 0))) ||
          countEvents.some((event) => event.difference < 0 &&
            event.productId === sourceLine.productId && event.variantId === sourceLine.variantId &&
            event.dateKey >= purchase.dateKey &&
            (!event.lotAllocations?.length || event.lotAllocations.some((allocation) =>
              allocation.purchaseLineId === sourceLine.lineId && allocation.quantity > 0)))
        if (adjustmentConsumedLot) {
          throw new Error('لا يمكن إرجاع دفعة استُهلك جزء منها في التلف أو نقص الجرد؛ اختر كمية من دفعة أخرى متاحة')
        }
      }
      const quantity = request.quantity
      const sourceLineKey = sourceLine.lineId ?? lineKey
      const previous = returnedByLine.get(sourceLineKey) ?? { quantity: 0, amount: 0 }
      const cumulativeQuantity = previous.quantity + quantity
      if (!Number.isSafeInteger(cumulativeQuantity) || cumulativeQuantity > sourceLine.quantity) {
        throw new Error('كمية المرتجع تتجاوز الكمية المشتراة في هذا السطر')
      }
      const cumulativeAmount = roundedProportionalAmount(sourceLine.lineTotal, cumulativeQuantity, sourceLine.quantity)
      const amount = cumulativeAmount - previous.amount
      if (amount < 0) throw new Error('توزيع قيمة مرتجع الشراء غير صالح')
      totalAmount += amount
      if (!Number.isSafeInteger(totalAmount)) throw new Error('إجمالي المرتجع أكبر من الحد المسموح')
      resultLines.push({ purchaseLineId: sourceLine.lineId, productId: request.productId, quantity, amount })

      const product = await db.products.get(request.productId)
      if (!product) throw new Error('الصنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      if (!Number.isSafeInteger(product.quantity) || product.quantity <= 0 ||
          !Number.isSafeInteger(product.stockValue) || product.stockValue < 0) {
        throw new Error('قيمة أو كمية المخزون غير صالحة لتنفيذ مرتجع الشراء')
      }
      if (product.quantity < quantity) throw new Error('كمية المرتجع تتجاوز المخزون الحالي')
      const variant = sourceLine.variantId ? await db.productVariants.get(sourceLine.variantId) : undefined
      if (sourceLine.variantId && (!variant || variant.storeId !== input.storeId || variant.productId !== product.id)) {
        throw new Error('متغير سطر الشراء الأصلي غير موجود؛ تعذر إرجاع الكمية بأمان')
      }
      const stockQuantity = variant ? variant.quantity : product.quantity
      const stockValue = variant ? variant.stockValue : product.stockValue
      if (!Number.isSafeInteger(stockQuantity) || stockQuantity <= 0 || !Number.isSafeInteger(stockValue) || stockValue < 0) {
        throw new Error('رصيد المتغير أو المنتج غير صالح لتنفيذ مرتجع الشراء')
      }
      if (stockQuantity < quantity) throw new Error('كمية المرتجع تتجاوز المخزون المتاح للخيار')
      const costRemoved = roundedProportionalAmount(stockValue, quantity, stockQuantity)
      const remainingStockValue = stockValue - costRemoved
      if (!Number.isSafeInteger(remainingStockValue) || remainingStockValue < 0) {
        throw new Error('تعذر حساب قيمة المخزون المتبقية بأمان')
      }
      if (variant) {
        variant.quantity -= quantity
        variant.stockValue = variant.quantity === 0 ? 0 : remainingStockValue
        variant.unitCost = variant.quantity > 0 ? Math.floor(variant.stockValue / variant.quantity) : variant.unitCost
        variant.updatedAt = new Date().toISOString()
        await db.productVariants.put(variant)
      }
      product.quantity -= quantity
      product.stockValue = product.quantity === 0 ? 0 : product.stockValue - costRemoved
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)
      resultLines[resultLines.length - 1].variantId = sourceLine.variantId
      resultLines[resultLines.length - 1].variantLabelSnapshot = variant ? [variant.size, variant.color, variant.model].filter(Boolean).join(' / ') || undefined : sourceLine.variantLabelSnapshot
      stockCostRemoved.set(sourceLineKey, costRemoved)
    }
    if (resultLines.length === 0) throw new Error('يجب إضافة صنف مرتجع')

    const purchaseReturn: PurchaseReturn = {
      ...base(input.storeId),
      dateKey,
      purchaseId: purchase.id,
      lines: resultLines,
      totalAmount,
      idempotencyKey: input.idempotencyKey,
    }
    await db.purchaseReturns.put(purchaseReturn)
    for (const line of resultLines) {
      const removedCost = stockCostRemoved.get(line.purchaseLineId ?? ('product:' + line.productId))
      if (removedCost === undefined) throw new Error('تعذر استعادة تكلفة مرتجع الشراء')
      await db.stockMovements.put({
        ...base(input.storeId),
        dateKey,
        productId: line.productId,
        variantId: line.variantId,
        type: 'purchase_return',
        quantityChange: -line.quantity,
        costImpact: -removedCost,
        referenceId: purchaseReturn.id,
      })
    }

    let remaining = totalAmount
    if (purchase.supplierId) {
      const supplierDebts = await db.debts
        .where('storeId').equals(input.storeId)
        .filter((debt) => debt.partyType === 'supplier' && debt.partyId === purchase.supplierId && debt.referenceId === purchase.id)
        .toArray()
      for (const debt of supplierDebts) {
        if (remaining === 0) break
        if (!Number.isSafeInteger(debt.remainingAmount) || debt.remainingAmount < 0) {
          throw new Error('سجل دين المورد غير صالح لمعالجة المرتجع')
        }
        const applied = Math.min(debt.remainingAmount, remaining)
        const supplier = await db.suppliers.get(purchase.supplierId)
        if (applied > 0 && (!supplier || supplier.storeId !== input.storeId ||
            !Number.isSafeInteger(supplier.balance) || supplier.balance < applied)) {
          throw new Error('رصيد المورد لا يطابق الدين المسجل؛ تعذر معالجة المرتجع بأمان')
        }
        debt.remainingAmount -= applied
        debt.settled = debt.remainingAmount === 0
        debt.updatedAt = new Date().toISOString()
        await db.debts.put(debt)
        remaining -= applied
        if (supplier && applied > 0) {
          supplier.balance -= applied
          supplier.updatedAt = new Date().toISOString()
          await db.suppliers.put(supplier)
        }
      }
    }

    if (remaining > 0) {
      const cash = await getOrCreateCash(input.storeId, dateKey)
      if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح')
      const nextCashBalance = cash.balance + remaining
      if (!Number.isSafeInteger(nextCashBalance)) throw new Error('رصيد الصندوق يتجاوز الحد الحسابي الآمن')
      cash.balance = nextCashBalance
      cash.updatedAt = new Date().toISOString()
      await db.cashAccounts.put(cash)
      await db.cashMovements.put({
        ...base(input.storeId),
        dateKey,
        type: 'purchase_return',
        amount: remaining,
        direction: 'in',
        referenceId: purchaseReturn.id,
        description: 'استرداد مرتجع شراء',
      })
    }

    await db.operations.put({
      ...base(input.storeId),
      dateKey,
      operation: 'purchase_return',
      idempotencyKey: input.idempotencyKey,
      referenceId: purchaseReturn.id,
    })
    const audit: AuditRecord = { ...base(input.storeId), dateKey, action: 'purchase_return', referenceId: purchaseReturn.id, details: `إرجاع شراء ${purchase.id} بقيمة ${totalAmount} ريال`, idempotencyKey: input.idempotencyKey }
    await db.audits.put(audit)
    const affectedProducts = await db.products.bulkGet([...new Set(purchaseReturn.lines.map((line) => line.productId))])
    const relatedDebts = await db.debts.where('storeId').equals(input.storeId).filter((debt) => debt.referenceId === purchase.id).toArray()
    const cashMovements = await db.cashMovements.where('referenceId').equals(purchaseReturn.id).toArray()
    const cashAccount = await db.cashAccounts.where('storeId').equals(input.storeId).first()
    const stockMovements = await db.stockMovements.where('referenceId').equals(purchaseReturn.id).toArray()
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'purchase_return.created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, purchaseReturn, purchase, products: affectedProducts.filter(Boolean), debts: relatedDebts, cashMovements, cashAccount, stockMovements, audit } })
    return purchaseReturn
  })
}


/**
 * Allocate a stock reduction against the remaining received purchase lots.
 * Any untracked opening/legacy stock remains outside lot tracking; we never
 * invent a purchase reference for it. FEFO is used for tracked quantities.
 */
async function allocateAdjustmentLots(
  storeId: EntityId,
  productId: EntityId,
  variantId: EntityId | undefined,
  quantity: number,
): Promise<Array<{ purchaseId: EntityId; purchaseLineId: EntityId; quantity: number }>> {
  const [purchases, sales, saleReturns, purchaseReturns, damages, stockCounts] = await Promise.all([
    db.purchases.where('storeId').equals(storeId).toArray(),
    db.sales.where('storeId').equals(storeId).toArray(),
    db.saleReturns.where('storeId').equals(storeId).toArray(),
    db.purchaseReturns.where('storeId').equals(storeId).toArray(),
    db.damages.where('storeId').equals(storeId).toArray(),
    db.stockCounts.where('storeId').equals(storeId).toArray(),
  ])
  // If this SKU has historical reductions/returns without lot references,
  // provenance is ambiguous. Leave those quantities unassigned rather than
  // attributing old movements to a purchase invoice by guesswork.
  const hasUntrackedHistory =
    sales.some((sale) => sale.status === 'confirmed' && sale.lines.some((line) =>
      line.productId === productId && line.variantId === variantId && line.quantity > 0 && !line.lotAllocations?.length)) ||
    saleReturns.some((returned) => returned.lines.some((line) =>
      line.productId === productId && !line.lotAllocations?.length)) ||
    purchaseReturns.some((returned) => returned.lines.some((line) =>
      line.productId === productId && line.variantId === variantId && !line.purchaseLineId)) ||
    damages.some((event) => event.productId === productId && event.variantId === variantId && !event.lotAllocations?.length) ||
    stockCounts.some((event) => event.productId === productId && event.variantId === variantId &&
      event.difference < 0 && !event.lotAllocations?.length)
  if (hasUntrackedHistory) return []

  const sold = new Map<string, number>()
  const customerReturned = new Map<string, number>()
  const supplierReturned = new Map<string, number>()
  const adjusted = new Map<string, number>()
  for (const sale of sales) if (sale.status === 'confirmed') for (const line of sale.lines) {
    for (const allocation of line.lotAllocations ?? []) sold.set(allocation.purchaseLineId, (sold.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
  }
  for (const returned of saleReturns) for (const line of returned.lines) for (const allocation of line.lotAllocations ?? []) {
    customerReturned.set(allocation.purchaseLineId, (customerReturned.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
  }
  for (const returned of purchaseReturns) for (const line of returned.lines) if (line.purchaseLineId) {
    supplierReturned.set(line.purchaseLineId, (supplierReturned.get(line.purchaseLineId) ?? 0) + line.quantity)
  }
  for (const event of damages) for (const allocation of event.lotAllocations ?? []) {
    adjusted.set(allocation.purchaseLineId, (adjusted.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
  }
  for (const event of stockCounts) if (event.difference < 0) for (const allocation of event.lotAllocations ?? []) {
    adjusted.set(allocation.purchaseLineId, (adjusted.get(allocation.purchaseLineId) ?? 0) + allocation.quantity)
  }
  let remaining = quantity
  const lots = purchases.flatMap((purchase) => purchase.status === 'confirmed'
    ? purchase.lines.filter((line) => line.productId === productId && line.variantId === variantId && line.lineId)
      .map((line) => ({
        purchase,
        line,
        available: line.quantity - (sold.get(line.lineId!) ?? 0) + (customerReturned.get(line.lineId!) ?? 0)
          - (supplierReturned.get(line.lineId!) ?? 0) - (adjusted.get(line.lineId!) ?? 0),
      }))
    : [])
    .filter((lot) => Number.isSafeInteger(lot.available) && lot.available > 0)
    .sort((a, b) => (a.line.expiryDate ?? '9999-12-31').localeCompare(b.line.expiryDate ?? '9999-12-31') ||
      a.purchase.createdAt.localeCompare(b.purchase.createdAt))
  const allocations: Array<{ purchaseId: EntityId; purchaseLineId: EntityId; quantity: number }> = []
  for (const lot of lots) {
    if (remaining <= 0) break
    const taken = Math.min(lot.available, remaining)
    if (taken <= 0) continue
    allocations.push({ purchaseId: lot.purchase.id, purchaseLineId: lot.line.lineId!, quantity: taken })
    remaining -= taken
  }
  return allocations
}

export async function recordDamage(input: DamageInput): Promise<DamageRecord> {
  await assertDayOpen(input.storeId, input.dateKey)
  return db.transaction('rw', [db.operations, db.damages, db.stockCounts, db.purchases, db.sales, db.saleReturns, db.purchaseReturns, db.products, db.productVariants, db.stores, db.audits, db.stockMovements, db.syncOutbox], async () => {
    const existing = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existing) {
      const damage = await db.damages.get(existing.referenceId)
      if (existing.operation !== 'damage' || !damage) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة سجل التلف')
      if (damage.productId !== input.productId || damage.variantId !== input.variantId || damage.quantity !== input.quantity ||
          (damage.note ?? '') !== (input.note ?? '') ||
          (input.dateKey !== undefined && damage.dateKey !== input.dateKey)) {
        throw new Error('مفتاح التلف مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return damage
    }
    if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) throw new Error('كمية التلف يجب أن تكون عدداً صحيحاً موجباً')

    const store = await db.stores.get(input.storeId)
    if (!store) throw new Error('المحل غير موجود')
    const product = await db.products.get(input.productId)
    if (!product) throw new Error('الصنف غير موجود')
    if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
    const variants = await db.productVariants.where('productId').equals(product.id).toArray()
    if (variants.length > 0 && !input.variantId) throw new Error('هذا الصنف له خيارات؛ حدد المقاس أو اللون قبل تسجيل التلف')
    const variant = input.variantId ? await db.productVariants.get(input.variantId) : undefined
    if (input.variantId && (!variant || variant.storeId !== input.storeId || variant.productId !== product.id || variant.archived)) {
      throw new Error('متغير المنتج غير موجود أو غير نشط')
    }
    const stockQuantity = variant ? variant.quantity : product.quantity
    const stockValue = variant ? variant.stockValue : product.stockValue
    const unitCost = variant ? variant.unitCost : product.lastKnownCost
    if (!Number.isSafeInteger(stockQuantity) || !Number.isSafeInteger(stockValue) || stockValue < 0 ||
        !Number.isSafeInteger(unitCost) || unitCost < 0) throw new Error('بيانات مخزون الصنف أو الخيار غير صالحة')
    if (store.preventNegativeStock && input.quantity > stockQuantity) throw new Error('كمية التلف تتجاوز المخزون المتاح للخيار')
    const knownQuantity = Math.max(0, Math.min(stockQuantity, input.quantity))
    const knownCost = stockQuantity > 0
      ? stockValue > 0 ? allocateStockCost(stockValue, stockQuantity, knownQuantity)
        : product.unit === 'gram' ? calculatePerKilogramLineTotal(knownQuantity, unitCost)
          : knownQuantity * unitCost
      : 0
    if (!Number.isSafeInteger(knownCost)) throw new Error('تكلفة التلف تتجاوز الحد المسموح')
    const excessQuantity = input.quantity - knownQuantity
    if (!Number.isSafeInteger(excessQuantity) || excessQuantity < 0) {
      throw new Error('كمية التلف الزائدة غير صالحة')
    }
    const excessCost = excessQuantity > 0
      ? product.unit === 'gram'
        ? calculatePerKilogramLineTotal(excessQuantity, unitCost)
        : excessQuantity * unitCost
      : 0
    if (!Number.isSafeInteger(excessCost)) throw new Error('تكلفة التلف تتجاوز الحد المسموح')
    const cost = knownCost + excessCost
    if (!Number.isSafeInteger(cost)) throw new Error('تكلفة التلف تتجاوز الحد المسموح')

    const resultingQuantity = product.quantity - input.quantity
    if (!Number.isSafeInteger(resultingQuantity)) throw new Error('كمية المخزون تتجاوز الحد المسموح')
    if (variant) {
      variant.quantity -= input.quantity
      variant.stockValue = Math.max(0, variant.stockValue - knownCost)
      if (variant.quantity === 0) variant.stockValue = 0
      variant.updatedAt = new Date().toISOString()
      await db.productVariants.put(variant)
    }
    product.quantity = resultingQuantity
    product.stockValue = Math.max(0, product.stockValue - knownCost)
    if (product.quantity === 0) product.stockValue = 0
    product.updatedAt = new Date().toISOString()
    await db.products.put(product)

    const dateKey = input.dateKey ?? adenDateKey()
    const lotAllocations = await allocateAdjustmentLots(input.storeId, product.id, variant?.id, knownQuantity)
    const damage: DamageRecord = {
      ...base(input.storeId),
      dateKey,
      productId: product.id,
      variantId: variant?.id,
      quantity: input.quantity,
      cost,
      lotAllocations: lotAllocations.length ? lotAllocations : undefined,
      note: input.note,
      idempotencyKey: input.idempotencyKey,
    }
    await db.damages.put(damage)
    await db.stockMovements.put({
      id: crypto.randomUUID(),
      storeId: input.storeId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      dateKey,
      productId: product.id,
      variantId: variant?.id,
      type: 'damage',
      quantityChange: -input.quantity,
      costImpact: -cost,
      referenceId: damage.id,
      note: input.note,
    })
    await db.operations.put({
      ...base(input.storeId),
      dateKey,
      operation: 'damage',
      idempotencyKey: input.idempotencyKey,
      referenceId: damage.id,
    })
    const audit: AuditRecord = { ...base(input.storeId), dateKey, action: 'damage', referenceId: damage.id, details: `تلف ${input.quantity} من ${product.name}${variant ? ` (${variantSnapshotLabel(variant) ?? 'خيار المنتج'})` : ''} بتكلفة ${cost} ريال`, idempotencyKey: input.idempotencyKey }
    await db.audits.put(audit)
    const stockMovements = await db.stockMovements.where('referenceId').equals(damage.id).toArray()
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'inventory.damage_created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, damage, product, variant, stockMovements, audit } })
    return damage
  })
}

export interface StockCountInput {
  storeId: EntityId
  productId: EntityId
  variantId?: EntityId
  actualQuantity: number
  note?: string
  idempotencyKey: string
  dateKey?: string
}

/**
 * Reconciles a physical count against canonical stock units (pieces or grams).
 * The adjustment and its audit/ledger records are committed in one local
 * transaction; the server implementation must repeat these checks atomically.
 */
export async function recordStockCount(input: StockCountInput): Promise<StockCount> {
  await assertDayOpen(input.storeId, input.dateKey)
  if (!Number.isSafeInteger(input.actualQuantity) || input.actualQuantity < 0) {
    throw new Error('الكمية الفعلية يجب أن تكون عدداً صحيحاً غير سالب')
  }

  return db.transaction('rw', [
    db.operations, db.stockCounts, db.damages, db.purchases, db.sales, db.saleReturns, db.purchaseReturns, db.products, db.productVariants, db.stores, db.audits, db.stockMovements, db.syncOutbox,
  ], async () => {
    const existing = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existing) {
      const restored = await db.stockCounts.get(existing.referenceId)
      if (existing.operation !== 'stock_count' || !restored) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة تسوية الجرد')
      if (restored.productId !== input.productId || restored.variantId !== input.variantId || restored.actualQuantity !== input.actualQuantity ||
          (restored.note ?? '') !== (input.note ?? '') ||
          (input.dateKey !== undefined && restored.dateKey !== input.dateKey)) {
        throw new Error('مفتاح الجرد مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return restored
    }

    const store = await db.stores.get(input.storeId)
    if (!store) throw new Error('المحل غير موجود')
    const product = await db.products.get(input.productId)
    if (!product) throw new Error('الصنف غير موجود')
    if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
    const variants = await db.productVariants.where('productId').equals(product.id).toArray()
    if (variants.length > 0 && !input.variantId) throw new Error('هذا الصنف له خيارات؛ حدد المقاس أو اللون قبل تسوية الجرد')
    const variant = input.variantId ? await db.productVariants.get(input.variantId) : undefined
    if (input.variantId && (!variant || variant.storeId !== input.storeId || variant.productId !== product.id || variant.archived)) {
      throw new Error('متغير المنتج غير موجود أو غير نشط')
    }
    const systemQuantity = variant ? variant.quantity : product.quantity
    const currentStockValue = variant ? variant.stockValue : product.stockValue
    const lastCost = variant ? variant.unitCost : product.lastKnownCost
    if (!Number.isSafeInteger(systemQuantity) || !Number.isSafeInteger(currentStockValue) || currentStockValue < 0 ||
        !Number.isSafeInteger(lastCost) || lastCost < 0 || (systemQuantity <= 0 && currentStockValue !== 0)) {
      throw new Error('بيانات مخزون الصنف أو الخيار غير صالحة للجرد')
    }
    const difference = input.actualQuantity - systemQuantity
    let costImpact = 0
    let nextStockValue = currentStockValue
    if (difference > 0) {
      let addedCost: number
      if (systemQuantity > 0 && currentStockValue > 0) {
        const numerator = BigInt(currentStockValue) * BigInt(difference) * 2n + BigInt(systemQuantity)
        const rounded = numerator / (2n * BigInt(systemQuantity))
        if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('تكلفة زيادة المخزون تتجاوز الحد المسموح')
        addedCost = Number(rounded)
      } else {
        const unitsToValue = systemQuantity < 0 ? input.actualQuantity : difference
        addedCost = unitsToValue === 0 || lastCost === 0 ? 0
          : product.unit === 'gram' ? calculatePerKilogramLineTotal(unitsToValue, lastCost) : unitsToValue * lastCost
      }
      if (!Number.isSafeInteger(addedCost) || !Number.isSafeInteger(currentStockValue + addedCost)) throw new Error('قيمة المخزون بعد الجرد تتجاوز الحد المسموح')
      nextStockValue = currentStockValue + addedCost
      costImpact = addedCost
    } else if (difference < 0) {
      const removedCost = allocateStockCost(currentStockValue, systemQuantity, -difference)
      if (!Number.isSafeInteger(removedCost) || removedCost > currentStockValue) throw new Error('تعذر حساب تكلفة نقص المخزون بأمان')
      nextStockValue = currentStockValue - removedCost
      costImpact = -removedCost
    }
    if (input.actualQuantity === 0) nextStockValue = 0
    if (variant) {
      variant.quantity = input.actualQuantity
      variant.stockValue = nextStockValue
      variant.unitCost = input.actualQuantity > 0 && nextStockValue > 0 ? Math.floor(nextStockValue / input.actualQuantity) : variant.unitCost
      variant.updatedAt = new Date().toISOString()
      await db.productVariants.put(variant)
      product.quantity += difference
      product.stockValue = Math.max(0, product.stockValue + costImpact)
    } else {
      product.quantity = input.actualQuantity
      product.stockValue = nextStockValue
    }
    product.updatedAt = new Date().toISOString()
    await db.products.put(product)

    const dateKey = input.dateKey ?? adenDateKey()
    const lotAllocations = difference < 0
      ? await allocateAdjustmentLots(input.storeId, product.id, variant?.id, Math.min(-difference, Math.max(0, systemQuantity)))
      : []
    const count: StockCount = {
      ...base(input.storeId),
      dateKey,
      productId: product.id,
      variantId: variant?.id,
      systemQuantity,
      actualQuantity: input.actualQuantity,
      difference,
      costImpact,
      lotAllocations: lotAllocations.length ? lotAllocations : undefined,
      note: input.note,
      idempotencyKey: input.idempotencyKey,
    }
    await db.stockCounts.put(count)
    await db.stockMovements.put({
      ...base(input.storeId),
      dateKey,
      productId: product.id,
      variantId: variant?.id,
      type: 'count',
      quantityChange: difference,
      costImpact,
      referenceId: count.id,
      note: input.note,
    })
    await db.operations.put({
      ...base(input.storeId),
      dateKey,
      operation: 'stock_count',
      idempotencyKey: input.idempotencyKey,
      referenceId: count.id,
    })
    const audit: AuditRecord = { ...base(input.storeId), dateKey, action: 'stock_count', referenceId: count.id, details: `تسوية جرد ${product.name}${variant ? ` (${variantSnapshotLabel(variant) ?? 'خيار المنتج'})` : ''}: ${systemQuantity} ← ${input.actualQuantity}`, reason: input.note, idempotencyKey: input.idempotencyKey }
    await db.audits.put(audit)
    const stockMovements = await db.stockMovements.where('referenceId').equals(count.id).toArray()
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'inventory.stock_count_created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, count, product, variant, stockMovements, audit } })
    return count
  })
}

export async function cancelSale(storeId: EntityId, saleId: EntityId, idempotencyKey: string, reason?: string, dateKey?: string): Promise<Sale> {
  await assertDayOpen(storeId, dateKey)
  return db.transaction('rw', [db.operations, db.sales, db.saleReturns, db.debts, db.products, db.productVariants, db.customers, db.cashAccounts, db.cashMovements, db.audits, db.stockMovements, db.syncOutbox], async () => {
    const existing = await db.operations.where('[storeId+idempotencyKey]').equals([storeId, idempotencyKey]).first()
    if (existing) {
      const sale = await db.sales.get(existing.referenceId)
      if (existing.operation !== 'sale_cancel' || !sale || sale.id !== saleId) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو فاتورة مختلفة')
      const audit = await db.audits.where('storeId').equals(storeId).filter((item) => item.idempotencyKey === idempotencyKey).first()
      if ((audit?.reason ?? '') !== (reason ?? '') || (dateKey !== undefined && audit?.dateKey !== dateKey)) {
        throw new Error('مفتاح إلغاء البيع مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return sale
    }
    const sale = await db.sales.get(saleId)
    if (!sale || sale.storeId !== storeId) throw new Error('الفاتورة غير موجودة')
    if (sale.status === 'cancelled') throw new Error('الفاتورة ملغاة مسبقاً؛ استخدم مفتاح العملية الأصلي لاستعادة نتيجة الإلغاء')
    const returns = await db.saleReturns.where('storeId').equals(storeId).filter((item) => item.saleId === sale.id).count()
    if (returns > 0) throw new Error('لا يمكن إلغاء فاتورة لها مرتجعات')
    const debts = await db.debts.where('storeId').equals(storeId).filter((debt) => debt.partyType === 'customer' && debt.referenceId === sale.id).toArray()
    if (debtHasSettlement(sale, debts)) throw new Error('لا يمكن إلغاء فاتورة لها تسديدات')

    if (!Number.isSafeInteger(sale.cashPaid) || sale.cashPaid < 0 ||
        !Number.isSafeInteger(sale.creditPaid) || sale.creditPaid < 0) {
      throw new Error('بيانات مبالغ فاتورة البيع غير صالحة')
    }
    const originalDebtTotal = debts.reduce((sum, debt) => sum + debt.originalAmount, 0)
    const remainingDebtTotal = debts.reduce((sum, debt) => sum + debt.remainingAmount, 0)
    if (sale.creditPaid > 0 && (!Number.isSafeInteger(originalDebtTotal) ||
        !Number.isSafeInteger(remainingDebtTotal) || originalDebtTotal !== sale.creditPaid ||
        remainingDebtTotal !== sale.creditPaid)) {
      throw new Error('دين الفاتورة لا يطابق قيمتها الآجلة؛ تعذر الإلغاء بأمان')
    }
    if (sale.creditPaid === 0 && debts.length > 0) {
      throw new Error('توجد ديون مرتبطة بفاتورة نقدية؛ يلزم مراجعتها قبل الإلغاء')
    }
    if (sale.creditPaid > 0 && !sale.customerId) {
      throw new Error('فاتورة البيع الآجل غير مرتبطة بعميل')
    }
    if (sale.customerId && sale.creditPaid > 0) {
      const customer = await db.customers.get(sale.customerId)
      if (!customer || customer.storeId !== storeId) throw new Error('العميل لا ينتمي لهذا المحل')
      if (!Number.isSafeInteger(customer.balance) || customer.balance < sale.creditPaid) {
        throw new Error('رصيد العميل لا يسمح بعكس الفاتورة بأمان')
      }
    }

    for (const line of sale.lines) {
      const product = await db.products.get(line.productId)
      if (!product) throw new Error('الصنف غير موجود')
      if (product.storeId !== storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 ||
          !Number.isSafeInteger(line.cost) || line.cost < 0 ||
          !Number.isSafeInteger(product.quantity) ||
          !Number.isSafeInteger(product.stockValue) || product.stockValue < 0 ||
          !Number.isSafeInteger(product.quantity + line.quantity) ||
          !Number.isSafeInteger(product.stockValue + line.cost)) {
        throw new Error('بيانات إلغاء البيع غير صالحة')
      }
      if (line.variantId) {
        const variant = await db.productVariants.get(line.variantId)
        if (!variant || variant.storeId !== storeId || variant.productId !== product.id) throw new Error('متغير فاتورة البيع غير موجود؛ تعذر الإلغاء بأمان')
        if (!Number.isSafeInteger(variant.quantity + line.quantity) || !Number.isSafeInteger(variant.stockValue + line.cost)) throw new Error('مخزون المتغير يتجاوز الحد الحسابي الآمن')
        variant.quantity += line.quantity
        variant.stockValue += line.cost
        variant.unitCost = variant.quantity > 0 ? Math.floor(variant.stockValue / variant.quantity) : variant.unitCost
        variant.updatedAt = new Date().toISOString()
        await db.productVariants.put(variant)
      }
      product.quantity += line.quantity
      product.stockValue += line.cost
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)
      await db.stockMovements.put({
        ...base(storeId),
        dateKey: dateKey ?? adenDateKey(),
        productId: line.productId,
        variantId: line.variantId,
        type: 'sale_cancel',
        quantityChange: line.quantity,
        costImpact: line.cost,
        referenceId: sale.id,
      })
    }
    const resolvedDate = dateKey ?? adenDateKey()
    if (sale.cashPaid > 0) {
      const cash = await getOrCreateCash(storeId, resolvedDate)
      if (!Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق غير صالح')
      const nextCashBalance = cash.balance - sale.cashPaid
      if (!Number.isSafeInteger(nextCashBalance)) throw new Error('رصيد الصندوق يتجاوز الحد الحسابي الآمن')
      if (nextCashBalance < 0) throw new Error('لا يمكن إلغاء الفاتورة لأن رد الصندوق سيجعله سالباً')
      cash.balance = nextCashBalance
      await db.cashAccounts.put(cash)
      await db.cashMovements.put({
        ...base(storeId),
        dateKey: resolvedDate,
        type: 'sale_cancel',
        amount: sale.cashPaid,
        direction: 'out',
        referenceId: sale.id,
        description: 'قيد عكسي لإلغاء فاتورة بيع',
      })
    }
    if (sale.creditPaid > 0 && sale.customerId) {
      for (const debt of debts) {
        debt.remainingAmount = 0
        debt.settled = true
        debt.updatedAt = new Date().toISOString()
        await db.debts.put(debt)
      }
      const customer = await db.customers.get(sale.customerId)
      if (customer) {
        customer.balance = Math.max(0, customer.balance - sale.creditPaid)
        await db.customers.put(customer)
      }
    }
    sale.status = 'cancelled'
    sale.updatedAt = new Date().toISOString()
    await db.sales.put(sale)
    await db.operations.put({
      ...base(storeId),
      dateKey: resolvedDate,
      operation: 'sale_cancel',
      idempotencyKey,
      referenceId: sale.id,
    })
    const audit: AuditRecord = { ...base(storeId), dateKey: resolvedDate, action: 'sale_cancel', referenceId: sale.id, reason, details: `إلغاء فاتورة بيع ${sale.id} بقيد عكسي`, idempotencyKey }
    await db.audits.put(audit)
    const products = await db.products.bulkGet([...new Set(sale.lines.map((line) => line.productId))])
    const cashMovements = await db.cashMovements.where('storeId').equals(storeId).filter((movement) => movement.referenceId === sale.id).toArray()
    const cashAccount = await db.cashAccounts.where('storeId').equals(storeId).first()
    const stockMovements = await db.stockMovements.where('storeId').equals(storeId).filter((movement) => movement.referenceId === sale.id).toArray()
    await enqueueSyncEvent({ storeId, eventType: 'sale.cancelled', idempotencyKey, payload: { schemaVersion: 1, sale, products: products.filter(Boolean), debts, cashMovements, cashAccount, stockMovements, audit } })
    return sale
  })
}

function debtHasSettlement(_saleDebtMarker: unknown, debts: Debt[]): boolean {
  return debts.some((debt) => debt.remainingAmount !== debt.originalAmount)
}

export async function cancelPurchase(storeId: EntityId, purchaseId: EntityId, idempotencyKey: string, reason?: string, dateKey?: string): Promise<Purchase> {
  await assertDayOpen(storeId, dateKey)
  return db.transaction('rw', [db.operations, db.purchases, db.purchaseReturns, db.sales, db.damages, db.stockCounts, db.debts, db.products, db.productVariants, db.suppliers, db.cashAccounts, db.cashMovements, db.audits, db.stockMovements, db.syncOutbox], async () => {
    const existing = await db.operations.where('[storeId+idempotencyKey]').equals([storeId, idempotencyKey]).first()
    if (existing) {
      const purchase = await db.purchases.get(existing.referenceId)
      if (existing.operation !== 'purchase_cancel' || !purchase || purchase.id !== purchaseId) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو فاتورة مختلفة')
      const audit = await db.audits.where('storeId').equals(storeId).filter((item) => item.idempotencyKey === idempotencyKey).first()
      if ((audit?.reason ?? '') !== (reason ?? '') || (dateKey !== undefined && audit?.dateKey !== dateKey)) {
        throw new Error('مفتاح إلغاء الشراء مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return purchase
    }
    const purchase = await db.purchases.get(purchaseId)
    if (!purchase || purchase.storeId !== storeId) throw new Error('فاتورة الشراء غير موجودة')
    if (purchase.status === 'cancelled') throw new Error('فاتورة الشراء ملغاة مسبقاً؛ استخدم مفتاح العملية الأصلي لاستعادة نتيجة الإلغاء')
    const returns = await db.purchaseReturns.where('storeId').equals(storeId).filter((item) => item.purchaseId === purchase.id).count()
    if (returns > 0) throw new Error('لا يمكن إلغاء فاتورة لها مرتجعات')
    const [salesUsingPurchaseLots, saleReturnsRestoringLots] = await Promise.all([
      db.sales.where('storeId').equals(storeId).toArray(),
      db.saleReturns.where('storeId').equals(storeId).toArray(),
    ])
    const unreturnedPurchaseLots = getUnreturnedPurchaseLotIds(salesUsingPurchaseLots, saleReturnsRestoringLots)
    if (purchase.lines.some((line) => line.lineId && unreturnedPurchaseLots.has(line.lineId))) {
      throw new Error('لا يمكن إلغاء فاتورة شراء استُهلكت إحدى دفعاتها في البيع؛ استخدم مرتجع شراء موثقاً للكمية المتبقية')
    }

    // Block cancellation only when a later adjustment consumed this invoice's
    // exact lot. Legacy adjustments without allocations remain conservatively blocked.
    const purchaseLineIds = new Set(purchase.lines.map((line) => line.lineId).filter((id): id is string => Boolean(id)))
    const [laterDamages, laterCounts] = await Promise.all([
      db.damages.where('storeId').equals(storeId).toArray(),
      db.stockCounts.where('storeId').equals(storeId).toArray(),
    ])
    const adjustmentTouchesPurchase = (item: { dateKey: string; productId: string; variantId?: string; lotAllocations?: Array<{ purchaseLineId: string; quantity: number }> }) => {
      if (item.dateKey < purchase.dateKey || !purchase.lines.some((line) => line.productId === item.productId && line.variantId === item.variantId)) return false
      if (!item.lotAllocations?.length) return true
      return item.lotAllocations.some((allocation) => purchaseLineIds.has(allocation.purchaseLineId) && allocation.quantity > 0)
    }
    if (laterDamages.some(adjustmentTouchesPurchase) || laterCounts.some((item) => item.difference < 0 && adjustmentTouchesPurchase(item))) {
      throw new Error('لا يمكن إلغاء فاتورة الشراء؛ توجد كمية من دفعتها استُهلكت في تلف أو نقص جرد موثق')
    }
    const debts = await db.debts.where('storeId').equals(storeId).filter((debt) => debt.partyType === 'supplier' && debt.referenceId === purchase.id).toArray()
    if (debtHasSettlement(purchase, debts)) throw new Error('لا يمكن إلغاء فاتورة لها تسديدات')
    if (!Number.isSafeInteger(purchase.cashPaid) || purchase.cashPaid < 0 ||
        !Number.isSafeInteger(purchase.creditPaid) || purchase.creditPaid < 0) {
      throw new Error('بيانات مبالغ فاتورة الشراء غير صالحة')
    }
    const originalDebtTotal = debts.reduce((sum, debt) => sum + debt.originalAmount, 0)
    const remainingDebtTotal = debts.reduce((sum, debt) => sum + debt.remainingAmount, 0)
    if (purchase.creditPaid > 0) {
      const supplier = purchase.supplierId ? await db.suppliers.get(purchase.supplierId) : undefined
      if (!supplier || supplier.storeId !== storeId || !Number.isSafeInteger(supplier.balance) ||
          supplier.balance < purchase.creditPaid || !Number.isSafeInteger(originalDebtTotal) ||
          !Number.isSafeInteger(remainingDebtTotal) || originalDebtTotal !== purchase.creditPaid ||
          remainingDebtTotal !== purchase.creditPaid) {
        throw new Error('رصيد المورد أو دين الفاتورة لا يطابق قيمة الشراء الآجل؛ تعذر الإلغاء بأمان')
      }
    } else if (debts.length > 0) {
      throw new Error('توجد ديون مرتبطة بفاتورة نقدية؛ يلزم مراجعتها قبل الإلغاء')
    }

    for (const line of purchase.lines) {
      const product = await db.products.get(line.productId)
      if (!product) throw new Error('الصنف غير موجود')
      if (product.storeId !== storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 ||
          !Number.isSafeInteger(line.lineTotal) || line.lineTotal < 0 ||
          !Number.isSafeInteger(product.quantity) ||
          !Number.isSafeInteger(product.stockValue) || product.stockValue < 0) {
        throw new Error('بيانات إلغاء الشراء غير صالحة')
      }
      const variant = line.variantId ? await db.productVariants.get(line.variantId) : undefined
      if (line.variantId && (!variant || variant.storeId !== storeId || variant.productId !== product.id)) throw new Error('متغير فاتورة الشراء غير موجود؛ تعذر الإلغاء بأمان')
      const stockQuantity = variant ? variant.quantity : product.quantity
      const stockValue = variant ? variant.stockValue : product.stockValue
      if (stockQuantity < line.quantity) throw new Error('لا يمكن إلغاء الشراء دون إعادة كمية سالبة')
      // Reverse the current carrying value of the exact variant, not the parent aggregate.
      const costToRemove = allocateStockCost(stockValue, stockQuantity, line.quantity)
      if (!Number.isSafeInteger(costToRemove) || costToRemove > stockValue) throw new Error('تعذر عكس تكلفة المخزون الحالية بأمان')
      if (variant) {
        variant.quantity -= line.quantity
        variant.stockValue = variant.quantity === 0 ? 0 : variant.stockValue - costToRemove
        variant.unitCost = variant.quantity > 0 ? Math.floor(variant.stockValue / variant.quantity) : variant.unitCost
        variant.updatedAt = new Date().toISOString()
        await db.productVariants.put(variant)
      }
      product.quantity -= line.quantity
      product.stockValue = product.quantity === 0 ? 0 : Math.max(0, product.stockValue - costToRemove)
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)
      await db.stockMovements.put({
        ...base(storeId),
        dateKey: dateKey ?? adenDateKey(),
        productId: line.productId,
        variantId: line.variantId,
        type: 'purchase_cancel',
        quantityChange: -line.quantity,
        costImpact: -costToRemove,
        referenceId: purchase.id,
      })
    }
    const resolvedDate = dateKey ?? adenDateKey()
    if (purchase.cashPaid > 0) {
      const cash = await getOrCreateCash(storeId, resolvedDate)
      if (!Number.isSafeInteger(cash.balance) || !Number.isSafeInteger(cash.balance + purchase.cashPaid)) {
        throw new Error('رصيد الصندوق غير صالح لعكس فاتورة الشراء')
      }
      cash.balance += purchase.cashPaid
      await db.cashAccounts.put(cash)
      await db.cashMovements.put({
        ...base(storeId),
        dateKey: resolvedDate,
        type: 'purchase_cancel',
        amount: purchase.cashPaid,
        direction: 'in',
        referenceId: purchase.id,
        description: 'قيد عكسي لإلغاء فاتورة شراء',
      })
    }
    if (purchase.creditPaid > 0 && purchase.supplierId) {
      for (const debt of debts) {
        debt.remainingAmount = 0
        debt.settled = true
        await db.debts.put(debt)
      }
      const supplier = await db.suppliers.get(purchase.supplierId)
      if (!supplier || supplier.storeId !== storeId ||
          !Number.isSafeInteger(supplier.balance) || supplier.balance < purchase.creditPaid) {
        throw new Error('رصيد المورد لا يسمح بعكس الفاتورة بأمان')
      }
      supplier.balance -= purchase.creditPaid
      await db.suppliers.put(supplier)
    }
    purchase.status = 'cancelled'
    purchase.updatedAt = new Date().toISOString()
    await db.purchases.put(purchase)
    await db.operations.put({
      ...base(storeId),
      dateKey: resolvedDate,
      operation: 'purchase_cancel',
      idempotencyKey,
      referenceId: purchase.id,
    })
    const audit: AuditRecord = { ...base(storeId), dateKey: resolvedDate, action: 'purchase_cancel', referenceId: purchase.id, reason, details: `إلغاء فاتورة شراء ${purchase.id} بقيد عكسي`, idempotencyKey }
    await db.audits.put(audit)
    const products = await db.products.bulkGet([...new Set(purchase.lines.map((line) => line.productId))])
    const cashMovements = await db.cashMovements.where('storeId').equals(storeId).filter((movement) => movement.referenceId === purchase.id).toArray()
    const cashAccount = await db.cashAccounts.where('storeId').equals(storeId).first()
    const stockMovements = await db.stockMovements.where('storeId').equals(storeId).filter((movement) => movement.referenceId === purchase.id).toArray()
    await enqueueSyncEvent({ storeId, eventType: 'purchase.cancelled', idempotencyKey, payload: { schemaVersion: 1, purchase, products: products.filter(Boolean), debts, cashMovements, cashAccount, stockMovements, audit } })
    return purchase
  })
}

export async function getStoreProfitSnapshot(storeId: EntityId, dateKey?: string) {
  const report = await buildStoreReport(
    storeId,
    'custom',
    new Date(),
    dateKey ? { start: dateKey, end: dateKey } : { start: '0001-01-01', end: '9999-12-31' },
  )
  return {
    sales: report.sales,
    cost: report.costOfGoods,
    expense: report.expenses,
    damage: report.damageCost,
    profit: report.profit,
    cash: report.cashBalance,
    customerDebt: report.currentCustomerDebt,
  }
}
