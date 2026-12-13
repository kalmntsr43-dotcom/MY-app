import { describe, expect, it } from 'vitest'
import navigation from './components/workspaceNavigation?raw'
import dashboardSummary from './features/home/useDashboardSummary?raw'

const sourceFiles = import.meta.glob([
  './ShopWorkspace.tsx',
  './features/home/HomeDashboard.tsx',
], { eager: true, query: '?raw', import: 'default' })
const workspace = (sourceFiles['./ShopWorkspace.tsx'] as string) + navigation
const dashboard = (sourceFiles['./features/home/HomeDashboard.tsx'] as string) + navigation + dashboardSummary

describe('phase 4 — navigation, home and workspace layout modes', () => {
  it('offers a real phone/computer mode switch with a stable local preference', () => {
    expect(workspace).toContain("const LAYOUT_MODE_KEY = 'daftar-al-mahall-layout-mode-v1'")
    expect(workspace).toContain("window.localStorage.getItem(LAYOUT_MODE_KEY)")
    expect(workspace).toContain("saved === 'desktop' || saved === 'phone'")
    expect(workspace).toContain("matchMedia('(min-width: 1024px)')")
    expect(workspace).toContain('window.localStorage.setItem(LAYOUT_MODE_KEY, layoutMode)')
    expect(workspace).toContain('data-layout-mode={layoutMode}')
    expect(workspace).toContain('هيئة الكمبيوتر')
    expect(workspace).toContain('هيئة الهاتف')
  })

  it('attaches the selected layout mode to the workspace root and changes the control state', () => {
    expect(workspace).toContain('className="workspace-shell')
    expect(workspace).toContain('data-layout-mode={layoutMode}')
    expect(workspace).toContain('setLayoutMode(value)')
    expect(workspace).toContain('aria-pressed={layoutMode === value}')
    expect(workspace).toContain('workspace-sidebar')
    expect(workspace).toContain('mobile-bottom-nav')
  })

  it('keeps a quick return control available while desktop mode is active', () => {
    expect(workspace).toContain('workspace-mode-return')
    expect(workspace).toContain('fixed bottom-[max(1rem,env(safe-area-inset-bottom))]')
    expect(workspace).toContain('العودة السريعة إلى وضع الهاتف')
  })

  it('keeps core routes available in the mobile navigation and more-sections menu', () => {
    expect(workspace).toContain("['/', '/pos', '/debts', '/cash']")
    expect(workspace).toContain("['/pos', '/debts']")
    expect(workspace).toContain('getMobilePrimary(store)')
    expect(workspace).toContain('mobileNavigation.length + 1')
    for (const route of ["to: '/'", "to: '/pos'", "to: '/products'", "to: '/inventory'"]) {
      expect(workspace).toContain(route)
    }
  })

  it('keeps the main sale action and real low-stock follow-up visible on the dashboard', () => {
    expect(dashboard).toContain('سجّل بيعاً')
    expect(dashboard).toContain("id: 'sale', route: '/pos', to: '/pos'")
    expect(dashboard).toContain('daily-gateway-card--primary')
    expect(dashboard).not.toContain('#0B6B65')
    expect(dashboard).toContain('data.lowStock + data.emptyStock > 0')
    expect(dashboard).toContain('to="/inventory?stock=attention"')
    expect(dashboard).toContain('const summary = buildInventorySummary(products, variants)')
  })

  it('keeps header controls compact and safe-area aware on narrow phones', () => {
    expect(workspace).toContain('items-center gap-1 sm:gap-2')
    expect(workspace).toContain('min-h-10 min-w-10')
    expect(workspace).toContain('pb-[max(env(safe-area-inset-bottom),8px)]')
  })

  it('constrains desktop flex content so wide tables can scroll inside the workspace', () => {
    expect(workspace).toContain('min-w-0 flex-1')
    expect(workspace).toContain('workspace-shell')
    expect(workspace).toContain('data-layout-mode={layoutMode}')
  })
  it('scopes the active shop preference to the signed-in user', () => {
    expect(workspace).toContain('`${ACTIVE_STORE_KEY}:${userResult.session.user.id}`')
    expect(workspace).toContain('localStorage.getItem(activeStoreKey.current)')
    expect(workspace).toContain('localStorage.setItem(activeStoreKey.current, active.id)')
  })

  it('shows connection state and does not promise offline restaurant order creation', () => {
    expect(workspace).toContain("useState(() => navigator.onLine)")
    expect(workspace).toContain("window.addEventListener('offline', update)")
    expect(workspace).toContain("window.addEventListener('online', update)")
    expect(workspace).toContain('حفظ طلبات المطعم يحتاج إلى الإنترنت حالياً')
    expect(workspace).toContain('حالة المزامنة:')
  })
})
