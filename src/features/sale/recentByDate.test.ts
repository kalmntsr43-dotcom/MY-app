import { expect, it } from 'vitest'
import { recentByDate } from './recentByDate'

it.each([0, 7, 20, 21, 10000])('matches stable receipt ordering with ties and mixed sources for %i rows', count => {
  const rows = Object.freeze(Array.from({ length: count }, (_, id) => ({
    id, createdAt: new Date(1700000000000 + (id * 37) % 83).toISOString(),
    sourceType: id % 5 === 0 ? 'restaurant' : 'counter', cancelled: id % 2 === 1,
  })))
  const include = (row: typeof rows[number]) => row.sourceType !== 'restaurant'
  const reference = rows.filter(include).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20)
  expect(recentByDate(rows, include)).toEqual(reference)
})
