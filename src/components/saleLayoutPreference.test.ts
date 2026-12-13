import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSaleLayout, saveSaleLayout, getProductPageSize, saveProductPageSize, getTableShortcutCount, saveTableShortcutCount, type SaleLayout, type ProductPageSize, type TableShortcutCount } from './saleLayoutPreference'
beforeEach(()=>{
  const values = new Map<string,string>()
  vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)})
  vi.stubGlobal('window',new EventTarget())
})
afterEach(()=>vi.unstubAllGlobals())
describe('cashier presentation preferences',()=>{
  it('retains the existing default presentation',()=>{
    expect(getSaleLayout('a')).toBe('auto')
    expect(getProductPageSize('a')).toBe(24)
    expect(getTableShortcutCount('a')).toBe(6)
  })
  it('stores and restores each choice independently by shop',()=>{
    saveSaleLayout('a','split')
    saveProductPageSize('a',48)
    saveTableShortcutCount('a',12)
    expect([getSaleLayout('a'),getProductPageSize('a'),getTableShortcutCount('a')]).toEqual(['split',48,12])
    expect([getSaleLayout('b'),getProductPageSize('b'),getTableShortcutCount('b')]).toEqual(['auto',24,6])
    saveSaleLayout('a','auto');saveProductPageSize('a',24);saveTableShortcutCount('a',6)
    expect([getSaleLayout('a'),getProductPageSize('a'),getTableShortcutCount('a')]).toEqual(['auto',24,6])
  })
  it('rejects invalid values and missing store identity without replacing valid settings',()=>{
    saveSaleLayout('a','stack')
    expect(()=>saveSaleLayout('a','invalid' as SaleLayout)).toThrow()
    expect(()=>saveProductPageSize('a',999 as ProductPageSize)).toThrow()
    expect(()=>saveTableShortcutCount('a',0 as TableShortcutCount)).toThrow()
    expect(()=>saveSaleLayout('','split')).toThrow()
    expect(getSaleLayout('a')).toBe('stack')
    expect(getProductPageSize('a')).toBe(24)
    expect(getTableShortcutCount('a')).toBe(6)
  })
  it('falls back safely on malformed persisted values and propagates write failures',()=>{
    localStorage.setItem('daftar-sale-layout-v1:a','wrong')
    localStorage.setItem('daftar-sale-page-size-v1:a','-1')
    localStorage.setItem('daftar-restaurant-table-shortcuts-v1:a','9999')
    expect([getSaleLayout('a'),getProductPageSize('a'),getTableShortcutCount('a')]).toEqual(['auto',24,6])
    vi.stubGlobal('localStorage',{getItem:()=>{throw Error('unavailable')},setItem:()=>{throw Error('unavailable')}})
    expect(getSaleLayout('a')).toBe('auto')
    expect(()=>saveSaleLayout('a','split')).toThrow('unavailable')
  })
})
