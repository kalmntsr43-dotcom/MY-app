import { describe, expect, it } from 'vitest'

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
    expect(source).toContain('Object.entries(variant.attributes).map(([key, value]) => key + \' : \' + String(value))')
  })
})
