/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const files = import.meta.glob(['../index.css','../ShopWorkspace.tsx','../features/home/dailyGateway.css','../features/home/HomeDashboard.tsx','../features/barcode/BarcodeScanner.tsx','../features/reports/ReportTrendInspector.tsx','../features/debt/OpeningDebtForm.tsx'], { eager:true, query:'?raw', import:'default' })
const source = (path:string) => path.endsWith('.css') ? readFileSync(resolve(process.cwd(), 'src/components', path), 'utf8') : files[path] as string
describe('shared workspace visual language', () => {
  it('shares the existing icon depth rules rather than duplicating semantic palettes', () => {
    expect(source('../index.css')).toContain('.ui-depth-icon[data-kind="credit"]')
    expect(source('../features/home/dailyGateway.css')).not.toContain('--icon-top:')
    expect(source('../features/home/HomeDashboard.tsx')).toContain('ui-depth-icon daily-gateway-icon')
    expect(source('../ShopWorkspace.tsx').match(/ui-depth-icon ui-depth-icon--nav/g)).toHaveLength(4)
    expect(source('../features/reports/ReportTrendInspector.tsx')).toContain('ui-depth-icon ui-depth-icon--metric')
    expect(source('../features/debt/OpeningDebtForm.tsx')).toContain('className="ui-depth-icon"')
  })
  it('keeps barcode actions real and uses shared theme controls', () => {
    const scanner=source('../features/barcode/BarcodeScanner.tsx')
    expect(scanner).toContain('ui-button ui-button-secondary flex-1')
    expect(scanner).toContain('ui-field min-w-0 flex-1')
    expect(scanner).toContain('disabled={!manual.trim()} onClick={submitManual}')
    expect(scanner).toContain('controlsRef.current?.stop()')
  })
  it('respects system and app motion preferences with keyboard and touch affordances', () => {
    const css=source('../index.css')
    expect(css).toContain('touch-action:manipulation; min-height:48px')
    expect(css).toContain(':root[data-motion="off"]')
    expect(css).toContain('@media (prefers-reduced-motion:reduce)')
    expect(css).toContain('scroll-margin-block-start:calc(var(--workspace-header-height,68px) + 16px)')
  })
})

it('uses one reusable icon component across the remaining workspace screens', () => {
  for (const path of ['sale/QuickSaleScreen','products/ProductsScreen','inventory/InventoryScreen','restaurant/RestaurantScreen','employees/EmployeesScreen','settings/SettingsScreen']) {
    const screen = readFileSync(resolve(process.cwd(), 'src/features', path + '.tsx'), 'utf8')
    expect(screen).toContain("import { DepthIcon } from '../../components/ui'")
    expect(screen).toContain('<DepthIcon icon=')
  }
  const inventory = readFileSync(resolve(process.cwd(), 'src/features/inventory/InventoryScreen.tsx'), 'utf8')
  expect(inventory).toContain("loading || loadError ? '—' : formatMoney(totalStockValue)")
})

it('measures the mobile navigation clearance instead of duplicating padding on nested screens', () => {
  const workspace = source('../ShopWorkspace.tsx')
  const css = source('../index.css')
  expect(workspace).toContain('observer?.observe(bottomNav)')
  expect(workspace).toContain('--workspace-bottom-height')
  expect(css).toContain('.workspace-shell[data-layout-mode="phone"] #workspace-content')
  expect(css).not.toContain('.workspace-shell[data-layout-mode="phone"] main {')
})

it('matches the Tailwind motion-safe class without parsing it as a pseudo-class', () => {
  const css = source('../index.css')
  expect(css.match(/\[class~="motion-safe:animate-pulse"\]/g)).toHaveLength(2)
  expect(css).not.toContain(String.raw`.motion-safe\\:animate-pulse`)
})

