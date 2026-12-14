export function adenDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Aden',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

/** Reporting periods follow the same Aden calendar as posting dates. */
export function previousAdenDayKey(dateKey: string): string {
  const date = new Date(dateKey + 'T00:00:00+03:00')
  return adenDateKey(new Date(date.getTime() - 86_400_000))
}

export function millisecondsUntilAdenMidnight(now: Date = new Date()): number {
  const start = new Date(adenDateKey(now) + 'T00:00:00+03:00').getTime()
  return Math.max(1, start + 86_400_000 - now.getTime())
}
