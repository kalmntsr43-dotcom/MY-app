export type DatabaseLifecycleNotice =
  | { type: 'versionchange'; oldVersion: number; newVersion: number | null }
  | { type: 'blocked'; oldVersion: number; newVersion: number | null }

type Listener = (notice: DatabaseLifecycleNotice | null) => void

let currentNotice: DatabaseLifecycleNotice | null = null
const listeners = new Set<Listener>()

export function publishDatabaseLifecycleNotice(notice: DatabaseLifecycleNotice): void {
  currentNotice = notice
  for (const listener of listeners) listener(currentNotice)
}

export function dismissDatabaseLifecycleNotice(): void {
  currentNotice = null
  for (const listener of listeners) listener(null)
}

export function subscribeDatabaseLifecycleNotice(listener: Listener): () => void {
  listeners.add(listener)
  listener(currentNotice)
  return () => listeners.delete(listener)
}