describe('stage 2 semantic identity', () => {
  const presentation = import.meta.glob(['../**/*.tsx', '../**/*.css', '!../**/*.test.tsx'], { eager:true, query:'?raw', import:'default' })
  it('removes legacy warm utility sources instead of recoloring them with overrides', () => {
    for (const [file, content] of Object.entries(presentation)) {
      expect(content as string, file).not.toMatch(/(?:orange|amber)-\d{2,3}\b|#(?:e8590c|cf4e0b|d34f0a|f59e0b|b45309)\b/i)
    }
  })
  it('keeps the four palette controls bound to shared semantic tokens', () => {
    const css=source('../index.css')
    expect(css).toContain('--color-ds-action:var(--control-primary)')
    expect(css).toContain('--color-ds-on-action:var(--control-ink)')
    for (const palette of ['emerald','ocean','violet','sapphire']) expect(css).toContain('--palette-'+palette+':')
    expect(css).toContain('--motion-touch:120ms; --motion-transition:180ms; --motion-dialog:200ms; --motion-art:4s')
  })
  it('distinguishes financial numbers from non-data ledger illustration and keeps visible-only motion', () => {
    const artwork=readFileSync(resolve(process.cwd(),'src/features/home/DayArtwork.tsx'),'utf8')
    const css=source('../features/home/dailyGateway.css')
    expect(artwork).toContain('DayLedgerArt')
    expect(artwork).not.toContain('DayWave')
    expect(artwork).toContain('aria-hidden="true"')
    expect(css).toContain('.day-ledger-art[data-visible] .art-face')
    expect(css).toContain('var(--motion-art)')
    expect(source('../features/home/HomeDashboard.tsx')).toContain('data-operation={action.id}')
  })
})

describe('stage 5 retained source and shared style boundaries', () => {
  it('excludes preserved legacy sources from utility discovery, without deleting them', () => {
    const css=source('../index.css')
    for (const path of ['DaftarAlMahallMobile.tsx','App.css','components/AppShell.tsx']) {
      expect(css).toContain('@source not "./'+path+'";')
      expect(readFileSync(resolve(process.cwd(),'src',path),'utf8').length).toBeGreaterThan(0)
    }
    expect(source('../ShopWorkspace.tsx')).toContain("from './components/useWorkspaceTheme'")
    expect(source('../ShopWorkspace.tsx')).not.toContain("from './components/AppShell'")
    expect(css.match(/\.page-admin > header,\.page-admin > section\[class\*="bg-white"\]/g)).toHaveLength(1)
  })
})

it('uses bounded touch, navigation, dialog and report transitions',()=>{
  const css=source('../index.css')
  expect(css).toContain('animation: report-series-fade var(--motion-transition)')
  expect(css).not.toMatch(/report-series-fade (?:850|350)ms/)
  expect(css).toContain('transition-duration:var(--motion-touch) !important')
  expect(css).toContain('animation-duration:var(--motion-dialog)')
})

 it('closes the mobile more menu at a route or layout change before painting', () => {
  const workspace=source('../ShopWorkspace.tsx')
  expect(workspace).toContain('useScopedFlag(JSON.stringify([location.pathname, layoutMode]))')
  expect(workspace).toContain("const moreVisible = moreOpen && layoutMode === 'phone'")
  expect(workspace).toContain('useDialogFocus(moreVisible')
  expect(workspace).not.toContain('useEffect(() => { setMoreOpen(false) }')
})

 it('keeps repeated root token declarations at their original final cascade position', () => {
  const css=source('../index.css')
  const later=css.slice(css.indexOf('/* Phase 2 shared design tokens and primitives'),css.indexOf('/* Phase 2 — canonical design-system primitives'))
  const initialRoot=css.match(/:root \{\n  font-family:[\s\S]*?\n\}/)?.[0] ?? ''
  const initialDark=css.match(/:root\.dark \{\n  --brand-950:[\s\S]*?\n\}/)?.[0] ?? ''
  expect(initialRoot).not.toBe('')
  expect(initialDark).not.toBe('')
  const normalize=(value:string)=>value.replace(/\s+/g,'')
  const declarations=(value:string)=>[...value.matchAll(/--[\w-]+\s*:\s*[^;{}]+;/g)].map(row=>normalize(row[0]))
  for (const [original,final] of [[initialRoot,later.match(/:root \{([\s\S]*?)\}/)?.[1] ?? ''],[initialDark,later.match(/:root\.dark \{([\s\S]*?)\}/)?.[1] ?? '']]) {
    expect(final).not.toBe('')
    expect(declarations(original).filter(value=>declarations(final).includes(value))).toEqual([])
  }
  expect(initialRoot).toContain('--info: #0EA5E9;')
  expect(later).toContain('--info: #245F8F;')
  expect(later).toContain('--canvas: #0B1623;')
  expect(later).toContain('--ink: var(--compat-dark-ink);')
})

it('UX09 provides a keyboard skip target before repeated workspace navigation', () => {
  const workspace=source('../ShopWorkspace.tsx')
  const css=source('../index.css')
  expect(workspace.indexOf('href="#workspace-content"')).toBeGreaterThan(-1)
  expect(workspace.indexOf('href="#workspace-content"')).toBeLessThan(workspace.indexOf('<header ref={headerRef}'))
  expect(workspace).toContain('<main id="workspace-content" tabIndex={-1}')
  expect(workspace).toContain("target.focus({ preventScroll: true })")
  expect(workspace).toContain('className="workspace-skip-link"')
  expect(css).toContain('position:absolute; width:1px; height:1px; padding:0; margin:-1px;')
  expect(css).toContain('clip-path:inset(50%)')
  expect(css).toContain('.workspace-skip-link:focus {')
  expect(css).toContain('background:var(--control-primary); color:var(--control-ink);')
  expect(css).toContain('#workspace-content[tabindex="-1"]:focus-visible')
  expect(css).toContain('scroll-margin-block-start:calc(var(--workspace-header-height,68px) + 8px)')
})
