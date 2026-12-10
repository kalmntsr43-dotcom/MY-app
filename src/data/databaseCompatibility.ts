export function isStaleDatabaseClientError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false

  const candidate = error as { name?: unknown; message?: unknown }
  if (candidate.name === 'VersionError') return true
  if (typeof candidate.message !== 'string') return false

  return /requested version\s*\(?\d+\)?\s*is less than (?:the\s+)?existing version\s*\(?\d+\)?/i.test(candidate.message)
}
