import { useSyncExternalStore } from 'react'

export type SaleLayout = 'auto' | 'split' | 'stack'
const prefix = 'daftar-sale-layout-v1:'
const changeEvent = 'daftar:sale-layout'
export function getSaleLayout(storeId: string): SaleLayout {
  if (!storeId.trim()) return 'auto'
  try {
    const saved = localStorage.getItem(prefix + storeId)
    return saved === 'split' || saved === 'stack' ? saved : 'auto'
  } catch { return 'auto' }
}
export function saveSaleLayout(storeId: string, value: SaleLayout): void {
  if (!storeId.trim() || !['auto','split','stack'].includes(value)) throw new Error('إعداد عرض البيع غير صالح.')
  localStorage.setItem(prefix + storeId, value)
  window.dispatchEvent(new Event(changeEvent))
}
function subscribe(listener: () => void) {
  window.addEventListener(changeEvent, listener)
  window.addEventListener('storage', listener)
  return () => { window.removeEventListener(changeEvent, listener); window.removeEventListener('storage', listener) }
}
export function useSaleLayout(storeId: string): SaleLayout {
  return useSyncExternalStore(subscribe, () => getSaleLayout(storeId), () => 'auto')
}

// Presentation only: these limits never restrict sale quantities or available products.
export const PRODUCT_PAGE_SIZES = [12,24,48] as const
export type ProductPageSize = typeof PRODUCT_PAGE_SIZES[number]
export const TABLE_SHORTCUT_COUNTS = [4,6,8,12,16,20] as const
export type TableShortcutCount = typeof TABLE_SHORTCUT_COUNTS[number]

function readNumberPreference<T extends number>(storeId: string, key: string, choices: readonly T[], fallback: T): T {
  if (!storeId.trim()) return fallback
  try {
    const raw = localStorage.getItem(key + storeId)
    return choices.find(value => String(value) === raw) ?? fallback
  } catch { return fallback }
}
function saveNumberPreference<T extends number>(storeId: string, key: string, choices: readonly T[], value: T) {
  if (!storeId.trim() || !choices.includes(value)) throw new Error('قيمة تخصيص العرض غير صالحة.')
  localStorage.setItem(key + storeId, String(value))
  window.dispatchEvent(new Event(changeEvent))
}
const pagePrefix = 'daftar-sale-page-size-v1:'
const tablePrefix = 'daftar-restaurant-table-shortcuts-v1:'
export function getProductPageSize(storeId: string): ProductPageSize {
  return readNumberPreference(storeId,pagePrefix,PRODUCT_PAGE_SIZES,24)
}
export function saveProductPageSize(storeId: string,value: ProductPageSize) {
  saveNumberPreference(storeId,pagePrefix,PRODUCT_PAGE_SIZES,value)
}
export function getTableShortcutCount(storeId: string): TableShortcutCount {
  return readNumberPreference(storeId,tablePrefix,TABLE_SHORTCUT_COUNTS,6)
}
export function saveTableShortcutCount(storeId: string,value: TableShortcutCount) {
  saveNumberPreference(storeId,tablePrefix,TABLE_SHORTCUT_COUNTS,value)
}
export function useProductPageSize(storeId: string): ProductPageSize {
  return useSyncExternalStore(subscribe,()=>getProductPageSize(storeId),()=>24)
}
export function useTableShortcutCount(storeId: string): TableShortcutCount {
  return useSyncExternalStore(subscribe,()=>getTableShortcutCount(storeId),()=>6)
}
