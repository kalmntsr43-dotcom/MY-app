import { db } from '../data/db'
import { adenDateKey } from './ledger'
import { recordStockCount as recordStockCountOperation } from './operations'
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
  idempotencyKey: string = crypto.randomUUID(),
  dateKey = adenDateKey(),
  variantId?: EntityId,
): Promise<StockCount> {
  return recordStockCountOperation({
    storeId,
    productId,
    variantId,
    actualQuantity,
    note,
    idempotencyKey,
    dateKey,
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
