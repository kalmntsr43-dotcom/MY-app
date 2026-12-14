import { db } from '../../data/db'
import { listProducts } from '../../domain/products'
import type { Product, ProductVariant } from '../../domain/types'

interface CatalogSnapshot { products: Product[]; overviewVariants: ProductVariant[] }
export const emptyCatalogSnapshot: CatalogSnapshot = { products: [], overviewVariants: [] }

export async function loadCatalogSnapshot(storeId: string, showArchived: boolean): Promise<CatalogSnapshot> {
  const [products, overviewVariants] = await Promise.all([
    listProducts(storeId, showArchived),
    db.productVariants.where('storeId').equals(storeId).toArray().then(rows => rows.filter(variant => !variant.archived)),
  ])
  return { products, overviewVariants }
}
