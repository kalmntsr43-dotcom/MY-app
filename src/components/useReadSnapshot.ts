import { useCallback, useEffect, useState } from 'react'
import { LatestRead } from './latestRead'

interface Snapshot<T> {
  scope: string
  generation: number
  requestKey: string
  gate: LatestRead
  data: T
  loading: boolean
  error: string
}

/** Read-only screen state. Financial commands remain in existing handlers.
 * A failed refresh does not reject a completed financial command or unlock writes.
 */
export function useReadSnapshot<T>(scope: string, initial: T, load: () => Promise<T>, fallback: string, requestKey = scope) {
  const [snapshot, setSnapshot] = useState<Snapshot<T>>(() => ({ scope, requestKey, gate: new LatestRead(), generation: 0, data: initial, loading: true, error: '' }))
  // Changing a filter preserves the last data only within the same store scope.
  // Changing scope drops the old snapshot and owns an independent request gate.
  const changed = snapshot.scope !== scope || snapshot.requestKey !== requestKey
  const current = changed ? { scope, requestKey, gate: new LatestRead(), generation: snapshot.generation + 1, data: snapshot.scope === scope ? snapshot.data : initial, loading: true, error: '' } : snapshot
  if (snapshot.scope !== scope || snapshot.requestKey !== requestKey) setSnapshot(current)
  const { generation, gate } = current
  const read = useCallback(() => gate.run(load, result => {
    setSnapshot(previous => {
      if (previous.scope !== scope || previous.generation !== generation) return previous
      return result.ok
        ? { ...previous, data: result.data, loading: false, error: '' }
        : { ...previous, loading: false, error: result.error }
    })
  }, fallback), [gate, scope, generation, load, fallback])

  const reload = useCallback(async () => {
    setSnapshot(previous => previous.scope === scope && previous.generation === generation ? { ...previous, loading: true, error: '' } : previous)
    await read()
  }, [scope, generation, read])

  useEffect(() => {
    void read()
    return () => gate.invalidate()
  }, [gate, read])

  return { data: current.data, loading: current.loading, loadError: current.error, reload }
}
