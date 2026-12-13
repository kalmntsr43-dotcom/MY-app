import { useSyncExternalStore } from 'react'

export const STOCK_FILTERS = ['all','attention','low','empty'] as const
export type StockFilter = typeof STOCK_FILTERS[number]
export const STOCK_SORTS = ['original','name','attention'] as const
export type StockSort = typeof STOCK_SORTS[number]
export const MAX_SUGGESTED_REORDER = 1000000
const prefix = 'daftar-inventory-view-v1:'
const eventName = 'daftar:inventory-view'
export type InventoryPreferences = { filter: StockFilter; sort: StockSort; reorder: number }
const defaults: InventoryPreferences = { filter:'all', sort:'original', reorder:0 }
function normalize(raw: unknown): InventoryPreferences {
  const value = raw && typeof raw === 'object' ? raw as Partial<InventoryPreferences> : {}
  const reorder = value.reorder
  return {
    filter: STOCK_FILTERS.includes(value.filter as StockFilter) ? value.filter as StockFilter : defaults.filter,
    sort: STOCK_SORTS.includes(value.sort as StockSort) ? value.sort as StockSort : defaults.sort,
    reorder: typeof reorder === 'number' && Number.isSafeInteger(reorder) && reorder >= 0 && reorder <= MAX_SUGGESTED_REORDER ? reorder : defaults.reorder,
  }
}
function readRaw(storeId: string): string {
  try { return storeId.trim() ? localStorage.getItem(prefix+storeId) ?? '' : '' }
  catch { return '' }
}
export function getInventoryPreferences(storeId: string): InventoryPreferences {
  return decode(readRaw(storeId))
}
function decode(raw: string): InventoryPreferences {
  try { return normalize(JSON.parse(raw)) } catch { return {...defaults} }
}
export function saveInventoryPreferences(storeId: string, patch: Partial<InventoryPreferences>) {
  if (!storeId.trim()) throw new Error('معرف المحل غير صالح.')
  const next = {...getInventoryPreferences(storeId), ...patch}
  const valid = normalize(next)
  if (valid.filter !== next.filter || valid.sort !== next.sort || valid.reorder !== next.reorder) throw new Error('تحقق من إعدادات المخزون.')
  localStorage.setItem(prefix+storeId,JSON.stringify(valid))
  window.dispatchEvent(new Event(eventName))
}
function subscribe(listener: () => void) {
  window.addEventListener(eventName,listener)
  window.addEventListener('storage',listener)
  return () => { window.removeEventListener(eventName,listener); window.removeEventListener('storage',listener) }
}
export function useInventoryPreferences(storeId: string): InventoryPreferences {
  return decode(useSyncExternalStore(subscribe,()=>readRaw(storeId),()=>''))
}
export function resolveStockFilter(explicit: string | null, preferred: StockFilter): StockFilter {
  return STOCK_FILTERS.includes(explicit as StockFilter) ? explicit as StockFilter : preferred
}
export function sortInventoryView<T extends {name:string}>(rows: T[], sort: StockSort, priority: (row:T)=>number): T[] {
  if (sort === 'original') return rows
  return [...rows].sort((a,b)=>(sort==='attention' ? priority(a)-priority(b) : 0) || a.name.localeCompare(b.name,'ar'))
}
