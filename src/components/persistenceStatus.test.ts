import { it, expect } from 'vitest'
import { createPersistenceStatus } from './persistenceStatus'

it('keeps failed data writes visible across session saves and only notifies live subscribers on change', () => {
  const status = createPersistenceStatus()
  const events: (string | null)[] = []
  const unsubscribe = status.subscribe(() => events.push(status.read()))
  status.update('data', 'quota')
  status.update('session', null)
  status.update('data', 'quota')
  status.update('session', 'session failed')
  expect(status.read()).toBe('quota')
  status.update('data', null)
  status.update('session', null)
  unsubscribe()
  status.update('session', 'expired')
  expect(events).toEqual(['quota', 'session failed', null])
  expect(createPersistenceStatus().read()).toBeNull()
})
