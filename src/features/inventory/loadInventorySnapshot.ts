import { db } from '../../data/db'
import { getStockMovements } from '../../domain/inventory'
import type { Product, ProductVariant, StockMovement } from '../../domain/types'

interface InventorySnapshot { products: Product[]; allVariants: ProductVariant[]; movements: StockMovement[] }
export const emptyInventorySnapshot: InventorySnapshot = { products: [], allVariants: [], movements: [] }

export async function loadInventorySnapshot(storeId: string, productId: string): Promise<InventorySnapshot> {
  const [products, allVariants, movements] = await Promise.all([
    db.products.where('storeId').equals(storeId).toArray().then(rows => rows.filter(item => !item.archived)),
    db.productVariants.where('storeId').equals(storeId).toArray(),
    getStockMovements(storeId, productId || undefined),
  ])
  return { products, allVariants, movements }
}
