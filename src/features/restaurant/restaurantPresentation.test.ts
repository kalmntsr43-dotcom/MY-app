import { describe, expect, it } from 'vitest'
import { formatPortionCount } from './restaurantPresentation'

describe('restaurant portion count presentation', () => {
  it.each([[0, 'لا توجد حصص'], [1, 'حصة واحدة'], [2, 'حصتان'], [3, '3 حصص'], [10, '10 حصص'], [11, '11 حصة'], [20, '20 حصة']] as const)('formats %i portions', (count, label) => {
    expect(formatPortionCount(count)).toBe(label)
  })
})
