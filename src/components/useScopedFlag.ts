import { useCallback, useState } from 'react'

export interface ScopedFlag {
  scope: string
  value: boolean
}

export function readScopedFlag(state: ScopedFlag | null, scope: string, fallback: boolean): boolean {
  return state?.scope === scope ? state.value : fallback
}

/** A new request/scope is unready immediately, not after an effect has painted.
 * Async callers must still cancel their own obsolete work. */
export function useScopedFlag(scope: string, fallback = false) {
  const [state, setState] = useState<ScopedFlag | null>(null)
  const setFlag = useCallback((value: boolean) => {
    setState(previous => previous?.scope === scope && previous.value === value ? previous : { scope, value })
  }, [scope])
  return [readScopedFlag(state, scope, fallback), setFlag] as const
}
