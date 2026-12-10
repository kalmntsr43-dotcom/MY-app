import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  dismissDatabaseLifecycleNotice,
  publishDatabaseLifecycleNotice,
  subscribeDatabaseLifecycleNotice,
} from './databaseLifecycle'

afterEach(() => {
  dismissDatabaseLifecycleNotice()
})

describe('database lifecycle notices', () => {
  it('publishes a blocked-upgrade notice to current subscribers', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeDatabaseLifecycleNotice(listener)

    publishDatabaseLifecycleNotice({
      type: 'blocked',
      oldVersion: 9,
      newVersion: 10,
    })

    expect(listener).toHaveBeenLastCalledWith({
      type: 'blocked',
      oldVersion: 9,
      newVersion: 10,
    })
    unsubscribe()
  })

  it('replays the current versionchange notice to a late subscriber', () => {
    publishDatabaseLifecycleNotice({
      type: 'versionchange',
      oldVersion: 9,
      newVersion: 10,
    })
    const listener = vi.fn()

    const unsubscribe = subscribeDatabaseLifecycleNotice(listener)

    expect(listener).toHaveBeenCalledWith({
      type: 'versionchange',
      oldVersion: 9,
      newVersion: 10,
    })
    unsubscribe()
  })

  it('clears the notice after the database becomes ready', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeDatabaseLifecycleNotice(listener)
    publishDatabaseLifecycleNotice({ type: 'blocked', oldVersion: 9, newVersion: 10 })

    dismissDatabaseLifecycleNotice()

    expect(listener).toHaveBeenLastCalledWith(null)
    unsubscribe()
  })
})
