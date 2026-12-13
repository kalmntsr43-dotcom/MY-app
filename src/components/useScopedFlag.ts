import { useCallback, useState } from 'react'

export interface ScopedFlag {
  scope: string
  value: boolean
  generation?: number
}

export function readScopedFlag(state: ScopedFlag | null, scope: string, fallback: boolean): boolean {
  return state?.scope === scope ? state.value : fallback
}

/** A new request/scope is unready immediately, not after an effect has painted.
 * Async callers must still cancel their own obsolete work. */
export function useScopedFlag(scope: string, fallback = false) {
  const [state, setState] = useState(() => ({ scope, value: fallback, generation: 0 }))
  // Reset synchronously for a changed request, including A → B → A. React
  // discards this render and retries with the new generation before paint.
  if (state.scope !== scope) {
    setState({ scope, value: fallback, generation: state.generation + 1 })
  }
  const generation = state.generation
  const setFlag = useCallback((value: boolean) => {
    setState(previous => previous.scope !== scope || previous.generation !== generation || previous.value === value
      ? previous : { ...previous, value })
  }, [scope, generation])
  return [readScopedFlag(state, scope, fallback), setFlag] as const
}
