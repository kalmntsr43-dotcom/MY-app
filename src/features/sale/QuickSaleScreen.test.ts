import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const files = import.meta.glob(['./QuickSaleScreen.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const source = files['./QuickSaleScreen.tsx'] as string
const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8')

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
  it('لا يحذف السلة المعلقة إذا كان منتج أو خيار مفقوداً أو مؤرشفاً', () => {
    const restoreStart = source.indexOf('async function restoreCart(cart: SuspendedCart)')
    const restoreEnd = source.indexOf('async function reloadAfterSale()', restoreStart)
    const restoreBody = source.slice(restoreStart, restoreEnd)
    expect(restoreBody).toContain('product.storeId !== store.id || product.archived')
    expect(restoreBody).toContain('variant.archived')
    expect(restoreBody).toContain('احتفظنا بالسلة ولم نحذفها')
    expect(restoreBody).toContain('cart.storeId !== store.id')
    expect(restoreBody).toContain('db.customers.get(cart.customerId)')
    expect(restoreBody).toContain('Number.isSafeInteger(cart.discount)')
    expect(restoreBody).toContain('cart.discount > grossTotal')
    expect(restoreBody).toContain("filter((item) => !item.archived)")
    expect(restoreBody.indexOf('setLines(restored)')).toBeGreaterThan(restoreBody.indexOf('if (restored.length !== cart.lines.length)'))
    expect(restoreBody.indexOf('db.suspendedCarts.delete(cart.id)')).toBeGreaterThan(restoreBody.indexOf('if (restored.length !== cart.lines.length)'))
    expect(restoreBody.indexOf('setLines(restored)')).toBeGreaterThan(restoreBody.indexOf('db.suspendedCarts.delete(cart.id)'))
  })

  it('يرفض تحديث كمية أو سعر غير آمن في سلة البيع قبل تغيير الحالة', () => {
    const updateStart = source.indexOf('function updateLine(index: number, patch: Partial<CartLine>)')
    const updateEnd = source.indexOf('const handleBarcode', updateStart)
    const updateBody = source.slice(updateStart, updateEnd)
    expect(updateBody).toContain('Number.isSafeInteger(nextLine.quantity)')
    expect(updateBody).toContain('Number.isSafeInteger(nextLine.unitPrice)')
    expect(updateBody).toContain('unitQuantity(nextLine.quantity, nextLine.product, nextLine.unit)')
    expect(updateBody).toContain('Number.isSafeInteger(grossTotal)')
  })
  it('لا يستعيد مسودة بيع غير مكتملة إذا كان الصنف مؤرشفاً أو تغيرت خياراته أو وحدته', () => {
    const restoreStart = source.indexOf('async function restorePendingSale()')
    const restoreEnd = source.indexOf('return () => { active = false }', restoreStart)
    const restoreBody = source.slice(restoreStart, restoreEnd)
    expect(restoreBody).toContain('product.archived')
    expect(restoreBody).toContain('variant.archived')
    expect(restoreBody).toContain('activeVariants.length > 0')
    expect(restoreBody).toContain('unitQuantity(line.quantity, product, line.unit)')
    expect(restoreBody).toContain('command.cashPaid + command.creditPaid !== grossTotal - command.discount')
    expect(restoreBody).toContain('لا تنفذها جزئياً')
  })
})

describe('المرحلة العاشرة — سجل فواتير البيع', () => {
  it('loads recent sales only for the active store and excludes restaurant sales', () => {
    expect(source).toContain("db.sales.where('storeId').equals(store.id)")
    expect(source).toContain("item.sourceType !== 'restaurant'")
    expect(source).toContain('سجل آخر')
  })

  it('provides reprint and PDF actions for saved sale records', () => {
    expect(source).toContain('onClick={() => printReceipt(sale)}')
    expect(source).toContain('onClick={() => void shareReceiptPdf(sale)}')
  })

  it('marks cancelled sale documents as cancelled', () => {
    expect(source).toContain("sale.status === 'cancelled' ? 'فاتورة بيع ملغاة' : 'فاتورة بيع'")
    expect(source).toContain('هذه الفاتورة ملغاة ولا تمثل عملية بيع سارية.')
  })
})


