import { describe, expect, it } from 'vitest'

const files = import.meta.glob(['./PurchasesScreen.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const source = files['./PurchasesScreen.tsx'] as string

describe('اعتمادية تحميل شاشة المشتريات', () => {
  it('يعرض حالة تحميل واضحة ويحتفظ بحالة خطأ قابلة لإعادة المحاولة', () => {
    expect(source).toContain('const [loadError, setLoadError] = useState')
    expect(source).toContain('const [loading, setLoading] = useScopedFlag(store.id, true)')
    expect(source).toContain('جارٍ تحميل المنتجات والموردين وفواتير الشراء')
    expect(source).toContain('onClick={() => void reload()}')
  })

  it('يعالج فشل قراءة IndexedDB دون ترك رفض Promise غير معالج', () => {
    expect(source).toContain("} catch (caught) {\n      if (revision === loadRevision.current) setLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل بيانات المشتريات')")
    expect(source).toContain('} finally {\n      if (revision === loadRevision.current) setLoading(false)')
    expect(source).toContain('if (revision !== loadRevision.current) return')
    expect(source).toContain('async function reload() {\n    setLoading(true)\n    setLoadError(\'\')\n    await read()')
  })

  it('لا يخلط فشل إعادة تحميل الشاشة مع فشل حفظ فاتورة مكتملة', () => {
    const saveStart = source.indexOf('async function savePurchase()')
    const successMessage = source.indexOf('تم حفظ فاتورة الشراء بقيمة', saveStart)
    const refresh = source.indexOf('await reload()', successMessage)
    expect(saveStart).toBeGreaterThanOrEqual(0)
    expect(successMessage).toBeGreaterThan(saveStart)
    expect(refresh).toBeGreaterThan(successMessage)
    expect(source).toContain('لم يؤكد هذا الخطأ فشل عملية حفظ سابقة')
  })
})

 describe('retail purchase navigation', () => {
  it('links the three invoice sections and preserves restaurant layout', () => {
    expect(source).toContain("store.activity !== 'restaurant' && (")
    for (const id of ['purchase-items', 'purchase-supplier', 'purchase-payment']) {
      expect(source).toContain("document.getElementById('" + id + "')")
      expect(source).toContain('id="' + id + '"')
    }
    expect(source).toContain('{draftLines.length}')
    expect(source).toContain('{draftTotalLabel}')
  })
})

 describe('retail payment shortcuts', () => {
  it('uses the existing cash input semantics for full cash and full credit', () => {
    expect(source).toContain("onClick={() => setCashPaid('')}")
    expect(source).toContain("onClick={() => setCashPaid('0')}")
    expect(source).toContain("supplierId ? 'محدد' : preview.requiresSupplier ? 'مطلوب' : 'اختياري'")
    expect(source).toContain("target?.focus({ preventScroll: true })")
  })
})

describe('purchase settlement interface', () => {
  it('uses the validated preview and blocks invalid or unavailable saves', () => {
    expect(source).toContain('previewPurchaseDraft(draftLines, cashPaid, Boolean(supplierId))')
    expect(source).toContain('disabled={purchaseBusy || loading || Boolean(loadError) || !recoveryReady || !preview.ready}')
    expect(source).toContain('if (!preview.ready)')
    expect(source).toContain('preview.settlement ? formatMoney(preview.settlement.cashPaid)')
    expect(source).toContain('preview.settlement ? formatMoney(preview.settlement.creditPaid)')
    expect(source).not.toContain('formatMoney(enteredCash ?? 0)')
  })
})
