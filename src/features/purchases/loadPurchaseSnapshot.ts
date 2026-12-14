import { db } from '../../data/db'
import type { Product, Supplier, Purchase } from '../../domain/types'

interface Snapshot { products: Product[]; suppliers: Supplier[]; purchases: Purchase[] }
export const emptySnapshot: Snapshot = { products: [], suppliers: [], purchases: [] }

export async function loadPurchaseSnapshot(storeId: string): Promise<Snapshot> {
  const [nextProducts, nextSuppliers, nextPurchases] = await Promise.all([
    db.products.where('storeId').equals(storeId).toArray().then(rows => rows.filter(item => !item.archived)),
    db.suppliers.where('storeId').equals(storeId).toArray(),
    db.purchases.where('storeId').equals(storeId).reverse().sortBy('createdAt'),
  ])
  return { products: nextProducts, suppliers: nextSuppliers, purchases: nextPurchases }
}
