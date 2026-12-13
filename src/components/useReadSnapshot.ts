import { useCallback, useEffect, useState } from 'react'
import { LatestRead } from './latestRead'

interface Snapshot<T> {
  scope: string
  generation: number
  data: T
  loading: boolean
  error: string
}

/** Read-only screen state. Financial commands remain in existing handlers.
 * A failed refresh does not reject a completed financial command or unlock writes.
 */
export function useReadSnapshot<T>(scope: string, initial: T, load: () => Promise<T>, fallback: string) {
  const [gate] = useState(() => new LatestRead())
  const [snapshot, setSnapshot] = useState<Snapshot<T>>(() => ({ scope, generation: 0, data: initial, loading: true, error: '' }))
  const current = snapshot.scope === scope ? snapshot : { scope, generation: snapshot.generation + 1, data: initial, loading: true, error: '' }
  if (snapshot.scope !== scope) setSnapshot(current)
  const generation = current.generation
  const read = useCallback(() => gate.run(load, result => {
    setSnapshot(previous => {
      if (previous.scope !== scope || previous.generation !== generation) return previous
      return result.ok
        ? { scope, generation, data: result.data, loading: false, error: '' }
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
