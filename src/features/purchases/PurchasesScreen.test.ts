import { describe, expect, it } from 'vitest'

const files = import.meta.glob(['./PurchasesScreen.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const source = files['./PurchasesScreen.tsx'] as string

describe('اعتمادية تحميل شاشة المشتريات', () => {
  it('يعرض حالة تحميل واضحة ويحتفظ بحالة خطأ قابلة لإعادة المحاولة', () => {
    expect(source).toContain('loading, loadError, reload } = useReadSnapshot(store.id, emptySnapshot, load,')
    expect(source).toContain('const load = useCallback(() => loadPurchaseSnapshot(store.id), [store.id])')
    expect(source).toContain('جارٍ تحميل المنتجات والموردين وفواتير الشراء')
    expect(source).toContain('onClick={() => void reload()}')
  })

  it('يعالج فشل قراءة IndexedDB دون ترك رفض Promise غير معالج', () => {
    const files = import.meta.glob(['./loadPurchaseSnapshot.ts', '../../components/latestRead.ts', '../../components/useReadSnapshot.ts'], { eager: true, query: '?raw', import: 'default' })
    const loader = files['./loadPurchaseSnapshot.ts'] as string
    const gate = files['../../components/latestRead.ts'] as string
    const model = files['../../components/useReadSnapshot.ts'] as string
    expect(loader).toContain('Promise.all([')
    expect(gate).toContain('} catch (caught) {')
    expect(gate).toContain('if (revision === this.revision) publish(result)')
    expect(model).toContain('loading: true, error:')
    expect(model).toContain('loading: false, error: result.error')
    expect(model).toContain('await read()')
    expect(model).toContain('return () => gate.invalidate()')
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
    expect(source).toContain('disabled={purchaseBusy || loading || Boolean(loadError) || !recoveryReady || !preview.ready || Boolean(importReference && (supplierId!==importSupplier||preview.total!==importTotal))}')
    expect(source).toContain('if (!preview.ready)')
    expect(source).toContain('preview.settlement ? formatMoney(preview.settlement.cashPaid)')
    expect(source).toContain('preview.settlement ? formatMoney(preview.settlement.creditPaid)')
    expect(source).not.toContain('formatMoney(enteredCash ?? 0)')
  })
})

it('preserves the reviewed import identity and total through save and recovery',()=>{
  expect(source).toContain("if(importReference && (supplierId!==importSupplier||preview.total!==importTotal))")
  expect(source).toContain("setImportTotal(command.importReference ? command.importTotal")
  expect(source).toContain("if(actionLock.current||importReference)return")
  expect(source).toContain("purchaseInvoiceKey:invoiceKey")
})

it('INV04-006 rejects ambiguous scanned purchase codes before adding any draft line',()=>{
  const start=source.indexOf('const handleBarcode = useCallback')
  const end=source.indexOf('async function addSupplier()',start)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  const handler=source.slice(start,end)
  expect(handler).toContain("where('storeId').equals(store.id)")
  expect(handler).toContain("!item.archived && item.barcode?.trim() === code")
  expect(handler).toContain('findProductBarcodeMatches(products, code)')
  const guard=handler.indexOf('if (variants.length + matches.length > 1)')
  expect(guard).toBeGreaterThanOrEqual(0)
  expect(handler.indexOf('addProductToDraft(')).toBeGreaterThan(guard)
  expect(handler.slice(guard,handler.indexOf('if (variants.length === 1)'))).toContain('return')
  expect(handler).toContain("addProductToDraft(match.product, match.unit, '1', defaultUnitCost(match.product, match.unit))")
})
