import stockSource from '../inventory/inventorySummary?raw'
import readModel from '../../components/useReadSnapshot?raw'
import { describe, expect, it } from 'vitest'
import { summarizeCatalogStock } from '../inventory/inventorySummary'

const files = import.meta.glob(['./ProductsScreen.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const source = files['./ProductsScreen.tsx'] as string

describe('universal product attributes', () => {
  it('allows user-defined properties for any product category', () => {
    expect(source).toContain('خصائص إضافية لأي منتج')
    expect(source).toContain('اسم الخاصية الإضافية')
    expect(source).toContain('قيمة الخاصية الإضافية')
    expect(source).toContain('setAttributeDraft((current) => ({ ...current, [key]: value }))')
  })

  it('prevents blank and duplicate custom property names', () => {
    expect(source).toContain('if (!key || !value)')
    expect(source).toContain('Object.prototype.hasOwnProperty.call(attributeDraft, key)')
  })

  it('preserves custom properties when editing and saving a product', () => {
    expect(source).toContain('setAttributeDraft(product.attributes ?? {})')
    expect(source).toContain('attributes: Object.fromEntries(Object.entries(attributeDraft)')
    expect(source).toContain('حذف الخاصية')
  })
})

describe('universal product variant attributes', () => {
  it('allows user-defined properties for any variant category', () => {
    expect(source).toContain('خصائص مخصصة لهذا الخيار')
    expect(source).toContain('اسم خاصية الخيار')
    expect(source).toContain('قيمة خاصية الخيار')
    expect(source).toContain('setVariantAttributeDraft((current) => ({ ...current, [key]: value }))')
  })

  it('prevents blank and duplicate variant property names', () => {
    expect(source).toContain('Object.prototype.hasOwnProperty.call(variantAttributeDraft, key)')
  })

  it('preserves variant properties when editing and saving a variant', () => {
    expect(source).toContain('Object.entries(variant.attributes ?? {})')
    expect(source).toContain('attributes: Object.fromEntries(Object.entries(variantAttributeDraft)')
    expect(source).toContain('حذف خاصية الخيار')
    expect(source).toContain("Object.entries(variant.attributes).map(([key, value]) => key + ': ' + String(value))")
  })
})


describe('تحسين كتالوج المتاجر غير المطاعم', () => {
  it('shows the stock overview only outside restaurant activity', () => {
    expect(source).toContain('stockOverview.active')
    expect(source).toContain('stockOverview.low')
    expect(source).toContain('stockOverview.out')
    expect(source).toContain("store.activity !== 'restaurant' && (")
    expect(source).toContain('ملخص مخزون المنتجات')
  })

  it('counts only active products and distinguishes low stock from zero stock', () => {
    expect(stockSource).toContain('products.filter(product => !product.archived)')
    expect(stockSource).toContain('!outIds.has(product.id) && (variantParents.has(product.id) ? lowVariantParents.has(product.id) : product.quantity <= product.reorderLevel)')
    expect(stockSource).toContain('variant.quantity <= variant.reorderLevel')
    expect(stockSource).toContain('filter(variant => !variant.archived)')
    expect(stockSource).toContain('variantParents.has(product.id) ? !availableVariantParents.has(product.id) : product.quantity <= 0')
    expect(source).toContain('stockOverview.outIds.has(product.id) ?')
  })

  it('keeps the restaurant barcode scanner section in its original expanded layout', () => {
    expect(source).toContain("store.activity === 'restaurant' ? (")
    expect(source).toContain('<section className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_8px_24px_rgba(16,36,58,0.04)] sm:p-5 dark:border-slate-700 dark:bg-ds-surface">')
    expect(source).toContain('products-barcode-panel')
  })

  it('keeps barcode unit and carton targets available after progressive disclosure', () => {
    expect(source).toContain("setBarcodeTarget('unit')")
    expect(source).toContain("setBarcodeTarget('carton')")
    expect(source).toContain('BarcodeScanner onResult={handleBarcode}')
  })
})

describe('ملخص الكتالوج عند عرض الأرشيف', () => {
  it('keeps archived products out of active, low-stock and out-of-stock totals', () => {
    expect(stockSource).toContain('archived: products.length - active.length')
    expect(stockSource).toContain('const active = products.filter(product => !product.archived)')
    expect(source).toContain('checked={showArchived}')
  })
})
 describe('retail overview loading safety', () => {
  it('does not present unloaded totals as zero', () => {
    expect(source).toContain('const overviewReady = !loading && !loadError')
    expect(readModel).toContain('loading: true, error:')
    expect(readModel).toContain("data: result.data, loading: false, error: ''")
    expect(readModel).toContain('loading: false, error: result.error')
    for (const metric of ['active', 'low', 'out']) {
      expect(source).toContain(`overviewReady ? stockOverview.${metric}.toLocaleString('en-US') : '—'`)
    }
  })
})

 describe('catalog stock classification behavior', () => {
  const product = (id: string, quantity: number, archived = false) => ({ id, quantity, archived, reorderLevel: 2 })
  const variant = (productId: string, quantity: number, archived = false) => ({ productId, quantity, archived, reorderLevel: 2 })
  it('counts a low variant once without double counting the parent balance', () => {
    const result = summarizeCatalogStock([product('a', 10), product('b', 0), product('c', 1), product('d', 1, true)], [variant('a', 1), variant('a', 1), variant('b', 0), variant('d', 0)])
    expect(result).toEqual({ active: 3, low: 2, out: 1, archived: 1, lowIds: new Set(['a', 'c']), outIds: new Set(['b']) })
  })
  it('ignores archived variants and falls back to the parent threshold', () => {
    const result = summarizeCatalogStock([product('a', 10), product('b', 2)], [variant('a', 0, true), variant('b', 0, true)])
    expect(result.lowIds).toEqual(new Set(['b']))
  })
  it('keeps sellable stock visible even when another option has a deficit', () => {
    const result = summarizeCatalogStock([product('a', -2), product('b', -1)], [variant('a', 3), variant('a', -5), variant('b', -1)])
    expect(result).toEqual({active:2,low:1,out:1,archived:0,lowIds:new Set(['a']),outIds:new Set(['b'])})
  })
  it('returns empty counts for an empty catalog', () => {
    expect(summarizeCatalogStock([], [])).toEqual({ active: 0, low: 0, out: 0, archived: 0, lowIds: new Set(), outIds: new Set() })
  })
})
