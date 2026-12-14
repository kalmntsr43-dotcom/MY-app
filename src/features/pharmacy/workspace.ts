import { db } from '../../data/db'
import { pendingPharmacy, type Command, type Receipt, type Snapshot } from '../../data/pharmacyCloud'
import { getStoreProfitSnapshot } from '../../domain/operations'
import type { Product, Store } from '../../domain/types'
import { days, eligible, type Lot } from '../../domain/pharmacy'

export async function localData(store: Store, today: string) {
  const id = store.id
  const manager = store.role !== 'cashier'
  const [products, customers, suppliers, purchases, sales, returns, stats, closed, pending] =
    await Promise.all([
      db.products
        .where('storeId')
        .equals(id)
        .toArray().then(rows => rows.filter(p => !p.archived && p.attributes?.pharmacy === '1')),
      db.customers.where('storeId').equals(id).toArray(),
      manager ? db.suppliers.where('storeId').equals(id).toArray() : [],
      manager
        ? db.purchases
            .where('storeId')
            .equals(id)
            .filter((p) => p.status === 'confirmed')
            .reverse()
            .sortBy('createdAt')
        : [],
      db.sales
        .where('storeId')
        .equals(id)
        .filter((p) => p.status === 'confirmed')
        .reverse()
        .sortBy('createdAt'),
      manager ? db.saleReturns.where('storeId').equals(id).toArray() : [],
      manager ? getStoreProfitSnapshot(id, today) : null,
      db.dayCloses
        .where('storeId')
        .equals(id)
        .filter((d) => d.dateKey >= today)
        .first(),
      pendingPharmacy(store),
    ])
  return { products, customers, suppliers, purchases, sales, returns, stats, closed, pending }
}
export type Workspace = Awaited<ReturnType<typeof localData>> & {
  store: Store
  snapshot?: Snapshot
  ready: boolean
  busy: boolean
  today: string
  submit: (c: Command) => Promise<Receipt | undefined>
  update: (work: () => Promise<void>, message: string) => Promise<void>
  warn: (message: string) => void
}
export function title(p?: Product) {
  return [p?.name, p?.attributes?.strength, p?.attributes?.form].filter(Boolean).join(' · ')
}
export const statusNames = { active: 'متاحة', held: 'محجوزة', recalled: 'مسحوبة', damaged: 'تالفة' }
export function inventory(w: Pick<Workspace, 'products' | 'snapshot' | 'today'>) {
  const lots = w.snapshot?.lots || []
  const available = new Map<string, number>()
  for (const l of lots)
    if (eligible(l, w.today)) available.set(l.productId, (available.get(l.productId) || 0) + l.quantity)
  const low = w.products.filter(
    (p) => (w.snapshot ? (available.get(p.id) ?? 0) : p.quantity) <= p.reorderLevel,
  )
  const risk = lots.filter((l) => l.quantity > 0 && (l.status !== 'active' || days(l.expires, w.today) <= 90))
  return { lots, low, available, risk }
}
export const filters: Record<string, string> = {
  all: 'الكل',
  expired: 'منتهية',
  '30': 'حتى 30 يوماً',
  '60': 'حتى 60 يوماً',
  '90': 'حتى 90 يوماً',
  held: 'محجوزة',
  recalled: 'مسحوبة',
  low: 'النواقص',
}
export function filterLot(l: Lot, today: string, key: string) {
  const d = days(l.expires, today)
  if (key === 'all') return true
  if (!l.quantity) return false
  if (key === 'expired') return d <= 0
  if (['30', '60', '90'].includes(key)) return d > 0 && d <= Number(key)
  return l.status === key
}
