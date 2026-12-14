import { describe, expect, it } from 'vitest'
import type { Product, ProductVariant } from '../../domain/types'
import { buildInventorySummary } from './inventorySummary'

const product: Product = {
  id: 'p1', storeId: 's1', createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z',
  name: 'قميص', quantity: 0, unit: 'piece', unitsPerCarton: 1, stockValue: 0,
  lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 2, archived: false,
}

function variant(overrides: Partial<ProductVariant> & Pick<ProductVariant, 'id'>): ProductVariant {
  const { id, ...rest } = overrides
  return {
    id, storeId: 's1', productId: 'p1',
    createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z',
    attributes: {}, quantity: 0, stockValue: 0, unitCost: 100,
    retailPrice: 150, wholesalePrice: 130, reorderLevel: 2, archived: false,
    ...rest,
  }
}

describe('ملخص مخزون المنتجات ذات الخيارات', () => {
  it('يجمع كميات وتكلفة خيارات المنتج ويحتسب تنبيه النقص من كل خيار', () => {
    const variants = [
      variant({ id: 'v1', size: 'M', quantity: 5, stockValue: 500, reorderLevel: 2 }),
      variant({ id: 'v2', size: 'L', quantity: 1, stockValue: 100, reorderLevel: 2 }),
    ]
    const aggregateParent = { ...product, quantity: 6, stockValue: 600 }
    const summary = buildInventorySummary([aggregateParent], variants)
    expect(summary.totalStockValue).toBe(600)
    expect(summary.lowStockProductCount).toBe(1)
    expect(summary.byProductId.get('p1')).toEqual({
      quantity: 6, stockValue: 600, variantCount: 2, lowStockVariantCount: 1, isLowStock: true, isOutOfStock: false,
    })
  })

  it('يستبعد الخيارات المؤرشفة ولا يكرر رصيد المنتج الأساسي', () => {
    const parentWithVariantAggregate = { ...product, quantity: 4, stockValue: 400 }
    const summary = buildInventorySummary([parentWithVariantAggregate], [
      variant({ id: 'v1', quantity: 4, stockValue: 400 }),
      variant({ id: 'v2', quantity: 99, stockValue: 9900, archived: true }),
    ])
    expect(summary.totalStockValue).toBe(400)
    expect(summary.byProductId.get('p1')?.quantity).toBe(4)
    expect(summary.byProductId.get('p1')?.variantCount).toBe(1)
  })

  it('يحتسب المنتج بلا خيارات وفق حد إعادة الطلب الخاص به', () => {
    const plain = { ...product, quantity: 2, stockValue: 250, reorderLevel: 2 }
    const summary = buildInventorySummary([plain], [])
    expect(summary.totalStockValue).toBe(250)
    expect(summary.lowStockProductCount).toBe(1)
    expect(summary.byProductId.get('p1')?.isLowStock).toBe(true)
  })

  it('يرفض إجمالي قيمة مخزون يتجاوز الحد الحسابي الآمن', () => {
    const invalid = { ...product, stockValue: Number.MAX_SAFE_INTEGER }
    const another = { ...product, id: 'p2', stockValue: 1 }
    expect(() => buildInventorySummary([invalid, another], [])).toThrow('إجمالي قيمة المخزون')
  })
})

it('classifies active positive shortages and empty stock separately, including variants and archived rows', () => {
  const items = [{...product,id:'empty'}, {...product,id:'low',quantity:1}, {...product,id:'healthy',quantity:8}, {...product,id:'archived',archived:true}]
  const summary=buildInventorySummary(items, [])
  expect(summary.lowStockProductCount).toBe(1)
  expect(summary.outOfStockProductCount).toBe(1)
  expect(summary.attentionProductCount).toBe(2)
  expect(summary.byProductId.get('empty')).toMatchObject({isLowStock:false,isOutOfStock:true})
  expect(summary.byProductId.has('archived')).toBe(false)
  const mixed=buildInventorySummary([{...product,quantity:5}], [variant({id:'v1',quantity:5}),variant({id:'v2',quantity:0})])
  expect(mixed.byProductId.get('p1')).toMatchObject({isLowStock:true,isOutOfStock:false})
})

it('INV04-007 treats a physical option as available despite offsetting deficit in another option',()=>{
  const summary=buildInventorySummary([{...product,quantity:-2,stockValue:300}],[
    variant({id:'available',quantity:3,stockValue:300}),
    variant({id:'deficit',quantity:-5,stockValue:0}),
    variant({id:'archived',quantity:10,stockValue:1000,archived:true}),
  ])
  expect(summary).toMatchObject({totalStockValue:300,lowStockProductCount:1,outOfStockProductCount:0,attentionProductCount:1})
  expect(summary.byProductId.get('p1')).toMatchObject({quantity:-2,stockValue:300,variantCount:2,isLowStock:true,isOutOfStock:false})
  const empty=buildInventorySummary([{...product,quantity:0}],[
    variant({id:'empty',quantity:0}),variant({id:'archived',quantity:10,archived:true}),
  ])
  expect(empty).toMatchObject({lowStockProductCount:0,outOfStockProductCount:1,attentionProductCount:1})
})
