import { describe, expect, it } from 'vitest'

const sourceFiles = import.meta.glob('./features/home/HomeDashboard.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
})
const dashboard = sourceFiles['./features/home/HomeDashboard.tsx'] as string

describe('phase 11 home dashboard experience', () => {
  it('keeps the direct sale action prominent and avoids duplicating it in shortcuts', () => {
    expect(dashboard).toContain('to="/pos"')
    expect(dashboard).toContain('ابدأ البيع الآن')
    expect(dashboard).not.toContain('بيع جديد')
  })

  it('keeps the home screen focused on three essential actions', () => {
    expect(dashboard).toContain("title: 'الأصناف'")
    expect(dashboard).toContain("title: 'المشتريات'")
    expect(dashboard).toContain("title: 'الديون'")
    expect(dashboard).not.toContain("title: 'تقارير المحل'")
    expect(dashboard).not.toContain("title: 'الصندوق وإقفال اليوم'")
  })

  it('announces loading state accessibly without changing report calculations', () => {
    expect(dashboard).toContain('aria-busy={loading}')
    expect(dashboard).toContain('role="status" aria-label="جارٍ تحميل ملخص المحل"')
    expect(dashboard).toContain("buildStoreReport(store.id, 'today')")
  })

  it('shows a retry action when the summary cannot be loaded', () => {
    expect(dashboard).toContain('role="alert"')
    expect(dashboard).toContain('setReloadKey((value) => value + 1)')
    expect(dashboard).toContain('إعادة تحميل الملخص')
  })

  it('guides a store with no active products through first setup', () => {
    expect(dashboard).toContain('data.productCount === 0')
    expect(dashboard).toContain('لنبدأ بتجهيز محلك')
    expect(dashboard).toContain('إضافة الأصناف')
  })

  it('distinguishes a store with products but no net sales today', () => {
    expect(dashboard).toContain('data.productCount > 0 && data.sales === 0')
    expect(dashboard).toContain('لم تُسجّل مبيعات صافية اليوم بعد')
  })

  it('keeps the three most useful figures visible and puts advanced figures behind an opt-in disclosure', () => {
    expect(dashboard).toContain('نظرة سريعة على المحل')
    expect(dashboard).toContain("['مبيعات اليوم', 'رصيد الصندوق الحالي', 'أصناف تحتاج متابعة']")
    expect(dashboard).toContain('<details className="dashboard-advanced-details')
    expect(dashboard).toContain('تفاصيل إضافية لمن يحتاجها')
    expect(dashboard).toContain("['الربح التقديري اليوم', 'ديون العملاء', 'مستحقات الموردين']")
    expect(dashboard).toContain('فتح التقارير التفصيلية')
  })

  it('keeps debt and report navigation available inside advanced details rather than on the primary dashboard', () => {
    expect(dashboard).toContain('إدارة الديون والمستحقات')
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
