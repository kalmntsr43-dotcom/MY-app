import { describe, expect, it } from 'vitest'
import { isStaleDatabaseClientError } from './databaseCompatibility'

describe('stale database client detection', () => {
  it('recognizes the IndexedDB VersionError name', () => {
    expect(isStaleDatabaseClientError({ name: 'VersionError' })).toBe(true)
  })

  it('recognizes the browser lower-version rejection message', () => {
    expect(isStaleDatabaseClientError({
      name: 'DOMException',
      message: 'The requested version (9) is less than the existing version (10).',
    })).toBe(true)
  })

  it('does not misclassify unrelated database or network errors', () => {
    expect(isStaleDatabaseClientError(new Error('Network unavailable'))).toBe(false)
    expect(isStaleDatabaseClientError({ name: 'AbortError', message: 'Operation aborted' })).toBe(false)
    expect(isStaleDatabaseClientError(null)).toBe(false)
  })
})
