import { useCallback, useEffect, useState } from 'react'
import { LatestRead } from './latestRead'

interface OnlineSnapshot<T> {
  key: string
  gate: LatestRead
  data: T
  loading: boolean
  error: string
}

function initialSnapshot<T>(key: string, empty: T): OnlineSnapshot<T> {
  return { key, gate: new LatestRead(), data: empty, loading: true, error: '' }
}

/** Read-only online panels. Disconnect invalidates outstanding responses and
 * clears the displayed data. Reconnect alone does not replay the request. */
export function useOnlineRead<T>(key: string, empty: T, load: () => Promise<T>, failure: string, offline: string, preserveError = false) {
  const [snapshot, setSnapshot] = useState(() => initialSnapshot(key, empty))
  const current = snapshot.key === key ? snapshot : initialSnapshot(key, empty)
  if (snapshot.key !== key) setSnapshot(current)
  const gate = current.gate
  const captureCurrent = useCallback(() => gate.captureCurrent(), [gate])

  useEffect(() => {
    const publishOffline = () => {
      gate.invalidate()
      setSnapshot(previous => previous.gate === gate ? { ...previous, data: empty, loading: false, error: offline } : previous)
    }
    window.addEventListener('offline', publishOffline)
    void gate.run(async () => {
      if (!navigator.onLine) return { online: false as const }
      return { online: true as const, data: await load() }
    }, result => {
      setSnapshot(previous => {
        if (previous.gate !== gate) return previous
        if (!result.ok) return { ...previous, data: empty, loading: false, error: preserveError ? result.error : failure }
        if (!result.data.online) return { ...previous, data: empty, loading: false, error: offline }
        return { ...previous, data: result.data.data, loading: false, error: '' }
      })
    }, failure)
    return () => {
      gate.invalidate()
      window.removeEventListener('offline', publishOffline)
    }
  }, [gate, empty, load, failure, offline, preserveError])

  return { data: current.data, loading: current.loading, error: current.error, captureCurrent }
}
