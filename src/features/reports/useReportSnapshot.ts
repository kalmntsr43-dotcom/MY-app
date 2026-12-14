import { useEffect, useState } from 'react'
import { type buildStoreReport, readReportSnapshot, getReportRange, getPreviousReportRange, type ReportPeriod, type ReportRange } from '../../domain/reports'
import { adenDateKey } from '../../domain/ledger'
import { useBusinessDay } from '../../components/useBusinessDay'
import { loadEmployeeCloudBundle } from '../../data/employeeCloud'
import type { Store } from '../../domain/types'

// Scoped report read model: preserve the same domain calculations and payroll
// access checks. Superseded requests cannot publish into a different scope.
export function useReportSnapshot(store: Store) {
  const [period, setPeriod] = useState<ReportPeriod>('today')
  const [customRange, setCustomRange] = useState<ReportRange>(() => { const today = adenDateKey(); return { start: today, end: today } })
  type ReportSnapshot = Awaited<ReturnType<typeof buildStoreReport>>
  type ReportLoadState = {
    key: string
    report: ReportSnapshot | null
    previousReport: ReportSnapshot | null
    comparisonUnavailable: boolean
    error: string
  }
  const [loadState, setLoadState] = useState<ReportLoadState | null>(null)
  const [actionErrorState, setActionErrorState] = useState<{ key: string; message: string } | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [visibleTrend, setVisibleTrend] = useState({ sales: true, expenses: true, profit: false })
  const dayKey = useBusinessDay()
  const reportDay = period === 'custom' ? customRange.end : dayKey
  const customStart = customRange.start
  const customEnd = customRange.end
  const requestKey = JSON.stringify([store.id, store.role, store.syncStatus ?? '', store.activity, period, customStart, customEnd, refreshKey, reportDay])
  const currentLoad = loadState?.key === requestKey ? loadState : null
  const report = currentLoad?.report ?? null
  const previousReport = currentLoad?.previousReport ?? null
  const comparisonUnavailable = currentLoad?.comparisonUnavailable ?? false
  const loading = currentLoad === null
  const error = currentLoad?.error || (actionErrorState?.key === requestKey ? actionErrorState.message : '')
  const setError = (message: string) => setActionErrorState({ key: requestKey, message })

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const canReadPayroll = store.role === 'owner' || (store.syncStatus === 'linked' && store.role === 'manager')
        const payroll = !canReadPayroll ? undefined : store.syncStatus === 'linked'
          ? await loadEmployeeCloudBundle(store.id).then(bundle => ({ linked: bundle.ledgerEntries })).catch(() => undefined)
          : 'local' as const
        if (!active) return
        const range = getReportRange(
          period,
          period === 'custom' ? new Date() : new Date(reportDay + 'T12:00:00+03:00'),
          period === 'custom' ? { start: customStart, end: customEnd } : undefined,
        )
        const reportFor = await readReportSnapshot(store.id, payroll)
        if (!active) return
        const current = reportFor(range)
        // Release the main thread between large periods. No IndexedDB
        // transaction remains open, and a superseded view skips comparison.
        await new Promise(resolve => window.setTimeout(resolve, 0))
        if (!active) return
        let previous: ReportSnapshot | null = null
        let nextComparisonUnavailable = false
        try {
          const previousRange = getPreviousReportRange(current.range)
          previous = reportFor(previousRange)
        } catch {
          nextComparisonUnavailable = true
        }
        if (active) {
          if (!current.profitAvailable) {
            setVisibleTrend(value => value.profit ? { ...value, profit: false, sales: value.sales || !value.expenses } : value)
          }
          setLoadState({
            key: requestKey,
            report: current,
            previousReport: previous,
            comparisonUnavailable: nextComparisonUnavailable,
            error: '',
          })
        }
      } catch (caught: unknown) {
        if (active) {
          setLoadState({
            key: requestKey,
            report: null,
            previousReport: null,
            comparisonUnavailable: false,
            error: caught instanceof Error ? caught.message : 'تعذر إعداد التقرير',
          })
        }
      }
    }
    void load()
    return () => { active = false }
  }, [requestKey, store.id, store.role, store.syncStatus, store.activity, period, customStart, customEnd, refreshKey, reportDay])

  return { period, setPeriod, customRange, setCustomRange, report, previousReport, comparisonUnavailable, loading, error, setError, setRefreshKey, visibleTrend, setVisibleTrend, requestKey }
}
