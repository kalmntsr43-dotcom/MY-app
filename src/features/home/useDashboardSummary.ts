import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { adenDateKey, previousAdenDayKey } from '../../domain/ledger'
import { useBusinessDay } from '../../components/useBusinessDay'
import { db } from '../../data/db'
import { buildStoreReport } from '../../domain/reports'
import type { Store } from '../../domain/types'
import { buildInventorySummary } from '../inventory/inventorySummary'

const dayLabel = new Intl.DateTimeFormat('ar-YE', {
  timeZone: 'Asia/Aden', weekday: 'long', day: 'numeric', month: 'long',
})

interface DashboardData {
  grossSales: number
  sales: number
  profit: number
  profitAvailable: boolean
  cash: number
  customerDebt: number
  supplierDebt: number
  productCount: number
  lowStock: number
  emptyStock: number
  topProduct: string
  dayClosed: boolean | null
  previousDayReconciled: boolean | null
}

const emptyData: DashboardData = {
  grossSales: 0, sales: 0, profit: 0, profitAvailable: false, cash: 0, customerDebt: 0, supplierDebt: 0,
  productCount: 0, lowStock: 0, emptyStock: 0, topProduct: '', dayClosed: null, previousDayReconciled: null,
}


interface ScopedSummary { scope:string; data:DashboardData; error:string; today:string }

// Scope the observed read model to shop, role, day and retry. Old results are never
// exposed while another scope is loading. Financial formulas remain in reports.ts.
export function useDashboardSummary(store: Pick<Store,'id'|'role'|'createdAt'>, canViewSummary:boolean) {
  const [result, setResult] = useState<ScopedSummary | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const dayKey = useBusinessDay()
  const previousDayKey = previousAdenDayKey(dayKey)
  const created = new Date(store.createdAt)
  const hasPreviousDay = Number.isFinite(created.getTime()) && adenDateKey(created) <= previousDayKey
  const scope = `${store.id}:${store.role}:${dayKey}:${reloadKey}`
  const current = result?.scope === scope ? result : null
  useEffect(() => {
    if (!canViewSummary) return
    let active = true
    const subscription = liveQuery(() => Promise.all([
      buildStoreReport(store.id, 'today', new Date(dayKey + 'T12:00:00+03:00')),
      db.dayCloses.where('[storeId+dateKey]').equals([store.id, dayKey]).first(),
      hasPreviousDay ? db.dayCloses.where('[storeId+dateKey]').equals([store.id, previousDayKey]).first() : Promise.resolve(undefined),
      db.transaction('r', [db.products, db.productVariants], async () => {
        const [products, variants] = await Promise.all([
          db.products.where('storeId').equals(store.id).filter((item) => !item.archived).toArray(),
          db.productVariants.where('storeId').equals(store.id).toArray(),
        ])
        const summary = buildInventorySummary(products, variants)
        return { productCount: products.length, lowStock: summary.lowStockProductCount, emptyStock: summary.outOfStockProductCount }
      }),
    ])).subscribe({ next: ([report, close, previousClose, inventory]) => {
      if (!active) return
      setResult({ scope, error:'', today:dayLabel.format(new Date(report.range.start + 'T12:00:00Z')), data:{
        grossSales: report.grossSales,
        sales: report.sales,
        profit: report.profit,
        profitAvailable: report.profitAvailable,
        cash: report.cashBalance,
        customerDebt: report.currentCustomerDebt,
        supplierDebt: report.currentSupplierDebt,
        productCount: inventory.productCount,
        lowStock: inventory.lowStock,
        emptyStock: inventory.emptyStock,
        topProduct: report.productQuantities[0]?.name ?? '',
        dayClosed: report.range.start === dayKey ? Boolean(close) : null,
        previousDayReconciled: hasPreviousDay ? Boolean(previousClose) : null,
      } })
    }, error: (caught: unknown) => {
      if (active) setResult({ scope, data:emptyData, today:dayLabel.format(new Date(dayKey + 'T12:00:00Z')), error:caught instanceof Error ? caught.message : 'تعذر تحميل ملخص المحل' })
    } })
    return () => { active = false; subscription.unsubscribe() }
  }, [store.id, canViewSummary, scope, dayKey, previousDayKey, hasPreviousDay])
  return { data:current?.data ?? emptyData, error:current?.error ?? '', loading:!current, today:current?.today ?? dayLabel.format(new Date(dayKey + 'T12:00:00Z')), retry:() => setReloadKey((value) => value + 1) }
}
