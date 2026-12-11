import { describe, expect, it } from 'vitest'

const files = import.meta.glob(['./ReturnsScreen.tsx'], { eager: true, query: '?raw', import: 'default' })
const source = files['./ReturnsScreen.tsx'] as string

describe('اعتمادية شاشة المرتجعات والإلغاءات', () => {
  it('يعزل فشل تحميل البيانات عن نجاح المرتجع أو الإلغاء', () => {
    expect(source).toContain('const [loadError, setLoadError] = useState')
    expect(source).toContain('const [loading, setLoading] = useState(true)')
    expect(source).toContain('تعذر تحديث بيانات المرتجعات')
    expect(source).toContain('إذا ظهرت رسالة نجاح للعملية، فهي محفوظة ولم يتكرر تنفيذها')
    expect(source).toContain('onClick={() => void reload()}')
  })

  it('يستخدم إعادة تحميل محمية لا ترفع فشل القراءة إلى معالج فشل المعاملة', () => {
    const start = source.indexOf('async function reload()')
    const end = source.indexOf('useEffect(() => { void reload() }', start)
    const body = source.slice(start, end)
    expect(body).toContain('Promise.all([')
    expect(body).toContain('} catch (caught) {')
    expect(body).toContain('} finally {\n      setLoading(false)')
    expect(source).toContain('setSuccess(\'تم تنفيذ مرتجع البيع وإعادة المخزون\')\n      await reload()')
  })
})
