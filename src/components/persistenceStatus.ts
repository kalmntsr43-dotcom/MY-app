// A successful settings write must never clear a separate failed data write.
export function createPersistenceStatus() {
  const errors = { session: null, data: null } as Record<'session' | 'data', string | null>
  const listeners = new Set<() => void>()
  const read = () => errors.data ?? errors.session
  return {
    read,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    update(key: keyof typeof errors, message: string | null) {
      const previous = read()
      errors[key] = message
      if (previous !== read()) listeners.forEach(listener => listener())
    },
  }
}
