import { describe, expect, it } from 'vitest'

const sourceFiles = import.meta.glob([
  './ShopWorkspace.tsx',
  './features/home/HomeDashboard.tsx',
], { eager: true, query: '?raw', import: 'default' })
const workspace = sourceFiles['./ShopWorkspace.tsx'] as string
const dashboard = sourceFiles['./features/home/HomeDashboard.tsx'] as string
const styleFiles = import.meta.glob('./index.css', { eager: true, query: '?inline', import: 'default' })
const styles = styleFiles['./index.css'] as string

describe('phase 4 — navigation, home and workspace layout modes', () => {
  it('offers a real phone/computer mode switch with a stable local preference', () => {
    expect(workspace).toContain("const LAYOUT_MODE_KEY = 'daftar-al-mahall-layout-mode-v1'")
    expect(workspace).toContain("window.localStorage.getItem(LAYOUT_MODE_KEY) === 'desktop'")
    expect(workspace).toContain('window.localStorage.setItem(LAYOUT_MODE_KEY, layoutMode)')
    expect(workspace).toContain('data-layout-mode={layoutMode}')
    expect(workspace).toContain('التبديل إلى وضع الكمبيوتر')
    expect(workspace).toContain('العودة إلى وضع الهاتف')
  })

  it('renders distinct phone and computer navigation rather than only changing labels', () => {
    expect(styles).toContain('.workspace-shell[data-layout-mode="phone"] .workspace-sidebar')
    expect(styles).toContain('.workspace-shell[data-layout-mode="desktop"] .workspace-sidebar')
    expect(styles).toContain('min-width: 1024px')
    expect(styles).toContain('width: min(100%, 640px)')
    expect(styles).toContain('.workspace-shell[data-layout-mode="desktop"] .mobile-bottom-nav')
    expect(workspace).toContain('workspace-mode-return')
  })

  it('keeps the quick return control available when computer mode is wider than the phone viewport', () => {
    expect(workspace).toContain('العودة السريعة إلى وضع الهاتف')
    expect(styles).toContain('.workspace-mode-return')
    expect(styles).toContain('display: inline-flex !important')
  })

  it('keeps sale, products, inventory and home directly reachable on phone navigation', () => {
    expect(workspace).toContain("const mobilePrimary = ['/', '/pos', '/restaurant', '/products']")
    expect(workspace).toContain('grid-cols-5')
    for (const route of ["to: '/'", "to: '/pos'", "to: '/products'", "to: '/restaurant'"]) {
      expect(workspace).toContain(route)
    }
  })

  it('keeps the main sale action and real low-stock follow-up visible on the dashboard', () => {
    expect(dashboard).toContain('ابدأ البيع الآن')
    expect(dashboard).toContain('to="/pos"')
    expect(dashboard).toContain('bg-[#C94D0B]')
    expect(dashboard).not.toContain('#0B6B65')
    expect(dashboard).toContain('data.lowStock > 0')
    expect(dashboard).toContain('to="/inventory"')
  })

  it('uses horizontal scrolling containment for wide tables and content', () => {
    expect(styles).toContain('overscroll-behavior-inline: contain')
    expect(styles).toContain('.workspace-shell .ui-table-wrap')
  })

  it('keeps header controls compact and independently tappable on narrow phones', () => {
    expect(workspace).toContain('items-center gap-1 sm:gap-2')
    expect(workspace).toContain('h-12 w-12 shrink-0')
    expect(styles).toContain('env(safe-area-inset-bottom)')
  })

  it('constrains desktop-mode flex children and preserves horizontal scrolling inside wide tables', () => {
    expect(styles).toContain('flex: 1 1 0%')
    expect(styles).toContain('min-width: 272px')
    expect(styles).toContain('min-width: 0;')
    expect(styles).toContain('overflow-x: auto')
    expect(styles).toContain('padding-bottom: calc(6rem + env(safe-area-inset-bottom))')
  })
})
