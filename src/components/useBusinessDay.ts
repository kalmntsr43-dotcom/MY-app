import { useSyncExternalStore } from 'react'
import { adenDateKey, millisecondsUntilAdenMidnight } from '../domain/ledger'

// Shared read-model clock; no financial writes or synthetic cash counts.
function subscribe(notify: () => void) {
  let timer: number
  const schedule = () => {
    window.clearTimeout(timer)
    notify()
    timer = window.setTimeout(schedule, Math.min(30_000, millisecondsUntilAdenMidnight()))
  }
  schedule()
  document.addEventListener('visibilitychange', schedule)
  window.addEventListener('focus', schedule)
  window.addEventListener('pageshow', schedule)
  return () => {
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', schedule)
    window.removeEventListener('focus', schedule)
    window.removeEventListener('pageshow', schedule)
  }
}

export function useBusinessDay() {
  return useSyncExternalStore(subscribe, adenDateKey, adenDateKey)
}
