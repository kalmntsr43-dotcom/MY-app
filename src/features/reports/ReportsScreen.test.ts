import { describe, expect, it } from 'vitest'
const files = import.meta.glob(['./ReportsScreen.tsx', './ReportTrendInspector.tsx', './useReportSnapshot.ts'], { eager: true, query: '?raw', import: 'default' })
const screen = files['./ReportsScreen.tsx'] as string
const inspector = files['./ReportTrendInspector.tsx'] as string
describe('report trend interaction', () => {
  it('keeps the financial summary and trend before advanced details', () => {
    const summary = screen.indexOf('<section id="report-financial-summary"')
    const chart = screen.indexOf('<section id="report-trends"')
    const advanced = screen.indexOf('{showAdvancedReports && (')
    expect(summary).toBeGreaterThan(0)
    expect(chart).toBeGreaterThan(summary)
    expect(advanced).toBeGreaterThan(chart)
  })
  it('uses the actual period report and keys selections to the request', () => {
    expect(screen).toContain('const trendPoints = report?.dailyTrend ?? []')
    expect(screen).toContain('trendSelection?.request === requestKey')
    expect(screen).toContain('onSelect={selectTrend}')
    expect(inspector).toContain('formatMoney(point.netSales)')
    expect(inspector).toContain('formatMoney(point.expenses)')
    expect(inspector).toContain("profitAvailable && point.profitAvailable ? formatMoney(point.profit) : 'غير متاح'")
  })
  it('offers touch, keyboard and button controls with bounded navigation', () => {
    expect(inspector).toContain('type="range"')
    expect(inspector).toContain('aria-label="اختر فترة الرسم"')
    expect(inspector).toContain('disabled={selectedIndex === 0}')
    expect(inspector).toContain('disabled={selectedIndex >= points.length - 1}')
  })
})

it('keeps the report read model scoped and delegates all amounts to the original domain', () => {
  const model=files['./useReportSnapshot.ts'] as string
  expect(screen).toContain('useReportSnapshot(store)')
  expect(model).toContain('loadState?.key === requestKey')
  expect(model).toContain('if (active)')
  expect(model).toContain('return () => { active = false }')
  expect(model).toContain('getPreviousReportRange(current.range)')
  expect(model).toContain("store.role === 'owner' || (store.syncStatus === 'linked' && store.role === 'manager')")
})
