import { describe, expect, it } from 'vitest'
import { groupInventoryCategories } from './inventorySummary'

describe('inventory category grouping', () => {
  it('preserves original category labels, ordering and counts for mixed catalogues', () => {
    const products = [{category:'أغذية'}, {category:'  '}, {category:' أجهزة '}, {category:' أغذية '}, {}]
    const names = Array.from(new Set(products.map(p => p.category?.trim() || 'غير مصنف')))
    const original = names.map(name => ({name,count:products.filter(p => (p.category?.trim() || 'غير مصنف') === name).length}))
    expect(groupInventoryCategories(products)).toEqual(original)
    expect(groupInventoryCategories([])).toEqual([])
  })
})
