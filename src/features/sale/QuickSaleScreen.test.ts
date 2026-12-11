import { describe, expect, it } from 'vitest'

const files = import.meta.glob(['./QuickSaleScreen.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const source = files['./QuickSaleScreen.tsx'] as string

describe('اعتمادية إتمام البيع وتحديث شاشة نقطة البيع', () => {
  it('يعرض نجاح البيع بعد اكتمال أمر البيع ثم يعالج تحديث البيانات بشكل مستقل', () => {
    const checkoutStart = source.indexOf('async function checkout()')
    const saleCommit = source.indexOf('const sale = await executeWithOperationIntent(', checkoutStart)
    const success = source.indexOf('setSuccess(sale)', saleCommit)
    const refresh = source.indexOf('await reloadAfterSale()', success)
    expect(checkoutStart).toBeGreaterThanOrEqual(0)
    expect(saleCommit).toBeGreaterThan(checkoutStart)
    expect(success).toBeGreaterThan(saleCommit)
    expect(refresh).toBeGreaterThan(success)
  })

  it('لا يبلغ المستخدم أن البيع فشل إذا تعذر تحديث الشاشة بعد نجاحه', () => {
    expect(source).toContain('const [refreshError, setRefreshError] = useState')
    expect(source).toContain('تم حفظ البيع بنجاح، لكن تعذر تحديث بيانات الشاشة')
    expect(source).toContain('إعادة تحميل البيانات')
    expect(source).toContain('role="alert"')
  })

  it('يحتفظ بإمكانية إعادة تحميل المنتجات والعملاء والخيارات والمسودات المعلقة', () => {
    const reloadStart = source.indexOf('async function reloadAfterSale()')
    const reloadEnd = source.indexOf('async function checkout()', reloadStart)
    const reloadBody = source.slice(reloadStart, reloadEnd)
    expect(reloadBody).toContain('db.products.where')
    expect(reloadBody).toContain('db.customers.where')
    expect(reloadBody).toContain('db.productVariants.where')
    expect(reloadBody).toContain('listPendingOperationIntents')
  })
})
