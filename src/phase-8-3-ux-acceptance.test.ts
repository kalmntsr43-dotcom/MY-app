import { describe, expect, it } from 'vitest'
import navigation from './components/workspaceNavigation?raw'

const sourceFiles = import.meta.glob([
  './main.tsx',
  './App.tsx',
  './ShopWorkspace.tsx',
  './components/useDialogFocus.ts',
  './features/sale/QuickSaleScreen.tsx',
  './features/barcode/BarcodeScanner.tsx',
], { eager: true, query: '?raw', import: 'default' })
const entry = sourceFiles['./main.tsx'] as string
const app = sourceFiles['./App.tsx'] as string
const workspace = (sourceFiles['./ShopWorkspace.tsx'] as string) + navigation
const dialog = sourceFiles['./components/useDialogFocus.ts'] as string
const sale = sourceFiles['./features/sale/QuickSaleScreen.tsx'] as string
const scanner = sourceFiles['./features/barcode/BarcodeScanner.tsx'] as string

describe('phase 8.3 active application UX acceptance', () => {
  it('mounts exactly one browser router at the application entry point', () => {
    expect(entry).toContain('<BrowserRouter>')
    expect(entry).toContain('</BrowserRouter>')
    expect(app).not.toContain('BrowserRouter')
  })

  it('keeps all merchant sections reachable through desktop and mobile navigation', () => {
    for (const route of ["'/'", "'/pos'", "'/products'", "'/purchases'", "'/inventory'", "'/debts'", "'/cash'", "'/returns'", "'/reports'", "'/settings'"]) {
      expect(workspace).toContain(route)
    }
    expect(workspace).toContain('aria-label="القائمة الرئيسية"')
    expect(workspace).toContain('aria-label="التنقل السريع"')
    expect(workspace).toContain('كل أقسام المحل')
    expect(workspace).toContain('aria-haspopup="dialog"')
    expect(workspace).toContain('useDialogFocus(moreVisible')
    expect(dialog).toContain("document.body.style.overflow = 'hidden'")
  })

  it('keeps mobile navigation clear of the device safe area and page content', () => {
    expect(workspace).toContain('pb-[max(env(safe-area-inset-bottom),8px)]')
    expect(workspace).toContain('pb-24 lg:pb-8')
    expect(workspace).toContain('max-h-[72vh] supports-[height:100dvh]:max-h-[72dvh] overflow-y-auto')
  })

  it('provides a direct sale path and a persistent product search field', () => {
    expect(sale).toContain('بحث عن منتج أو باركود')
    expect(sale).toContain('aria-label="بحث المنتجات بالاسم أو الباركود"')
    expect(sale).toContain('<BarcodeScanner')
    expect(workspace).toContain("{ to: '/pos', label: 'البيع السريع'")
  })

  it('keeps camera scanning open for consecutive products and offers manual entry', () => {
    expect(scanner).toContain('ستبقى مفتوحة لمسح المنتجات بالتتابع.')
    expect(scanner).toContain('امسح بالقارئ أو أدخل الباركود')
    expect(scanner).toContain('controlsRef.current?.stop()')
    expect(scanner).toContain('aria-label="معاينة الكاميرا لمسح الباركود"')
  })

  it('uses fluid content sizing and minimum-height touch controls in the workspace shell', () => {
    expect(workspace).toContain('min-w-0 flex-1')
    expect(workspace).toContain('min-h-14')
    expect(workspace).toContain('min-h-12')
  })
})
