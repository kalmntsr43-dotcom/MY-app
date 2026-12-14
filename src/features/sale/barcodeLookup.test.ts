import { describe, expect, it } from 'vitest'
import type { Product } from '../../domain/types'
import { createProductBarcodeLookup, findProductBarcodeMatch, findProductBarcodeMatches } from './barcodeLookup'

const products: Product[] = [
  {
    id: 'p1', storeId: 's1', name: 'ماء', unit: 'piece', quantity: 20,
    unitsPerCarton: 12, stockValue: 1000, lastKnownCost: 50, retailPrice: 70,
    wholesalePrice: 60, reorderLevel: 2, archived: false, barcode: 'UNIT-1',
    unitBarcode: 'UNIT-1', cartonBarcode: 'CARTON-1',
    createdAt: '2026-12-01', updatedAt: '2026-12-01',
  },
  {
    id: 'p2', storeId: 's1', name: 'بن', unit: 'gram', quantity: 5000,
    unitsPerCarton: 1, stockValue: 5000, lastKnownCost: 1000, retailPrice: 1400,
    wholesalePrice: 1200, reorderLevel: 500, archived: false, barcode: 'COFFEE-1',
    unitBarcode: 'COFFEE-1',
    createdAt: '2026-12-01', updatedAt: '2026-12-01',
  },
]

describe('ربط باركود المنتج بوحدة البيع الصحيحة', () => {
  it('يتعرف على باركود الحبة كوحدة أساسية', () => {
    expect(findProductBarcodeMatch(products, 'UNIT-1')).toMatchObject({ product: { id: 'p1' }, unit: 'piece' })
  })

  it('يتعرف على باركود الكرتون ويحدد وحدة الكرتون', () => {
    expect(findProductBarcodeMatch(products, ' CARTON-1 ')).toMatchObject({ product: { id: 'p1' }, unit: 'carton' })
  })

  it('يتعرف على الباركود القديم ويحافظ على التوافق', () => {
    expect(findProductBarcodeMatch(products, 'COFFEE-1')).toMatchObject({ product: { id: 'p2' }, unit: 'kilogram' })
  })

  it('يرفض الرمز الفارغ أو غير المعروف', () => {
    expect(findProductBarcodeMatch(products, '  ')).toBeUndefined()
    expect(findProductBarcodeMatch(products, 'UNKNOWN')).toBeUndefined()
  })
})

it('INV04-006 refuses ambiguous legacy unit/carton codes and duplicated cross-product codes',()=>{
  const ambiguous={...products[0],barcode:'CARTON-1'}
  expect(findProductBarcodeMatches([ambiguous],'CARTON-1')).toHaveLength(2)
  expect(findProductBarcodeMatch([ambiguous],'CARTON-1')).toBeUndefined()
  const duplicate={...products[1],barcode:'UNIT-1'}
  expect(findProductBarcodeMatch([products[0],duplicate],'UNIT-1')).toBeUndefined()
  expect(findProductBarcodeMatch([products[0],{...duplicate,archived:true}],'UNIT-1')).toMatchObject({product:{id:'p1'},unit:'piece'})
  expect(findProductBarcodeMatches(products,'UNIT-1')).toHaveLength(1)
})

describe('PERF10 indexed scanner lookup', () => {
  it('preserves order, ambiguity, legacy aliases, archived exclusions and units', () => {
    const catalog = [
      ...products,
      { ...products[0], id: 'ambiguous', barcode: 'CARTON-1', unitBarcode: 'UNIT-1' },
      { ...products[1], id: 'duplicate', barcode: 'UNIT-1', cartonBarcode: 'CARTON-1' },
      { ...products[0], id: 'archived', archived: true },
      { ...products[0], id: 'trimmed', barcode: ' SPACE ', unitBarcode: 'SPACE' },
    ]
    const lookup = createProductBarcodeLookup(catalog)
    for (const code of ['', ' ', 'UNIT-1', ' CARTON-1 ', 'COFFEE-1', 'UNKNOWN', ' SPACE ', 'unit-1']) {
      expect(lookup(code)).toEqual(findProductBarcodeMatches(catalog, code))
    }
    expect(lookup('CARTON-1')).toHaveLength(3)
    const result = lookup('SPACE')
    expect(result).toHaveLength(1)
    result[0].unit = 'carton'
    expect(lookup('SPACE')[0].unit).toBe('piece')
    expect(createProductBarcodeLookup([])('SPACE')).toEqual([])
  })

  it('does not scan product fields again for repeated reads of a large catalog', () => {
    let reads = 0
    const catalog = Array.from({ length: 10000 }, (_, i) => ({
      ...products[0], id: String(i), barcode: undefined, cartonBarcode: undefined,
      get unitBarcode() { reads++; return 'CODE-' + i },
    }))
    const lookup = createProductBarcodeLookup(catalog)
    expect(reads).toBe(10000)
    for (let i = 0; i < 100; i++) expect(lookup('CODE-9999')[0].product.id).toBe('9999')
    expect(lookup('unknown')).toEqual([])
    expect(reads).toBe(10000)
  })
})
