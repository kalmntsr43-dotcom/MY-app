/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import navigation from './components/workspaceNavigation?raw'
import dashboardSummary from './features/home/useDashboardSummary?raw'
import { activityPresentation } from './components/activityPresentation'

const sourceFiles = import.meta.glob(['./features/home/HomeDashboard.tsx', './features/inventory/InventoryScreen.tsx', './features/restaurant/RestaurantScreen.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const dashboard = (sourceFiles['./features/home/HomeDashboard.tsx'] as string) + navigation + dashboardSummary
const inventory = sourceFiles['./features/inventory/InventoryScreen.tsx'] as string
const restaurant = sourceFiles['./features/restaurant/RestaurantScreen.tsx'] as string

describe('phase 11 home dashboard experience', () => {
  it('keeps the direct sale action prominent and avoids duplicating it in shortcuts', () => {
    expect(dashboard).toContain("id: 'sale', route: '/pos', to: '/pos'")
    expect(dashboard).toContain('سجّل بيعاً')
    expect(dashboard).toContain("action.id === 'sale' ? 'daily-gateway-card--primary'")
    expect(dashboard.match(/id: 'sale'/g)).toHaveLength(1)
  })

  it('shows approved operations before the live summary and keeps all shortcuts permission-filtered', () => {
    for (const route of ['/pos', '/pos?payment=credit', '/debts#collect-payment', '/debts#opening-debt', '/reports', '/cash#record-expense', '/cash#close-day', '/purchases#purchase-items', '/returns#record-return', '/products', '/inventory']) {
      expect(dashboard).toContain(`to: '${route}'`)
    }
    expect(dashboard).toContain('canOpenWorkspaceRoute(store.role, action.route)')
    expect(dashboard).toContain('canManageSuppliers(store.role)')
    expect(dashboard).toContain('grossSales: report.grossSales')
    expect(dashboard).toContain('aria-labelledby="today-summary-title"')
    expect(dashboard.indexOf('aria-labelledby="work-shortcuts-title"')).toBeLessThan(dashboard.indexOf('aria-labelledby="today-summary-title"'))
    expect(dashboard.indexOf('aria-labelledby="work-shortcuts-title"')).toBeLessThan(dashboard.indexOf('aria-label="ملخص حركة اليوم"'))
    expect(dashboard.indexOf('aria-labelledby="work-shortcuts-title"')).toBeLessThan(dashboard.indexOf('<details className="dashboard-advanced-details'))
  })

  it('announces loading state accessibly without changing report calculations', () => {
    expect(dashboard).toContain('aria-busy={loading}')
    expect(dashboard).toContain('role="status" aria-label="جارٍ تحميل ملخص المحل"')
    expect(dashboard).toContain("buildStoreReport(store.id, 'today', new Date(dayKey + 'T12:00:00+03:00'))")
  })

  it('shows a retry action when the summary cannot be loaded', () => {
    expect(dashboard).toContain('role="alert"')
    expect(dashboard).toContain('setReloadKey((value) => value + 1)')
    expect(dashboard).toContain('إعادة تحميل الملخص')
  })

  it('guides a store with no active products through first setup', () => {
    expect(dashboard).toContain('data.productCount === 0')
    expect(dashboard).toContain('محلك جديد؟ ابدأ بتجهيزه')
    expect(navigation).toContain('title: profile.productAction')
    expect(activityPresentation.grocery.productAction).toBe('أدر الأصناف')
  })

  it('distinguishes a store with products but no net sales today', () => {
    expect(dashboard).toContain('data.productCount > 0 && data.sales === 0')
    expect(dashboard).toContain('لم تُسجّل مبيعات صافية اليوم بعد')
  })

  it('shows sales and four live figures, with supplier dues and detail reports on demand', () => {
    expect(dashboard).toContain('ملخص حركة اليوم')
    expect(dashboard).toContain("['مبيعات اليوم', 'الربح التقديري اليوم', 'رصيد الصندوق الحالي', 'ديون العملاء', 'أصناف تحتاج متابعة']")
    expect(dashboard).toContain('<details className="dashboard-advanced-details')
    expect(dashboard).toContain('تفاصيل إضافية لمن يحتاجها')
    expect(dashboard).toContain("card.label === 'مستحقات الموردين'")
    expect(dashboard).toContain('data.profitAvailable ? formatMoney(data.profit) : \'غير متاح\'')
    expect(dashboard).toContain('data.sales / data.grossSales * 100')
    expect(dashboard).toContain('فتح التقارير التفصيلية')
  })

  it('keeps debt collection direct and detailed reports after the daily operations', () => {
    expect(dashboard).toContain("to: '/debts#collect-payment'")
    expect(dashboard).toContain("canOpenWorkspaceRoute(store.role, '/reports')")
    expect(dashboard).toContain('{canViewSummary && <section')
    expect(dashboard).toContain('فتح التقارير التفصيلية')
    expect(dashboard).not.toContain('التقرير التفصيلي <ArrowLeft')
  })

  it('continues to display report values from the existing report fields', () => {
    for (const field of ['report.sales', 'report.profit', 'report.cashBalance', 'report.currentCustomerDebt', 'report.currentSupplierDebt']) {
      expect(dashboard).toContain(field)
    }
    expect(dashboard).toContain('formatMoney(data.sales)')
    expect(dashboard).toContain('formatMoney(data.profit)')
  })
})


describe('direct inventory and restaurant gateway destinations', () => {
  it('links low stock to a filter backed by the shared variant-aware inventory summary', () => {
    expect(dashboard).toContain('to="/inventory?stock=attention"')
    expect(dashboard).toContain('const summary = buildInventorySummary(products, variants)')
    expect(inventory).toContain("stockParams.get('stock')")
    expect(inventory).toContain("stockFilter === 'low' && Boolean(stock?.isLowStock)")
    expect(inventory).toContain("stockFilter === 'attention' && Boolean(stock?.isLowStock || stock?.isOutOfStock)")
    expect(dashboard).toContain('liveQuery(() => Promise.all([')
    expect(dashboard).toContain('subscription.unsubscribe()')
  })

  it('routes kitchen and menu shortcuts to actual tabs and rejects menu access for cashiers', () => {
    expect(dashboard).toContain("to: '/pos?view=kitchen'")
    expect(dashboard).toContain("to: '/pos?view=menu'")
    expect(restaurant).toContain("tabParams.get('view')")
    expect(restaurant).toContain("requestedTab === 'menu' && canManageMenu")
    expect(restaurant).toContain("const canManageMenu = store.role === 'owner' || store.role === 'manager'")
    expect(restaurant).toContain("if (nextTab === 'menu' && !canManageMenu) return")
  })
})

describe('calm home action directory', () => {
  it('uses compact horizontal rows in a single surface without staggered entrances or hovering cards', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/features/home/dailyGateway.css'), 'utf8')
    expect(css).toContain('grid-template-columns:minmax(0,1fr)')
    expect(css).toContain('flex-direction:row; align-items:center')
    expect(css).toContain('.daily-gateway-row { border-block-start:1px solid var(--ds-line); }')
    expect(css).not.toContain('daily-gateway-enter')
    expect(css).toContain('.daily-gateway-card:active { transform:scale(.97)')
    expect(css).toContain('prefers-reduced-motion:no-preference')
    expect(css).toContain('.operation-art[data-visible] .art-face')
    expect(css).not.toContain('min-height:142px')
    expect(dashboard).toContain('home-summary-panel')
    expect(dashboard).not.toContain('dashboard-metric--compact')
    expect(dashboard).toContain('to={action.to}')
  })
})

it('keeps the familiar single operation directory and legible descriptions', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/features/home/dailyGateway.css'), 'utf8')
  expect(dashboard.match(/<ul className="daily-gateway-list">/g)).toHaveLength(1)
  expect(dashboard).toContain('management-shortcuts-title')
  expect(dashboard).toContain('getWorkspaceNavigation(store, false, offline)')
  expect(dashboard).toContain('managementExtra')
  expect(dashboard).toContain('data-home-variant="raised"')
  expect(css).toContain('border-block-start:3px solid var(--operation-accent)')
  expect(css).toContain('grid-template-rows:auto 1fr')
  expect(css).toContain('.daily-gateway-description { font-size:.875rem')
  expect(css).toContain('.home-summary-hint { color:var(--ds-ink); font-size:.875rem')
  expect(css).toContain('.daily-feature .daily-gateway-card--primary')
  expect(css).toContain('color:var(--ds-muted)')
  expect(css).not.toContain('.daily-feature .daily-gateway-description { display:none')
})
