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
