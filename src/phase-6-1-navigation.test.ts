import { describe, expect, it } from 'vitest'

const sourceFiles = import.meta.glob([
  './ShopWorkspace.tsx',
  './features/home/HomeDashboard.tsx',
], { eager: true, query: '?raw', import: 'default' })
const workspace = sourceFiles['./ShopWorkspace.tsx'] as string
const dashboard = sourceFiles['./features/home/HomeDashboard.tsx'] as string

describe('phase 6.1 merchant navigation and home experience', () => {
  it('groups every shop section by a clear work purpose', () => {
    expect(workspace).toContain("title: 'الرئيسية والبيع'")
    expect(workspace).toContain("title: 'إدارة البضاعة'")
    expect(workspace).toContain("title: 'الحسابات والتقارير'")
    for (const route of ["'/pos'", "'/products'", "'/purchases'", "'/inventory'", "'/debts'", "'/cash'", "'/returns'", "'/reports'", "'/settings'"]) {
      expect(workspace).toContain(route)
    }
  })

  it('keeps the most-used destinations directly available on mobile', () => {
    expect(workspace).toContain("const retailMobilePrimary = ['/', '/pos', '/products', '/cash']")
    expect(workspace).toContain("const restaurantMobilePrimary = ['/', '/cash', '/debts', '/reports']")
    expect(workspace).toContain("store?.activity === 'restaurant' ? restaurantMobilePrimary : retailMobilePrimary")
    expect(workspace).toContain('aria-label="التنقل السريع"')
    expect(workspace).toContain('grid-cols-5')
    expect(workspace).toContain('pb-[max(env(safe-area-inset-bottom),8px)]')
  })

  it('provides an accessible, dismissible more-sections menu', () => {
    expect(workspace).toContain('aria-expanded={moreOpen}')
    expect(workspace).toContain('aria-controls="mobile-more-menu"')
    expect(workspace).toContain('role="dialog"')
    expect(workspace).toContain('aria-modal="true"')
    expect(workspace).toContain("event.key === 'Escape'")
    expect(workspace).toContain('aria-label="إغلاق قائمة الأقسام"')
  })

  it('marks the home route as exact to prevent false active states', () => {
    expect(workspace).toContain("end={item.to === '/'}")
  })

  it('keeps the primary sale action prominent on the home screen', () => {
    expect(dashboard).toContain('ابدأ البيع الآن')
    expect(dashboard).toContain('to="/pos"')
    expect(dashboard).toContain('نظرة سريعة على المحل')
  })

  it('keeps advanced financial figures out of the primary dashboard and available on demand', () => {
    expect(dashboard).toContain('تفاصيل إضافية لمن يحتاجها')
    expect(dashboard).toContain("['الربح التقديري اليوم', 'ديون العملاء', 'مستحقات الموردين']")
    expect(dashboard).toContain('إدارة الديون والمستحقات')
    expect(dashboard).not.toContain('أمور تستحق المتابعة')
  })

  it('provides a working retry path if the dashboard summary fails to load', () => {
    expect(dashboard).toContain('setReloadKey((value) => value + 1)')
    expect(dashboard).toContain('إعادة تحميل الملخص')
  })
})
