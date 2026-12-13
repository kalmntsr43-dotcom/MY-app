import { describe, expect, it } from 'vitest'
import navigation from './components/workspaceNavigation?raw'
import dashboardSummary from './features/home/useDashboardSummary?raw'

const sourceFiles = import.meta.glob([
  './ShopWorkspace.tsx',
  './components/useDialogFocus.ts',
  './features/home/HomeDashboard.tsx',
], { eager: true, query: '?raw', import: 'default' })
const workspace = (sourceFiles['./ShopWorkspace.tsx'] as string) + navigation
const dialog = sourceFiles['./components/useDialogFocus.ts'] as string
const dashboard = (sourceFiles['./features/home/HomeDashboard.tsx'] as string) + navigation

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
    expect(workspace).toContain("['/', '/pos', '/debts', '/cash']")
    expect(workspace).toContain("['/pos', '/debts']")
    expect(workspace).toContain('getMobilePrimary(store)')
    expect(workspace).toContain('aria-label="التنقل السريع"')
    expect(workspace).toContain('mobileNavigation.length + 1')
    expect(workspace).toContain('pb-[max(env(safe-area-inset-bottom),8px)]')
  })

  it('provides an accessible, dismissible more-sections menu', () => {
    expect(workspace).toContain('aria-expanded={moreVisible}')
    expect(workspace).toContain('aria-controls={moreVisible ? "mobile-more-menu" : undefined}')
    expect(workspace).toContain('role="dialog"')
    expect(workspace).toContain('aria-modal="true"')
    expect(workspace).toContain('useDialogFocus(moreVisible')
    expect(dialog).toContain("event.key === 'Escape'")
    expect(workspace).toContain('aria-label="إغلاق قائمة الأقسام"')
  })

  it('marks the home route as exact to prevent false active states', () => {
    expect(workspace).toContain("end={item.to === '/'}")
  })

  it('keeps the primary sale action prominent on the home screen', () => {
    expect(dashboard).toContain('سجّل بيعاً')
    expect(dashboard).toContain("id: 'sale', route: '/pos', to: '/pos'")
    expect(dashboard).toContain('ملخص حركة اليوم')
  })

  it('keeps supplier dues and detailed financial reports available on demand', () => {
    expect(dashboard).toContain('تفاصيل إضافية لمن يحتاجها')
    expect(dashboard).toContain("card.label === 'مستحقات الموردين'")
    expect(dashboard).toContain("['مبيعات اليوم', 'الربح التقديري اليوم', 'رصيد الصندوق الحالي', 'ديون العملاء', 'أصناف تحتاج متابعة']")
    expect(dashboard).toContain('فتح التقارير التفصيلية')
    expect(dashboard).not.toContain('أمور تستحق المتابعة')
  })

  it('provides a working retry path if the dashboard summary fails to load', () => {
    expect(dashboardSummary).toContain('setReloadKey((value) => value + 1)')
    expect(dashboard).toContain('onClick={retry}')
    expect(dashboard).toContain('useDashboardSummary(store, canViewSummary)')
    expect(dashboard).toContain('إعادة تحميل الملخص')
  })
})
