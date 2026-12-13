import { db } from '../../data/db'
import type { Sale, Purchase, Product, AuditRecord } from '../../domain/types'

interface Snapshot { sales: Sale[]; purchases: Purchase[]; products: Product[]; audits: AuditRecord[] }
export const emptySnapshot: Snapshot = { sales: [], purchases: [], products: [], audits: [] }

export async function loadReturnSnapshot(storeId: string): Promise<Snapshot> {
  const [nextSales, nextPurchases, nextProducts, nextAudits] = await db.transaction('r', [db.sales, db.purchases, db.products, db.audits], () => Promise.all([
    db.sales.where('storeId').equals(storeId).toArray(),
    db.purchases.where('storeId').equals(storeId).toArray(),
    db.products.where('storeId').equals(storeId).toArray(),
    db.audits.where('storeId').equals(storeId).reverse().sortBy('createdAt'),
  ]))
  return { sales: nextSales, purchases: nextPurchases, products: nextProducts, audits: nextAudits }
}
