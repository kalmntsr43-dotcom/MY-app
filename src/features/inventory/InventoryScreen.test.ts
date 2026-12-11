import { describe, expect, it } from 'vitest'

const files = import.meta.glob(['./InventoryScreen.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const source = files['./InventoryScreen.tsx'] as string

describe('فصل أخطاء تحميل المخزون عن أخطاء عمليات الجرد والتالف', () => {
  it('يحتفظ برسالة مستقلة لفشل تحميل بيانات المخزون مع إعادة المحاولة', () => {
    expect(source).toContain('const [loadError, setLoadError] = useState')
    expect(source).toContain('setLoadError(caught instanceof Error ? caught.message : \'تعذر تحميل بيانات المخزون\')')
    expect(source).toContain('تعذر تحميل بيانات المخزون: {loadError}')
    expect(source).toContain('onClick={() => void reload()}')
  })

  it('لا يعرض فشل الجرد أو التلف على أنه فشل في تحميل البيانات', () => {
    expect(source).toContain("setError(caught instanceof Error ? caught.message : 'تعذر حفظ الجرد')")
    expect(source).toContain("setError(caught instanceof Error ? caught.message : 'تعذر تسجيل التلف')")
    expect(source).toContain('{error && <p className=')
    expect(source).toContain('{!loading && loadError && <div')
  })
  it('لا يستعيد مسودة جرد أو تلف لصنف أو خيار مؤرشف أو غير تابع للمحل', () => {
    const restoreStart = source.indexOf('async function restorePendingInventory()')
    const restoreEnd = source.indexOf('void restorePendingInventory().catch', restoreStart)
    const restoreBody = source.slice(restoreStart, restoreEnd)
    expect(restoreBody).toContain('product.archived')
    expect(restoreBody).toContain('variant.archived')
    expect(restoreBody).toContain('activeVariants.length > 0')
    expect(source).toContain("filter((variant) => !variant.archived)")
  })
})
