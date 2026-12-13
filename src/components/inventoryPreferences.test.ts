import { afterEach,beforeEach,describe,it,expect,vi } from 'vitest'
import { getInventoryPreferences,saveInventoryPreferences,resolveStockFilter,sortInventoryView,type StockFilter } from './inventoryPreferences'
beforeEach(()=>{
  const values=new Map<string,string>()
  vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)})
  vi.stubGlobal('window',new EventTarget())
})
afterEach(()=>vi.unstubAllGlobals())
describe('inventory presentation and new-product suggestion',()=>{
  it('persists per store, merges independent options, and preserves original defaults',()=>{
    expect(getInventoryPreferences('a')).toEqual({filter:'all',sort:'original',reorder:0})
    saveInventoryPreferences('a',{filter:'empty'})
    saveInventoryPreferences('a',{sort:'attention',reorder:7})
    expect(getInventoryPreferences('a')).toEqual({filter:'empty',sort:'attention',reorder:7})
    expect(getInventoryPreferences('b')).toEqual({filter:'all',sort:'original',reorder:0})
    saveInventoryPreferences('a',{filter:'all',sort:'original',reorder:0})
    expect(getInventoryPreferences('a')).toEqual(getInventoryPreferences('b'))
  })
  it('rejects invalid updates and uses safe fallbacks for malformed storage',()=>{
    saveInventoryPreferences('a',{reorder:5})
    expect(()=>saveInventoryPreferences('a',{reorder:-1})).toThrow()
    expect(()=>saveInventoryPreferences('a',{reorder:1.5})).toThrow()
    expect(()=>saveInventoryPreferences('a',{filter:'bad' as StockFilter})).toThrow()
    expect(()=>saveInventoryPreferences('',{reorder:5})).toThrow()
    expect(getInventoryPreferences('a').reorder).toBe(5)
    localStorage.setItem('daftar-inventory-view-v1:a','{bad')
    expect(getInventoryPreferences('a')).toEqual({filter:'all',sort:'original',reorder:0})
  })
  it('honors explicit inventory links and all even when a preferred filter differs',()=>{
    expect(resolveStockFilter(null,'empty')).toBe('empty')
    expect(resolveStockFilter('all','empty')).toBe('all')
    expect(resolveStockFilter('attention','empty')).toBe('attention')
  })
  it('sorts a view without changing the original records or dropping rows',()=>{
    const rows=[{name:'ب',rank:2},{name:'ج',rank:0},{name:'أ',rank:1}]
    expect(sortInventoryView(rows,'original',x=>x.rank)).toBe(rows)
    expect(sortInventoryView(rows,'attention',x=>x.rank).map(x=>x.rank)).toEqual([0,1,2])
    expect(sortInventoryView(rows,'name',x=>x.rank).map(x=>x.name)).toEqual(['أ','ب','ج'])
    expect(rows.map(x=>x.rank)).toEqual([2,0,1])
  })
})
