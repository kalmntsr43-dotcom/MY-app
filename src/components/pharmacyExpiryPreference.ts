import { useSyncExternalStore } from 'react'
export const EXPIRY_NOTICE_DAYS = [30,60,90] as const
export type ExpiryNoticeDays = typeof EXPIRY_NOTICE_DAYS[number]
const prefix = 'daftar-pharmacy-expiry-notice-v1:'
const eventName = 'daftar:pharmacy-expiry-notice'
export function getExpiryNoticeDays(storeId: string): ExpiryNoticeDays {
  if (!storeId.trim()) return 30
  try {
    const value = localStorage.getItem(prefix + storeId)
    return value === '60' ? 60 : value === '90' ? 90 : 30
  } catch { return 30 }
}
export function saveExpiryNoticeDays(storeId: string, value: ExpiryNoticeDays): void {
  if (!storeId.trim() || !EXPIRY_NOTICE_DAYS.includes(value)) throw new Error('مدة متابعة الصلاحية غير صالحة.')
  localStorage.setItem(prefix + storeId,String(value))
  window.dispatchEvent(new Event(eventName))
}
function subscribe(listener: () => void) {
  window.addEventListener(eventName,listener)
  window.addEventListener('storage',listener)
  return () => { window.removeEventListener(eventName,listener); window.removeEventListener('storage',listener) }
}
export function useExpiryNoticeDays(storeId: string): ExpiryNoticeDays {
  return useSyncExternalStore(subscribe,()=>getExpiryNoticeDays(storeId),()=>30)
}
