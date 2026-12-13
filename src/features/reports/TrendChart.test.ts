import { describe, expect, it } from 'vitest'
import { chartSegments } from './chartSegments'

describe('plotting the reported series', () => {
  it('retains actual zero and negative amounts and splits missing cost intervals', () => {
    expect(chartSegments([null, 0, -130, null, null, 80, null])).toEqual([
      [{ index: 1, value: 0 }, { index: 2, value: -130 }],
      [{ index: 5, value: 80 }],
    ])
  })
  it('does not draw a line for an unavailable series', () => {
    expect(chartSegments([null, null])).toEqual([])
    expect(chartSegments([])).toEqual([])
  })
})
