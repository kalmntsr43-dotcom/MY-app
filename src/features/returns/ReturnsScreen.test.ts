import { describe, expect, it } from 'vitest'

const files = import.meta.glob(['./ReturnsScreen.tsx'], { eager: true, query: '?raw', import: 'default' })
const source = files['./ReturnsScreen.tsx'] as string

describe('اعتمادية شاشة المرتجعات والإلغاءات', () => {
  it('يعزل فشل تحميل البيانات عن نجاح المرتجع أو الإلغاء', () => {
    expect(source).toContain('const [loadError, setLoadError] = useState')
    expect(source).toContain('const [loading, setLoading] = useScopedFlag(store.id, true)')
    expect(source).toContain('تعذر تحديث بيانات المرتجعات')
    expect(source).toContain('إذا ظهرت رسالة نجاح للعملية، فهي محفوظة ولم يتكرر تنفيذها')
    expect(source).toContain('onClick={() => void reload()}')
  })

  it('يستخدم إعادة تحميل محمية لا ترفع فشل القراءة إلى معالج فشل المعاملة', () => {
    const start = source.indexOf('const read = useCallback(async () => {')
    const end = source.indexOf('async function reload()', start)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const body = source.slice(start, end)
    expect(body).toContain('Promise.all([')
    expect(body).toContain('} catch (caught) {')
    expect(body).toContain('if (revision !== loadRevision.current) return')
    expect(source).toContain('async function reload() {\n    setLoading(true)\n    setLoadError(\'\')\n    await read()')
    expect(body).toContain('} finally {\n      if (revision === loadRevision.current) setLoading(false)')
    expect(source).toContain('setSuccess(\'تم تنفيذ مرتجع البيع وإعادة المخزون\')')
  })
})

describe('returns form clarity and validation', () => {
  it('labels canonical inventory units independently of invoice units', () => {
    expect(source).toContain("unit === 'piece' || unit === 'carton' ? 'حبة' : 'جرام'")
    expect(source).toContain('stockUnitLabel(selectedSaleLine.enteredUnit)')
    expect(source).toContain('stockUnitLabel(selectedPurchaseLine.enteredUnit)')
    expect(source).toContain('amount > 0 && amount <= originalQuantity')
  })
  it('clears old draft fields and selects only an unambiguous single line after recovery', () => {
    expect(source).toContain("setSaleId(id); setSaleProductId(!pendingReturnAction && recoveryReady && invoice?.lines.length === 1 ? '0' : ''); setSaleQuantity('1'); setRefundMode('cash'); setReason('')")
    expect(source).toContain("setPurchaseId(id); setPurchaseProductId(!pendingReturnAction && recoveryReady && invoice?.lines.length === 1 ? '0' : ''); setPurchaseQuantity('1'); setReason('')")
  })
  it('guards action handlers and buttons when data is unavailable', () => {
    expect(source.match(/if \(actionLock.current \|\| !canSubmit\) return/g)).toHaveLength(4)
    expect(source).toContain("!saleQuantityValid")
    expect(source).toContain("!purchaseQuantityValid")
    expect(source).toContain("!saleCanCancel")
    expect(source).toContain("!purchaseCanCancel")
  })
  it('retains the real return and reversal commands', () => {
    expect(source).toContain('createSaleReturn({ ...command, idempotencyKey })')
    expect(source).toContain('createPurchaseReturn({ ...command, idempotencyKey })')
    expect(source).toContain('cancelSale(store.id, saleId, idempotencyKey, reason)')
    expect(source).toContain('cancelPurchase(store.id, purchaseId, idempotencyKey, reason)')
  })
})

describe('return intent retry safety', () => {
  it('requires recovery readiness and an exact original intent before any retry', () => {
    expect(source).toContain('const canSubmit = dataReady && recoveryReady')
    expect(source).toContain('findPendingOperationIntent({ storeId: store.id, operationType, payload })')
    expect(source).toContain("original?.id !== latest.id || original.executionState === 'completed'")
    for (const type of ['sale-return', 'purchase-return', 'sale-cancel', 'purchase-cancel']) {
      expect(source).toContain("await assertOriginalIntent('" + type + "', command)")
    }
    expect(source.match(/await refreshAfterFailure\(\)/g)).toHaveLength(4)
  })
})