describe('واجهة البيع المبسطة للمتاجر غير المطاعم', () => {
  it('keeps customer and split-payment fields within a closed-by-default checkout dialog and discount in the receipt', () => {
    expect(source).toContain('const [paymentOpen, setPaymentOpen] = useState(false)')
    expect(source).toContain('onClick={openPayment}')
    const start = source.indexOf('{paymentOpen && (')
    const end = source.indexOf('<main dir="rtl" className="quick-sale-page', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const dialog = source.slice(start, end)
    expect(dialog).toContain('role="dialog" aria-modal="true"')
    expect(dialog).toContain('pos-payment-recap')
    expect(dialog).not.toContain('value={discount}')
    expect(source.slice(end)).toContain('aria-label="خصم الفاتورة بالريال"')
    expect(source.slice(end)).toContain('value={discount}')
    expect(source).toContain('if (!discountValid) throw new Error')
    expect(source).toContain("store.role === 'owner' && canOpenWorkspaceRoute(store.role, '/reports')")
    expect(dialog).toContain('value={customerId}')
    expect(dialog).toContain('value={cashPaid}')
    expect(dialog).toContain('value={creditPaid}')
    expect(dialog).toContain("paymentMode === 'split'")
    expect(dialog).toContain('onClick={() => void checkout()}')
    expect(source.slice(end)).not.toContain('onClick={() => void checkout()}')
    expect(source.slice(end)).not.toContain('value={cashPaid}')
    expect(source.slice(end)).not.toContain('value={creditPaid}')
  })

  it('keeps suspended-cart save and restore actions available in a separate collapsed section', () => {
    expect(source).toContain('quick-sale-suspended-options')
    expect(source).toContain('السلال المعلقة')
    expect(source).toContain('onClick={suspendCart}')
    expect(source).toContain('onClick={() => void restoreCart(cart)}')
  })

  it('keeps restaurant sales excluded from the retail point-of-sale history', () => {
    expect(source).toContain("item.sourceType !== 'restaurant'")
  })
})


describe('retail checkout visibility', () => {
  it('keeps existing payment amounts and discount visible before opening checkout', () => {
    const paybar = source.indexOf('className="quick-sale-paybar')
    const summary = source.indexOf('توزيع دفع يدوي — راجع المبالغ', paybar)
    const trigger = source.indexOf('onClick={openPayment}', paybar)
    expect(paybar).toBeGreaterThan(-1)
    expect(summary).toBeGreaterThan(paybar)
    expect(trigger).toBeGreaterThan(summary)
    expect(source.slice(paybar, trigger)).toContain("الخصم المدخل: {discount}")
    expect(source.slice(paybar, trigger)).toContain("{cashPaid || '0'}")
    expect(source.slice(paybar, trigger)).toContain("{creditPaid || '0'}")
  })
  it('preserves the original recovered command and exposes its payment fields for review', () => {
    const start = source.indexOf('async function restorePendingSale()')
    const end = source.indexOf('return () => { active = false }', start)
    const restore = source.slice(start, end)
    expect(restore).toContain("setPaymentMode('split')")
    expect(restore).toContain('setRecoveryReady(ready === true)')
    expect(restore).toContain('return false')
    const choose = source.slice(source.indexOf('function choosePayment('), source.indexOf('async function addPaymentCustomer()'))
    expect(choose).toContain('|| hasPendingSale) return')
    expect(source).toContain('disabled={saving || customerSaving || hasPendingSale || !recoveryReady}')
    expect(source).toContain('requireOriginalPending: true')
    expect(source).toContain('if (paymentOpen || checkoutLock.current || customerLock.current || hasPendingSale) return')
  })
  it('offers mobile navigation to a focusable cart', () => {
    expect(source).toContain('id="quick-sale-cart" tabIndex={-1}')
    expect(source).toContain("document.getElementById('quick-sale-cart')")
    expect(source).toContain('cart?.focus({ preventScroll: true })')
  })
})


describe('retail variant dialog responsive layout', () => {
  it('bounds dialog height and keeps the close control outside the scrollable options', () => {
    const start = source.indexOf('{variantPickerProduct && (')
    const end = source.indexOf('<main dir="rtl" className="quick-sale-page', start)
    const dialog = source.slice(start, end)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(dialog).toContain('quick-sale-variant-dialog ui-dialog')
    expect(css).toMatch(/\.ui-dialog\s*\{[^}]*max-height:min\(88dvh,760px\)/)
    expect(dialog).toContain('overflow-y-auto')
    expect(dialog).toContain('grid-cols-1')
    expect(dialog).toContain('sm:grid-cols-2')
    expect(dialog.indexOf('onClick={() => setVariantPickerProduct(null)}')).toBeGreaterThan(-1)
    expect(dialog.indexOf('onClick={() => setVariantPickerProduct(null)}')).toBeLessThan(dialog.indexOf('overflow-y-auto'))
  })
})


describe('direct credit sale entry', () => {
  it('opens payment details and guards credit checkout before committing any sale', () => {
    expect(source).toContain("get('payment') === 'credit'")
    const open = source.slice(source.indexOf('function openPayment()'), source.indexOf('function choosePayment('))
    expect(open).toContain('else if (creditEntry)')
    expect(open).toContain("setPaymentMode('credit')")
    expect(open).toContain("setCashPaid('0'); setCreditPaid(String(total))")
    expect(open).toContain('setPaymentOpen(true)')
    expect(source).toContain("disabled={creditEntry && mode === 'cash'}")
    const start = source.indexOf('async function checkout()')
    const guard = source.indexOf('if (creditEntry && (credit <= 0 || !customerId))', start)
    const commit = source.indexOf('const sale = await executeWithOperationIntent(', start)
    expect(guard).toBeGreaterThan(start)
    expect(commit).toBeGreaterThan(guard)
  })
})
