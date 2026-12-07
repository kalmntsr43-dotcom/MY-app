import { db } from '../data/db'
import { adenDateKey } from './ledger'
import { allocateStockCost, calculatePerKilogramLineTotal } from './quantity'
import type { EntityId, StockCount, StockMovement } from './types'

export async function getStockMovements(storeId: EntityId, productId?: EntityId): Promise<StockMovement[]> {
  let query = db.stockMovements.where('storeId').equals(storeId)
  const movements = await query.toArray()
  return movements
    .filter((movement) => !productId || movement.productId === productId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function recordStockCount(
  storeId: EntityId,
  productId: EntityId,
  actualQuantity: number,
  note?: string,
  idempotencyKey = crypto.randomUUID(),
  dateKey = adenDateKey(),
): Promise<StockCount> {
  if (!Number.isSafeInteger(actualQuantity) || actualQuantity < 0) throw new Error('الكمية الفعلية يجب أن تكون عدداً صحيحاً موجباً')

  return db.transaction('rw', [db.operations, db.products, db.stockCounts, db.stockMovements], async () => {
    const existing = await db.operations
      .where('[storeId+idempotencyKey]')
      .equals([storeId, idempotencyKey])
      .first()
    if (existing) {
      const count = await db.stockCounts.get(existing.referenceId)
      if (!count) throw new Error('تعذر استعادة سجل الجرد')
      return count
    }

    const product = await db.products.get(productId)
    if (!product || product.storeId !== storeId) throw new Error('الصنف غير موجود')
    const difference = actualQuantity - product.quantity
    const timestamp = new Date().toISOString()
    const count: StockCount = {
      id: crypto.randomUUID(),
      storeId,
      createdAt: timestamp,
      updatedAt: timestamp,
      dateKey,
      productId,
      systemQuantity: product.quantity,
      actualQuantity,
      difference,
      note,
      idempotencyKey,
    }
    await db.stockCounts.put(count)

    if (difference !== 0) {
      let costImpact = 0
      if (difference > 0) {
        const costAdded = product.quantity < 0
          ? (product.unit === 'gram'
              ? calculatePerKilogramLineTotal(actualQuantity, product.lastKnownCost)
              : actualQuantity * product.lastKnownCost)
          : (product.unit === 'gram'
              ? calculatePerKilogramLineTotal(difference, product.lastKnownCost)
              : difference * (product.quantity > 0 ? Math.round(product.stockValue / product.quantity) : product.lastKnownCost))
        if (!Number.isSafeInteger(costAdded)) throw new Error('قيمة الجرد تتجاوز الحد المسموح')
        product.stockValue = product.quantity < 0 ? costAdded : product.stockValue + costAdded
        costImpact = costAdded
      } else {
        const removal = Math.min(Math.max(0, product.quantity), -difference)
        const costRemoved = product.quantity > 0
          ? allocateStockCost(product.stockValue, product.quantity, removal)
          : 0
        product.stockValue = Math.max(0, product.stockValue - costRemoved)
        costImpact = costRemoved
      }
      product.quantity = actualQuantity
      if (product.quantity === 0) product.stockValue = 0
      product.updatedAt = timestamp
      await db.products.put(product)
      await db.stockMovements.put({
        id: crypto.randomUUID(),
        storeId,
        createdAt: timestamp,
        updatedAt: timestamp,
        dateKey,
        productId,
        type: 'count',
        quantityChange: difference,
        costImpact,
        referenceId: count.id,
        note,
      })
      await db.operations.put({
        id: crypto.randomUUID(),
        storeId,
        createdAt: timestamp,
        updatedAt: timestamp,
        dateKey,
        operation: 'damage',
        idempotencyKey,
        referenceId: count.id,
      })
    }
    return count
  })
}

export async function recordStockMovement(
  storeId: EntityId,
  productId: EntityId,
  type: StockMovement['type'],
  quantityChange: number,
  costImpact: number,
  referenceId: EntityId,
  note?: string,
  dateKey = adenDateKey(),
): Promise<StockMovement> {
  const timestamp = new Date().toISOString()
  const movement: StockMovement = {
    id: crypto.randomUUID(),
    storeId,
    createdAt: timestamp,
    updatedAt: timestamp,
    dateKey,
    productId,
    type,
    quantityChange,
    costImpact,
    referenceId,
    note,
  }
  await db.stockMovements.put(movement)
  return movement
}
