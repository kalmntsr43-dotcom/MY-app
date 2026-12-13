import { useSyncExternalStore } from 'react'

const prefix = 'daftar-report-details-v1:'
const eventName = 'daftar:report-details'
const session = new Map<string, boolean>()

export function readReportDetails(storeId: string): boolean {
  if (session.has(storeId)) return session.get(storeId) === true
  try { return window.localStorage.getItem(prefix + storeId) === 'true' } catch { return false }
}

export function writeReportDetails(storeId: string, enabled: boolean) {
  try { window.localStorage.setItem(prefix + storeId, String(enabled)); session.delete(storeId) }
  catch { session.set(storeId, enabled) }
  window.dispatchEvent(new Event(eventName))
}

function subscribe(listener: () => void) {
  window.addEventListener(eventName, listener)
  window.addEventListener('storage', listener)
  return () => { window.removeEventListener(eventName, listener); window.removeEventListener('storage', listener) }
}

export function useReportDetails(storeId: string): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(subscribe, () => readReportDetails(storeId), () => false)
  return [enabled, value => writeReportDetails(storeId, value)]
}
