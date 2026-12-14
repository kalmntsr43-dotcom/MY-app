import { normalizeSupplierInvoiceReference } from './supplierInvoiceReference'
import { db } from '../data/db'
import { enqueueSyncEvent } from '../data/syncOutbox'
import { adenDateKey } from './ledger'
import { isPostingDateClosed } from './closing'
import { proportionalAllocation, sumSafeIntegers, subtractSafeIntegers } from './money'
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
  Product,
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
  importReference?: string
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
  return db.transaction('rw', [db.cashAccounts, db.cashMovements, db.operations, db.dayCloses, db.stores, db.syncOutbox], async () => {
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
    await assertDayOpen(input.storeId, dateKey)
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


async function enqueueReactivatedStockEntities(
  storeId: EntityId,
  sourceKey: string,
  sourceOperationEventKey: string,
  productIds: Set<EntityId>,
  variantIds: Set<EntityId>,
): Promise<void> {
  let timestamp = Date.now() + 1
  for (const productId of productIds) {
    const product = await db.products.get(productId)
    if (!product || product.storeId !== storeId || product.archived) continue
    const baseProduct: Product = { ...product, archived: true }
    await enqueueSyncEvent({
      storeId,
      eventType: 'product.updated',
      idempotencyKey: `product:reactivate:${sourceKey}:${product.id}`,
      now: new Date(timestamp++),
      payload: { schemaVersion: 1, product, openingMovement: null, baseProduct, reactivationSourceEventKey: sourceOperationEventKey },
    })
  }
  for (const variantId of variantIds) {
    const variant = await db.productVariants.get(variantId)
    if (!variant || variant.storeId !== storeId || variant.archived || variant.quantity <= 0) continue
    const baseVariant: ProductVariant = { ...variant, archived: true }
    await enqueueSyncEvent({
      storeId,
      eventType: 'productVariant.updated',
      idempotencyKey: `product-variant:reactivate:${sourceKey}:${variant.id}`,
      now: new Date(timestamp++),
      payload: { schemaVersion: 1, variant, baseVariant, reactivationSourceEventKey: sourceOperationEventKey },
    })
  }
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

function floorProportionalAmount(total: number, part: number, whole: number): number {
  if (!Number.isSafeInteger(total) || total < 0 ||
      !Number.isSafeInteger(part) || part < 0 ||
      !Number.isSafeInteger(whole) || whole <= 0 ||
      part > whole) {
    throw new Error('بيانات توزيع المبلغ غير صالحة')
  }
  if (part === whole) return total
  const result = (BigInt(total) * BigInt(part)) / BigInt(whole)
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('المبلغ يتجاوز الحد المسموح')
  return Number(result)
}

// An incoming reversal is valued only for units that remain physically on
// hand after covering an existing deficit. The economic reversal amount is
// preserved separately in the invoice/return line.
function restoredSimpleStockValue(currentQuantity: number, currentValue: number, incomingQuantity: number, incomingCost: number): number {
  if (!Number.isSafeInteger(currentQuantity) || !Number.isSafeInteger(currentValue) ||
      currentValue < 0 || (currentQuantity <= 0 && currentValue !== 0)) {
    throw new Error('قيمة أو كمية المخزون غير صالحة لعكس البيع')
  }
  const nextQuantity = currentQuantity + incomingQuantity
  if (!Number.isSafeInteger(nextQuantity)) throw new Error('كمية المخزون تتجاوز الحد المسموح')
  const addedValue = currentQuantity < 0
    ? roundedProportionalAmount(incomingCost, Math.max(0, nextQuantity), incomingQuantity)
    : incomingCost
  const nextValue = currentValue + addedValue
  if (!Number.isSafeInteger(nextValue)) throw new Error('قيمة المخزون تتجاوز الحد المسموح')
  return nextValue
}

async function assertDayOpen(storeId: EntityId, dateKey?: string) {
  const resolved = dateKey ?? adenDateKey()
  if (await isPostingDateClosed(storeId, resolved)) {
    throw new Error('تم إقفال هذا اليوم أو فترة لاحقة؛ نفذ التصحيح بقيد في فترة مفتوحة')
  }
}

function variantSnapshotLabel(variant: ProductVariant): string | undefined {
  const attributes = Object.entries(variant.attributes ?? {})
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([key, value]) => `${key}: ${String(value)}`)
  return [variant.size, variant.color, variant.model, ...attributes].filter(Boolean).join(' / ') || undefined
}

export async function createSale(input: SaleInput): Promise<Sale> {
  const operationDate = input.dateKey ?? adenDateKey()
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

  return db.transaction('rw', [db.dayCloses, db.operations, db.products, db.productVariants, db.stores, db.sales, db.customers, db.debts, db.cashAccounts, db.cashMovements, db.stockMovements, db.syncOutbox], async () => {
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
    await assertDayOpen(input.storeId, operationDate)

    const dateKey = operationDate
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
      if (product.archived) throw new Error('لا يمكن بيع صنف مؤرشف')
      if (!Number.isSafeInteger(product.quantity) ||
          !Number.isSafeInteger(product.stockValue) || product.stockValue < 0 ||
          !Number.isSafeInteger(product.lastKnownCost) || product.lastKnownCost < 0 ||
          (!entries.some(({ line }) => line.variantId) && product.quantity <= 0 && product.stockValue !== 0)) {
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
    const saleLineResults: Array<{ index: number; line: SaleLine; carryingValueImpact: number }> = []
    for (const entry of grossLines) {
      const { product, lines, quantity } = entry
      const productVariants = await db.productVariants.where('productId').equals(product.id).filter((variant) => !variant.archived).toArray()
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
        let aggregateCarryingValueRemoved = 0
        for (const [variantId, variantLines] of byVariant) {
          const variant = await db.productVariants.get(variantId)
          if (!variant || variant.storeId !== input.storeId || variant.productId !== product.id || variant.archived) {
            throw new Error('متغير المنتج غير موجود أو غير نشط')
          }
          if (!Number.isSafeInteger(variant.quantity) || !Number.isSafeInteger(variant.stockValue) ||
              variant.stockValue < 0 || (variant.quantity <= 0 && variant.stockValue !== 0) ||
              !Number.isSafeInteger(variant.unitCost) || variant.unitCost < 0) {
            throw new Error('بيانات مخزون المتغير غير صالحة')
          }
          const variantQuantity = variantLines.reduce((sum, item) => sum + item.stockQuantity, 0)
          if (!Number.isSafeInteger(variantQuantity)) throw new Error('كمية المتغير تتجاوز الحد المسموح')
          if (store.preventNegativeStock && variantQuantity > variant.quantity) {
            throw new Error(`لا يمكن بيع كمية تتجاوز مخزون الخيار ${[variant.size, variant.color, variant.model].filter(Boolean).join(' / ')}`)
          }
          const variantValueBefore = variant.stockValue
          const variantCostKnown = variant.stockValue > 0 || variant.unitCost > 0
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
          aggregateCarryingValueRemoved += variantValueBefore - variant.stockValue
          let remainingCarrying = variantValueBefore - variant.stockValue
          let remainingPhysical = variant.quantity + variantQuantity
          let remainingCost = totalVariantCost
          let remainingQuantity = variantQuantity
          for (const item of variantLines) {
            const lineCost = allocateStockCost(remainingCost, remainingQuantity, item.stockQuantity)
            const variantLabelSnapshot = variantSnapshotLabel(variant)
            remainingPhysical -= item.stockQuantity
            const removed = remainingPhysical <= 0 ? remainingCarrying : Math.min(remainingCarrying, lineCost)
            remainingCarrying -= removed
            saleLineResults.push({
              index: item.index,
              carryingValueImpact: -removed,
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
                costKnown: variantCostKnown,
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
        product.stockValue = Math.max(0, product.stockValue - aggregateCarryingValueRemoved)
        product.updatedAt = new Date().toISOString()
        await db.products.put(product)
        continue
      }
      const resultingQuantity = product.quantity - quantity
      if (!Number.isSafeInteger(resultingQuantity)) throw new Error('كمية المخزون بعد البيع تتجاوز الحد المسموح')
      if (store.preventNegativeStock && resultingQuantity < 0) throw new Error(`لا يمكن بيع ${product.name} بكمية تتجاوز المخزون`)

      const productValueBefore = product.stockValue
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

      let remainingCarrying = productValueBefore - product.stockValue
      let remainingPhysical = product.quantity + quantity
      let remainingCost = totalCost
      let remainingQuantity = quantity
      for (const entryLine of lines) {
        const lineCost = allocateStockCost(remainingCost, remainingQuantity, entryLine.stockQuantity)
        const gross = entryLine.line.unitPrice * entryLine.line.quantity
        remainingPhysical -= entryLine.stockQuantity
        const removed = remainingPhysical <= 0 ? remainingCarrying : Math.min(remainingCarrying, lineCost)
        remainingCarrying -= removed
        saleLineResults.push({
          index: entryLine.index,
          carryingValueImpact: -removed,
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
    for (const { line, carryingValueImpact } of saleLineResults) {
      await db.stockMovements.put({
        id: crypto.randomUUID(), storeId: input.storeId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        dateKey, productId: line.productId, variantId: line.variantId, type: 'sale', quantityChange: -line.quantity, costImpact: -line.cost, carryingValueImpact, referenceId: sale.id, sourceLineId: line.lineId,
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
      await assertPartyLedgerMatches(input.storeId, 'customer', customer.id)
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
  const originalReference=input.importReference?.trim()
  const normalizedReference=originalReference?normalizeSupplierInvoiceReference(originalReference):undefined
  if(input.importReference!==undefined&&(!input.supplierId||!normalizedReference||!originalReference||originalReference.length>100))throw new Error('رقم فاتورة المورد غير صالح')
  const operationDate = input.dateKey ?? adenDateKey()
  if (input.lines.length === 0) throw new Error('يجب إضافة صنف واحد على الأقل')
  if (!Number.isSafeInteger(input.cashPaid) || !Number.isSafeInteger(input.creditPaid) || input.cashPaid < 0 || input.creditPaid < 0) {
    throw new Error('قيمة الدفع يجب أن تكون أعداداً صحيحة غير سالبة')
  }
  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new Error('كمية الشراء يجب أن تكون عدداً صحيحاً موجباً')
    if (!Number.isSafeInteger(line.unitCost) || line.unitCost < 0) throw new Error('تكلفة الشراء غير صحيحة')
    if (line.lineTotal !== undefined && (!Number.isSafeInteger(line.lineTotal) || line.lineTotal < 0)) throw new Error('إجمالي سطر الشراء غير صحيح')
  }

  return db.transaction('rw', [db.dayCloses, db.operations, db.products, db.productVariants, db.stores, db.purchases, db.suppliers, db.debts, db.cashAccounts, db.cashMovements, db.stockMovements, db.syncOutbox], async () => {
    const existingOperation = await db.operations.where('[storeId+idempotencyKey]').equals([input.storeId, input.idempotencyKey]).first()
    if (existingOperation) {
      const existing = await db.purchases.get(existingOperation.referenceId)
      if (existingOperation.operation !== 'purchase' || !existing) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة الشراء')
      const sameLines = existing.lines.length === input.lines.length && await Promise.all(existing.lines.map(async (stored, index) => {
        const requested = input.lines[index]
        const product = await db.products.get(requested.productId)
        const resolvedUnit = requested.unit ?? product?.unit
        const calculatedTotal = resolvedUnit === 'gram' ? calculatePerKilogramLineTotal(requested.quantity, requested.unitCost) : requested.quantity * requested.unitCost
        const requestedLineTotal = requested.lineTotal ?? calculatedTotal
        return Boolean(product) &&
          stored.productId === requested.productId &&
          stored.variantId === requested.variantId &&
          stored.enteredQuantity === requested.quantity &&
          stored.enteredUnit === (requested.unit ?? product!.unit) &&
          stored.unitCost === requested.unitCost &&
          stored.lineTotal === requestedLineTotal && requestedLineTotal === calculatedTotal
      })).then((matches) => matches.every(Boolean))
      if (!sameLines ||
          existing.supplierId !== input.supplierId ||
          (existing.supplierInvoiceReferenceNormalized??undefined)!==normalizedReference ||
          existing.cashPaid !== input.cashPaid ||
          existing.creditPaid !== input.creditPaid ||
          (input.dateKey !== undefined && existing.dateKey !== input.dateKey)) {
        throw new Error('مفتاح الشراء مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return existing
    }
    await assertDayOpen(input.storeId, operationDate)

    const dateKey = operationDate
    if(normalizedReference && await db.purchases.where('storeId').equals(input.storeId).filter(p=>p.supplierId===input.supplierId&&p.supplierInvoiceReferenceNormalized===normalizedReference).first())throw new Error('رقم فاتورة المورد مسجل بالفعل')
    const lineTotals = await Promise.all(input.lines.map(async (line) => {
      const product = await db.products.get(line.productId)
      if (!product) throw new Error('صنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      const unit = line.unit ?? product.unit
      const total = unit === 'gram' ? calculatePerKilogramLineTotal(line.quantity, line.unitCost) : line.quantity * line.unitCost
      if (!Number.isSafeInteger(total) || (line.lineTotal !== undefined && line.lineTotal !== total)) throw new Error('إجمالي سطر الشراء غير صحيح')
      return total
    }))
    const total = lineTotals.reduce((sum, amount) => sum + amount, 0)
    if (lineTotals.some((amount) => !Number.isSafeInteger(amount)) || !Number.isSafeInteger(total)) throw new Error('إجمالي فاتورة الشراء يتجاوز الحد المالي المسموح')
    const paidTotal = input.cashPaid + input.creditPaid
    if (!Number.isSafeInteger(paidTotal) || paidTotal !== total) throw new Error('يجب توزيع قيمة فاتورة الشراء بالكامل')
    if (input.creditPaid > 0 && !input.supplierId) throw new Error('الشراء الآجل يحتاج إلى مورد')
    if (input.supplierId) {
      const supplier = await db.suppliers.get(input.supplierId)
      if (!supplier) throw new Error('المورد غير موجود')
      if (supplier.storeId !== input.storeId) throw new Error('المورد لا ينتمي لهذا المحل')
      if (input.creditPaid > 0) {
        if (!Number.isSafeInteger(supplier.balance) || supplier.balance < 0) throw new Error('رصيد المورد غير صالح')
        if (!Number.isSafeInteger(supplier.balance + input.creditPaid)) throw new Error('رصيد المورد يتجاوز الحد الحسابي الآمن')
        const debts = await db.debts.where('storeId').equals(input.storeId)
          .filter(debt => debt.partyType === 'supplier' && debt.partyId === supplier.id).toArray()
        if (debts.some(debt => !Number.isSafeInteger(debt.remainingAmount) || debt.remainingAmount < 0 || debt.settled !== (debt.remainingAmount === 0))) throw new Error('سجلات دين المورد غير صالحة')
        const outstanding = sumSafeIntegers(debts.map(debt => debt.remainingAmount))
        if (supplier.balance !== outstanding) throw new Error('رصيد المورد لا يطابق إجمالي الدين المستحق؛ أوقفنا الشراء الآجل لحماية الحسابات')
      }
    }

    const persistedLines: PurchaseLine[] = []
    const purchaseCarryingChanges: number[] = []
    for (let index = 0; index < input.lines.length; index += 1) {
      const line = input.lines[index]
      const lineTotal = lineTotals[index]
      const product = await db.products.get(line.productId)
      if (!product) throw new Error('صنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      if (product.archived) throw new Error('لا يمكن شراء صنف مؤرشف')
      const productVariants = await db.productVariants.where('productId').equals(product.id).filter((variant) => !variant.archived).toArray()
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
      if (!Number.isSafeInteger(product.quantity) || !Number.isSafeInteger(product.stockValue) || product.stockValue < 0 || (!variant && product.quantity <= 0 && product.stockValue !== 0)) throw new Error('رصيد مخزون الصنف غير صالح أو لا تتطابق كميته مع قيمته')
      const priorCarryingValue = product.stockValue
      const nextQuantity = product.quantity + stockQuantity
      if (!Number.isSafeInteger(nextQuantity)) throw new Error('كمية المخزون تتجاوز الحد المسموح')
      if (variant) {
        if (!Number.isSafeInteger(variant.quantity) || !Number.isSafeInteger(variant.stockValue) ||
            variant.stockValue < 0 || !Number.isSafeInteger(variant.unitCost) || variant.unitCost < 0) {
          throw new Error('بيانات مخزون المتغير غير صالحة')
        }
        const nextVariantQuantity = variant.quantity + stockQuantity
        const nextVariantValue = restoredSimpleStockValue(variant.quantity, variant.stockValue, stockQuantity, lineTotal)
        const addedVariantValue = nextVariantValue - variant.stockValue
        if (!Number.isSafeInteger(nextVariantQuantity) || !Number.isSafeInteger(nextVariantValue)) {
          throw new Error('مخزون المتغير يتجاوز الحد المسموح')
        }
        variant.quantity = nextVariantQuantity
        variant.stockValue = nextVariantValue
        variant.unitCost = nextVariantQuantity > 0 ? Math.floor(nextVariantValue / nextVariantQuantity)
          : calculateLastKnownCost(line.unitCost, enteredUnit, product.unit, product.unitsPerCarton)
        variant.retailPrice = variant.retailPrice || product.retailPrice
        variant.wholesalePrice = variant.wholesalePrice || product.wholesalePrice
        variant.updatedAt = new Date().toISOString()
        await db.productVariants.put(variant)
        const nextParentValue = product.stockValue + addedVariantValue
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
      purchaseCarryingChanges.push(product.stockValue - priorCarryingValue)
      persistedLines.push({ lineId: uuid(), productId: line.productId, variantId: variant?.id, variantLabelSnapshot: variant ? variantSnapshotLabel(variant) : undefined, quantity: stockQuantity, enteredQuantity: line.quantity, enteredUnit, conversionFactorSnapshot: enteredUnit === 'carton' ? product.unitsPerCarton : undefined, unitCost: line.unitCost, lineTotal })
    }

    const purchase: Purchase = { ...base(input.storeId), dateKey, supplierId: input.supplierId, ...(originalReference?{supplierInvoiceReference:originalReference,supplierInvoiceReferenceNormalized:normalizedReference}:{}), lines: persistedLines, total, cashPaid: input.cashPaid, creditPaid: input.creditPaid, status: 'confirmed', idempotencyKey: input.idempotencyKey }
    await db.purchases.put(purchase)
    for (const [index, line] of persistedLines.entries()) {
      await db.stockMovements.put({ ...base(input.storeId), dateKey, productId: line.productId, variantId: line.variantId, type: 'purchase', quantityChange: line.quantity, costImpact: line.lineTotal, carryingValueImpact: purchaseCarryingChanges[index], referenceId: purchase.id, sourceLineId: line.lineId })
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
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('مبلغ السحب يجب أن يكون عدداً موجباً')
  return db.transaction('rw', [db.operations, db.cashAccounts, db.cashMovements, db.dayCloses, db.stores, db.syncOutbox], async () => {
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
          (existing.allowNegativeCash ?? false) !== (input.allowNegativeCash === true) ||
          previous.description !== (input.note || 'سحب شخصي') ||
          previous.dateKey !== (input.dateKey ?? existing.dateKey)) {
        throw new Error('مفتاح السحب مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return
    }
    const dateKey = input.dateKey ?? adenDateKey()
    await assertDayOpen(input.storeId, dateKey)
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
    const operationLog: OperationLog = { ...base(input.storeId), dateKey, operation: 'withdrawal', idempotencyKey: input.idempotencyKey, allowNegativeCash: input.allowNegativeCash === true, referenceId: movement.id }
    await db.operations.put(operationLog)
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'cash.withdrawal_created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, movement, cashAccount: cash, allowNegativeCash: input.allowNegativeCash ?? false, operation: operationLog } })
  })
}

export async function createExpense(input: ExpenseInput): Promise<Expense> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('المبلغ المصروف يجب أن يكون عدداً موجباً')
  return db.transaction('rw', [db.operations, db.expenses, db.cashAccounts, db.cashMovements, db.dayCloses, db.stores, db.syncOutbox], async () => {
    const existingOperation = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([input.storeId, input.idempotencyKey])
      .first()
    if (existingOperation) {
      const existing = await db.expenses.get(existingOperation.referenceId)
      if (existingOperation.operation !== 'expense' || !existing) throw new Error('مفتاح العملية مستخدم لنوع عملية مختلف أو تعذر استعادة المصروف')
      if (existing.amount !== input.amount ||
          (existingOperation.allowNegativeCash ?? false) !== (input.allowNegativeCash === true) ||
          existing.category !== input.category ||
          (existing.note ?? '') !== (input.note ?? '') ||
          (input.dateKey !== undefined && existing.dateKey !== input.dateKey)) {
        throw new Error('مفتاح المصروف مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
      }
      return existing
    }
    const dateKey = input.dateKey ?? adenDateKey()
    await assertDayOpen(input.storeId, dateKey)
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
    const operationLog: OperationLog = { ...base(input.storeId), dateKey, operation: 'expense', idempotencyKey: input.idempotencyKey, allowNegativeCash: input.allowNegativeCash === true, referenceId: expense.id }
    await db.operations.put(operationLog)
    const cashMovements = await db.cashMovements.where('referenceId').equals(expense.id).toArray()
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'expense.created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, expense, cashMovements, cashAccount: await db.cashAccounts.where('storeId').equals(input.storeId).first(), allowNegativeCash: input.allowNegativeCash === true, operation: operationLog } })
    return expense
  })
}

export async function createPayment(input: PaymentInput): Promise<Payment> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('مبلغ التسديد يجب أن يكون عدداً موجباً')
  const channel = input.channel?.trim() || undefined
  const note = input.note?.trim() || undefined

  return db.transaction('rw', [
    db.operations, db.debts, db.customers, db.suppliers,
    db.cashAccounts, db.cashMovements, db.payments, db.paymentAllocations, db.dayCloses, db.stores, db.syncOutbox,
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
          (existingOperation.allowNegativeCash ?? false) !== (input.partyType === 'supplier' && input.allowNegativeCash === true) ||
          (input.dateKey !== undefined && existingPayment.dateKey !== input.dateKey) ||
          (existingPayment.channel ?? '') !== (channel ?? '') ||
          (existingPayment.note ?? '') !== (note ?? '')) {
        throw new Error('مفتاح التسديد مستخدم لعملية مختلفة')
      }
      return existingPayment
    }

    const operationDate = input.dateKey ?? adenDateKey()
    await assertDayOpen(input.storeId, operationDate)
    if (input.partyType === 'customer') {
      const customer = await db.customers.get(input.partyId)
      if (!customer) throw new Error('العميل غير موجود')
      if (customer.storeId !== input.storeId) throw new Error('الحساب لا ينتمي لهذا المحل')
    } else {
      const supplier = await db.suppliers.get(input.partyId)
      if (!supplier) throw new Error('المورد غير موجود')
      if (supplier.storeId !== input.storeId) throw new Error('الحساب لا ينتمي لهذا المحل')
    }

    const dateKey = operationDate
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
    const eligibleDebts = debts.filter(debt => debt.dateKey <= dateKey)
    const eligibleOutstanding = eligibleDebts.reduce((sum,debt) => sum + debt.remainingAmount,0)
    if (input.amount > eligibleOutstanding) throw new Error('مبلغ التسديد يتجاوز الديون المستحقة حتى تاريخ التسديد')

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
      channel,
      note,
      idempotencyKey: input.idempotencyKey,
    }
    await db.payments.put(payment)

    let remaining = input.amount
    let allocationOrder = 0
    for (const debt of eligibleDebts) {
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
    const operationLog: OperationLog = { ...base(input.storeId), dateKey, operation: input.partyType === 'customer' ? 'customer_payment' : 'supplier_payment', idempotencyKey: input.idempotencyKey, allowNegativeCash: input.partyType === 'supplier' && input.allowNegativeCash === true, referenceId: payment.id }
    await db.operations.put(operationLog)
    const allocations = await db.paymentAllocations.where('paymentId').equals(payment.id).toArray()
    const relatedDebts = await db.debts.where('storeId').equals(input.storeId).filter((debt) => allocations.some((allocation) => allocation.debtId === debt.id)).toArray()
    const cashMovements = await db.cashMovements.where('referenceId').equals(payment.id).toArray()
    const party = input.partyType === 'customer' ? await db.customers.get(input.partyId) : await db.suppliers.get(input.partyId)
    const cashAccount = await db.cashAccounts.where('storeId').equals(input.storeId).first()
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'payment.created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, payment, party, allocations, debts: relatedDebts, cashMovements, cashAccount, allowNegativeCash: input.partyType === 'supplier' && input.allowNegativeCash === true, operation: operationLog } })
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
  const operationDate = input.dateKey ?? adenDateKey()
  if (input.refundMode !== 'cash' && input.refundMode !== 'credit') {
    throw new Error('طريقة رد مبلغ المرتجع غير صالحة')
  }
  return db.transaction('rw', [db.dayCloses, db.operations, db.saleReturns, db.sales, db.products, db.productVariants, db.debts, db.customers, db.cashAccounts, db.cashMovements, db.audits, db.stockMovements, db.stores, db.syncOutbox], async () => {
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
        if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || !restored.lines.some((storedLine) => storedLine.productId === line.productId && (!line.saleLineId || storedLine.saleLineId === line.saleLineId))) {
          throw new Error('مفتاح مرتجع البيع مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
        }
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
    await assertDayOpen(input.storeId, operationDate)

    const sale = await db.sales.get(input.saleId)
    if (!sale) throw new Error('الفاتورة غير موجودة')
    if (sale.storeId !== input.storeId) throw new Error('الفاتورة لا تنتمي لهذا المحل')
    if (sale.status !== 'confirmed') throw new Error('لا يمكن إرجاع فاتورة ملغاة')
    if (operationDate < sale.dateKey) throw new Error('تاريخ المرتجع يسبق تاريخ الفاتورة الأصلية')
    if (sale.customerId) await assertPartyLedgerMatches(input.storeId, 'customer', sale.customerId)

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
      if (previous && previous.productId !== item.productId) throw new Error('مرجع سطر المرتجع غير مطابق للصنف')
      const combinedQuantity = (previous?.quantity ?? 0) + item.quantity
      if (!Number.isSafeInteger(combinedQuantity)) throw new Error('إجمالي كمية المرتجع أكبر من الحد المسموح')
      requestedByLine.set(key, { productId: item.productId, saleLineId: item.saleLineId, quantity: combinedQuantity })
    }

    const dateKey = operationDate
    const returnedLines: SaleReturn['lines'] = []
    const returnCarryingChanges: number[] = []
    const reactivatedProductIds = new Set<EntityId>()
    const reactivatedVariantIds = new Set<EntityId>()
    let totalAmount = 0
    let totalCost = 0

    const processedSourceLines = new Set<string>()
    for (const [lineKey, request] of requestedByLine) {
      const candidates = sale.lines.filter((line) => line.productId === request.productId &&
        (request.saleLineId ? line.lineId === request.saleLineId : true))
      if (candidates.length === 0) throw new Error('سطر الصنف غير موجود في فاتورة البيع')
      if (candidates.length > 1) throw new Error('الصنف مكرر في الفاتورة؛ اختر سطر الفاتورة المحدد قبل تنفيذ المرتجع')
      const sourceLine = candidates[0]
      if (request.saleLineId && sourceLine.lineId !== request.saleLineId) throw new Error('مرجع سطر فاتورة البيع غير مطابق')
      const quantity = request.quantity
      const sourceLineKey = sourceLine.lineId ?? lineKey
      if (processedSourceLines.has(sourceLineKey)) throw new Error('لا يمكن تكرار سطر الفاتورة بمراجع مختلفة في المرتجع نفسه')
      processedSourceLines.add(sourceLineKey)
      const previous = returnedByLine.get(sourceLineKey) ?? { quantity: 0, amount: 0, cost: 0 }
      const cumulativeQuantity = previous.quantity + quantity
      if (!Number.isSafeInteger(cumulativeQuantity) || cumulativeQuantity > sourceLine.quantity) {
        throw new Error('كمية المرتجع تتجاوز الكمية المباعة في هذا السطر')
      }
      const cumulativeAmount = floorProportionalAmount(sourceLine.lineTotal, cumulativeQuantity, sourceLine.quantity)
      const cumulativeCost = floorProportionalAmount(sourceLine.cost, cumulativeQuantity, sourceLine.quantity)
      const amount = cumulativeAmount - previous.amount
      const cost = cumulativeCost - previous.cost
      if (amount < 0 || cost < 0) throw new Error('توزيع قيمة المرتجع غير صالح')
      totalAmount += amount
      totalCost += cost
      if (!Number.isSafeInteger(totalAmount) || !Number.isSafeInteger(totalCost)) throw new Error('إجمالي المرتجع أكبر من الحد المسموح')
      returnedLines.push({ saleLineId: sourceLine.lineId, productId: request.productId, variantId: sourceLine.variantId, quantity, amount, cost })

      const product = await db.products.get(request.productId)
      if (!product) throw new Error('الصنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      if (!Number.isSafeInteger(product.quantity) ||
          !Number.isSafeInteger(product.stockValue) || product.stockValue < 0 ||
          (!sourceLine.variantId && product.quantity <= 0 && product.stockValue !== 0)) {
        throw new Error('قيمة أو كمية المخزون غير صالحة لتنفيذ مرتجع البيع')
      }
      if (!Number.isSafeInteger(product.quantity + quantity) ||
          !Number.isSafeInteger(product.stockValue + cost)) {
        throw new Error('تحديث المخزون يتجاوز الحد المسموح')
      }
      const priorCarryingValue = product.stockValue
      if (sourceLine.variantId) {
        const variant = await db.productVariants.get(sourceLine.variantId)
        if (!variant || variant.storeId !== input.storeId || variant.productId !== product.id) {
          throw new Error('متغير سطر البيع الأصلي غير موجود؛ تعذر إرجاع الكمية بأمان')
        }
        if (!Number.isSafeInteger(variant.quantity + quantity) || !Number.isSafeInteger(variant.stockValue + cost)) {
          throw new Error('رصيد المتغير بعد المرتجع يتجاوز الحد المسموح')
        }
        const nextValue = restoredSimpleStockValue(variant.quantity, variant.stockValue, quantity, cost)
        product.stockValue += nextValue - variant.stockValue
        variant.quantity += quantity
        variant.stockValue = nextValue
        variant.unitCost = variant.quantity > 0 ? Math.floor(variant.stockValue / variant.quantity) : variant.unitCost
        variant.updatedAt = new Date().toISOString()
        if (variant.archived) { variant.archived = false; reactivatedVariantIds.add(variant.id) }
        await db.productVariants.put(variant)
      }
      if (!sourceLine.variantId) product.stockValue = restoredSimpleStockValue(product.quantity, product.stockValue, quantity, cost)
      product.quantity += quantity
      product.updatedAt = new Date().toISOString()
      if (product.archived) { product.archived = false; reactivatedProductIds.add(product.id) }
      await db.products.put(product)
      const variant = sourceLine.variantId ? await db.productVariants.get(sourceLine.variantId) : undefined
      returnCarryingChanges.push(product.stockValue - priorCarryingValue)
      returnedLines[returnedLines.length - 1].variantId = sourceLine.variantId
      returnedLines[returnedLines.length - 1].categorySnapshot = sourceLine.categorySnapshot ?? product.category?.trim() ?? 'غير مصنف'
      returnedLines[returnedLines.length - 1].variantLabelSnapshot = sourceLine.variantLabelSnapshot ?? (variant ? variantSnapshotLabel(variant) : undefined)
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
    for (const [index, line] of returnedLines.entries()) {
      await db.stockMovements.put({
        ...base(input.storeId),
        dateKey,
        productId: line.productId,
        variantId: line.variantId,
        type: 'sale_return',
        sourceLineId: line.saleLineId,
        quantityChange: line.quantity,
        costImpact: line.cost,
        carryingValueImpact: returnCarryingChanges[index],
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
    await enqueueReactivatedStockEntities(input.storeId, saleReturn.id, input.idempotencyKey, reactivatedProductIds, reactivatedVariantIds)
    return saleReturn
  })
}

// The server rejects a return when an adjustment may have consumed the original lot.
// Local records do not yet identify exact lot allocations; fail closed consistently.
async function assertPurchaseLotNotAdjusted(storeId: EntityId, purchaseDate: string, productId: EntityId, variantId?: EntityId, matchVariant = false): Promise<void> {
  const matches = (item: { productId: EntityId; variantId?: EntityId; dateKey: string }) =>
    item.productId === productId && item.dateKey >= purchaseDate &&
    (!matchVariant || (item.variantId ?? null) === (variantId ?? null))
  const damage = await db.damages.where('storeId').equals(storeId).filter(matches).first()
  const count = await db.stockCounts.where('storeId').equals(storeId).filter(item => matches(item) && item.difference < 0).first()
  if (damage || count) throw new Error('لا يمكن عكس توريد بعد تلف أو جرد بالنقص دون تحديد الدفعة الأصلية؛ راجع المخزون')
}

export async function createPurchaseReturn(input: PurchaseReturnInput): Promise<PurchaseReturn> {
  const operationDate = input.dateKey ?? adenDateKey()
  return db.transaction('rw', [db.dayCloses, db.operations, db.purchaseReturns, db.purchases, db.products, db.productVariants, db.debts, db.suppliers, db.cashAccounts, db.cashMovements, db.audits, db.stockMovements, db.damages, db.stockCounts, db.stores, db.syncOutbox], async () => {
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
        if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || !restored.lines.some((storedLine) => storedLine.productId === line.productId && (!line.purchaseLineId || storedLine.purchaseLineId === line.purchaseLineId))) {
          throw new Error('مفتاح مرتجع الشراء مستخدم لطلب مختلف؛ أنشئ مفتاحاً جديداً')
        }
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
    await assertDayOpen(input.storeId, operationDate)

    const purchase = await db.purchases.get(input.purchaseId)
    if (!purchase) throw new Error('فاتورة الشراء غير موجودة')
    if (purchase.storeId !== input.storeId) throw new Error('فاتورة الشراء لا تنتمي لهذا المحل')
    if (purchase.status !== 'confirmed') throw new Error('لا يمكن إرجاع فاتورة شراء ملغاة')
    if (operationDate < purchase.dateKey) throw new Error('تاريخ المرتجع يسبق تاريخ الفاتورة الأصلية')
    if (purchase.supplierId) await assertPartyLedgerMatches(input.storeId, 'supplier', purchase.supplierId)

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
      if (previous && previous.productId !== item.productId) throw new Error('مرجع سطر المرتجع غير مطابق للصنف')
      const combinedQuantity = (previous?.quantity ?? 0) + item.quantity
      if (!Number.isSafeInteger(combinedQuantity)) throw new Error('إجمالي كمية المرتجع أكبر من الحد المسموح')
      requestedByLine.set(key, { productId: item.productId, purchaseLineId: item.purchaseLineId, quantity: combinedQuantity })
    }

    const dateKey = operationDate
    const resultLines: PurchaseReturn['lines'] = []
    const stockCostRemoved = new Map<string, number>()
    let totalAmount = 0
    const processedSourceLines = new Set<string>()
    for (const [lineKey, request] of requestedByLine) {
      const candidates = purchase.lines.filter((line) => line.productId === request.productId &&
        (request.purchaseLineId ? line.lineId === request.purchaseLineId : true))
      if (candidates.length === 0) throw new Error('سطر الصنف غير موجود في فاتورة الشراء')
      if (candidates.length > 1) throw new Error('الصنف مكرر في فاتورة الشراء؛ اختر سطر الفاتورة المحدد')
      const sourceLine = candidates[0]
      if (request.purchaseLineId && sourceLine.lineId !== request.purchaseLineId) throw new Error('مرجع سطر فاتورة الشراء غير مطابق')
      await assertPurchaseLotNotAdjusted(input.storeId, purchase.dateKey, sourceLine.productId)
      const quantity = request.quantity
      const sourceLineKey = sourceLine.lineId ?? lineKey
      if (processedSourceLines.has(sourceLineKey)) throw new Error('لا يمكن تكرار سطر الفاتورة بمراجع مختلفة في المرتجع نفسه')
      processedSourceLines.add(sourceLineKey)
      const previous = returnedByLine.get(sourceLineKey) ?? { quantity: 0, amount: 0 }
      const cumulativeQuantity = previous.quantity + quantity
      if (!Number.isSafeInteger(cumulativeQuantity) || cumulativeQuantity > sourceLine.quantity) {
        throw new Error('كمية المرتجع تتجاوز الكمية المشتراة في هذا السطر')
      }
      const cumulativeAmount = floorProportionalAmount(sourceLine.lineTotal, cumulativeQuantity, sourceLine.quantity)
      const amount = cumulativeAmount - previous.amount
      if (amount < 0) throw new Error('توزيع قيمة مرتجع الشراء غير صالح')
      totalAmount += amount
      if (!Number.isSafeInteger(totalAmount)) throw new Error('إجمالي المرتجع أكبر من الحد المسموح')
      resultLines.push({ purchaseLineId: sourceLine.lineId, productId: request.productId, quantity, amount })

      const product = await db.products.get(request.productId)
      if (!product) throw new Error('الصنف غير موجود')
      if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
      if (!Number.isSafeInteger(product.quantity) || (!sourceLine.variantId && product.quantity <= 0) ||
          !Number.isSafeInteger(product.stockValue) || product.stockValue < 0) {
        throw new Error('قيمة أو كمية المخزون غير صالحة لتنفيذ مرتجع الشراء')
      }
      if (!sourceLine.variantId && product.quantity < quantity) throw new Error('كمية المرتجع تتجاوز المخزون الحالي')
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
      product.stockValue = !variant && product.quantity === 0 ? 0 : product.stockValue - costRemoved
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
        sourceLineId: line.purchaseLineId,
        quantityChange: -line.quantity,
        costImpact: -removedCost,
        carryingValueImpact: -removedCost,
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

export async function recordDamage(input: DamageInput): Promise<DamageRecord> {
  const operationDate = input.dateKey ?? adenDateKey()
  return db.transaction('rw', [db.dayCloses, db.operations, db.damages, db.products, db.productVariants, db.stores, db.audits, db.stockMovements, db.syncOutbox], async () => {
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
    await assertDayOpen(input.storeId, operationDate)
    if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) throw new Error('كمية التلف يجب أن تكون عدداً صحيحاً موجباً')

    const store = await db.stores.get(input.storeId)
    if (!store) throw new Error('المحل غير موجود')
    const product = await db.products.get(input.productId)
    if (!product) throw new Error('الصنف غير موجود')
    if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
    if (product.archived) throw new Error('لا يمكن تسجيل تلف لصنف مؤرشف')
    const variants = await db.productVariants.where('productId').equals(product.id).filter((variant) => !variant.archived).toArray()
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
    const carryingValueRemoved = Math.min(stockValue, knownCost)
    if (variant) {
      variant.quantity = subtractSafeIntegers(variant.quantity, input.quantity, 'كمية مخزون الخيار تتجاوز الحد الحسابي الآمن')
      variant.stockValue = Math.max(0, variant.stockValue - carryingValueRemoved)
      if (variant.quantity <= 0) variant.stockValue = 0
      variant.updatedAt = new Date().toISOString()
      await db.productVariants.put(variant)
    }
    product.quantity = resultingQuantity
    product.stockValue = Math.max(0, product.stockValue - carryingValueRemoved)
    if (!variant && product.quantity <= 0) product.stockValue = 0
    product.updatedAt = new Date().toISOString()
    await db.products.put(product)

    const dateKey = operationDate
    const damage: DamageRecord = {
      ...base(input.storeId),
      dateKey,
      productId: product.id,
      variantId: variant?.id,
      quantity: input.quantity,
      cost,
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
      carryingValueImpact: -carryingValueRemoved,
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
  const operationDate = input.dateKey ?? adenDateKey()
  if (!Number.isSafeInteger(input.actualQuantity) || input.actualQuantity < 0) {
    throw new Error('الكمية الفعلية يجب أن تكون عدداً صحيحاً غير سالب')
  }

  return db.transaction('rw', [
    db.dayCloses, db.operations, db.stockCounts, db.products, db.productVariants, db.stores, db.audits, db.stockMovements, db.syncOutbox,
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
    await assertDayOpen(input.storeId, operationDate)

    const store = await db.stores.get(input.storeId)
    if (!store) throw new Error('المحل غير موجود')
    const product = await db.products.get(input.productId)
    if (!product) throw new Error('الصنف غير موجود')
    if (product.storeId !== input.storeId) throw new Error('الصنف لا ينتمي لهذا المحل')
    if (product.archived) throw new Error('لا يمكن جرد صنف مؤرشف')
    const variants = await db.productVariants.where('productId').equals(product.id).filter((variant) => !variant.archived).toArray()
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
    const difference = subtractSafeIntegers(input.actualQuantity, systemQuantity, 'فرق كمية الجرد يتجاوز الحد الحسابي الآمن')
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
      product.quantity = sumSafeIntegers([product.quantity, difference], 'كمية المخزون تتجاوز الحد الحسابي الآمن')
      const parentValue = sumSafeIntegers([product.stockValue, costImpact], 'قيمة المخزون تتجاوز الحد الحسابي الآمن')
      if (parentValue < 0) throw new Error('قيمة مخزون المنتج لا تطابق الخيار')
      product.stockValue = parentValue
    } else {
      product.quantity = input.actualQuantity
      product.stockValue = nextStockValue
    }
    product.updatedAt = new Date().toISOString()
    await db.products.put(product)

    const dateKey = operationDate
    const count: StockCount = {
      ...base(input.storeId),
      dateKey,
      productId: product.id,
      variantId: variant?.id,
      systemQuantity,
      actualQuantity: input.actualQuantity,
      difference,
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
      carryingValueImpact: costImpact,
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
  const operationDate = dateKey ?? adenDateKey()
  return db.transaction('rw', [db.dayCloses, db.operations, db.sales, db.saleReturns, db.debts, db.products, db.productVariants, db.customers, db.cashAccounts, db.cashMovements, db.audits, db.stockMovements, db.stores, db.syncOutbox], async () => {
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
    await assertDayOpen(storeId, operationDate)
    const sale = await db.sales.get(saleId)
    if (!sale || sale.storeId !== storeId) throw new Error('الفاتورة غير موجودة')
    if (sale.status === 'cancelled') throw new Error('الفاتورة ملغاة مسبقاً؛ استخدم مفتاح العملية الأصلي لاستعادة نتيجة الإلغاء')
    if (operationDate < sale.dateKey) throw new Error('تاريخ الإلغاء يسبق تاريخ الفاتورة الأصلية')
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
      await assertPartyLedgerMatches(storeId, 'customer', customer.id)
    }

    const reactivatedProductIds = new Set<EntityId>()
    const reactivatedVariantIds = new Set<EntityId>()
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
      const priorCarryingValue = product.stockValue
      if (line.variantId) {
        const variant = await db.productVariants.get(line.variantId)
        if (!variant || variant.storeId !== storeId || variant.productId !== product.id) throw new Error('متغير فاتورة البيع غير موجود؛ تعذر الإلغاء بأمان')
        if (!Number.isSafeInteger(variant.quantity + line.quantity) || !Number.isSafeInteger(variant.stockValue + line.cost)) throw new Error('مخزون المتغير يتجاوز الحد الحسابي الآمن')
        const nextValue = restoredSimpleStockValue(variant.quantity, variant.stockValue, line.quantity, line.cost)
        product.stockValue += nextValue - variant.stockValue
        variant.quantity += line.quantity
        variant.stockValue = nextValue
        variant.unitCost = variant.quantity > 0 ? Math.floor(variant.stockValue / variant.quantity) : variant.unitCost
        variant.updatedAt = new Date().toISOString()
        if (variant.archived) { variant.archived = false; reactivatedVariantIds.add(variant.id) }
        await db.productVariants.put(variant)
      }
      if (!line.variantId) product.stockValue = restoredSimpleStockValue(product.quantity, product.stockValue, line.quantity, line.cost)
      product.quantity += line.quantity
      product.updatedAt = new Date().toISOString()
      if (product.archived) { product.archived = false; reactivatedProductIds.add(product.id) }
      await db.products.put(product)
      await db.stockMovements.put({
        ...base(storeId),
        dateKey: operationDate,
        productId: line.productId,
        variantId: line.variantId,
        type: 'sale_cancel',
        sourceLineId: line.lineId,
        quantityChange: line.quantity,
        costImpact: line.cost,
        carryingValueImpact: product.stockValue - priorCarryingValue,
        referenceId: sale.id,
      })
    }
    const resolvedDate = operationDate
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
    await enqueueReactivatedStockEntities(storeId, sale.id, idempotencyKey, reactivatedProductIds, reactivatedVariantIds)
    return sale
  })
}

async function assertPartyLedgerMatches(storeId: EntityId, partyType: 'customer' | 'supplier', partyId: EntityId): Promise<void> {
  const party = partyType === 'customer' ? await db.customers.get(partyId) : await db.suppliers.get(partyId)
  const label = partyType === 'customer' ? 'العميل' : 'المورد'
  const error = `رصيد ${label} لا يطابق الدين المسجل؛ راجع الحساب قبل المتابعة`
  if (!party || party.storeId !== storeId || !Number.isSafeInteger(party.balance) || party.balance < 0) throw new Error(error)
  const debts = await db.debts.where('storeId').equals(storeId)
    .filter(debt => debt.partyType === partyType && debt.partyId === partyId).toArray()
  if (debts.some(debt => !Number.isSafeInteger(debt.originalAmount) || debt.originalAmount < 0 ||
      !Number.isSafeInteger(debt.remainingAmount) || debt.remainingAmount < 0 ||
      debt.remainingAmount > debt.originalAmount || debt.settled !== (debt.remainingAmount === 0))) throw new Error(error)
  if (sumSafeIntegers(debts.map(debt => debt.remainingAmount)) !== party.balance) throw new Error(error)
}

function debtHasSettlement(_saleDebtMarker: unknown, debts: Debt[]): boolean {
  return debts.some((debt) => debt.remainingAmount !== debt.originalAmount)
}

export async function cancelPurchase(storeId: EntityId, purchaseId: EntityId, idempotencyKey: string, reason?: string, dateKey?: string): Promise<Purchase> {
  const operationDate = dateKey ?? adenDateKey()
  return db.transaction('rw', [db.dayCloses, db.operations, db.purchases, db.purchaseReturns, db.debts, db.products, db.productVariants, db.suppliers, db.cashAccounts, db.cashMovements, db.audits, db.stockMovements, db.damages, db.stockCounts, db.stores, db.syncOutbox], async () => {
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
    await assertDayOpen(storeId, operationDate)
    const purchase = await db.purchases.get(purchaseId)
    if (!purchase || purchase.storeId !== storeId) throw new Error('فاتورة الشراء غير موجودة')
    if (purchase.status === 'cancelled') throw new Error('فاتورة الشراء ملغاة مسبقاً؛ استخدم مفتاح العملية الأصلي لاستعادة نتيجة الإلغاء')
    if (operationDate < purchase.dateKey) throw new Error('تاريخ الإلغاء يسبق تاريخ الفاتورة الأصلية')
    const returns = await db.purchaseReturns.where('storeId').equals(storeId).filter((item) => item.purchaseId === purchase.id).count()
    if (returns > 0) throw new Error('لا يمكن إلغاء فاتورة لها مرتجعات')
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
      await assertPartyLedgerMatches(storeId, 'supplier', supplier.id)
    } else if (debts.length > 0) {
      throw new Error('توجد ديون مرتبطة بفاتورة نقدية؛ يلزم مراجعتها قبل الإلغاء')
    }

    for (const line of purchase.lines) {
      await assertPurchaseLotNotAdjusted(storeId, purchase.dateKey, line.productId, line.variantId, true)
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
      product.stockValue = !variant && product.quantity === 0 ? 0 : Math.max(0, product.stockValue - costToRemove)
      product.updatedAt = new Date().toISOString()
      await db.products.put(product)
      await db.stockMovements.put({
        ...base(storeId),
        dateKey: operationDate,
        productId: line.productId,
        variantId: line.variantId,
        type: 'purchase_cancel',
        sourceLineId: line.lineId,
        quantityChange: -line.quantity,
        costImpact: -costToRemove,
        carryingValueImpact: -costToRemove,
        referenceId: purchase.id,
      })
    }
    const resolvedDate = operationDate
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
