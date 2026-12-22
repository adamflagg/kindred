import { afterEach, describe, expect, it, vi } from 'vitest'
import { csvFilename } from './exportFilename'

describe('csvFilename (ruling #65)', () => {
  afterEach(() => vi.useRealTimers())

  it('is <season>-<view>-<camp date>.csv', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-16T05:00:00Z')) // 10:00 pm Oct 15 at camp
    expect(csvFilename(2026, 'Trends: Year-by-Year')).toBe(
      '2026-trends-year-by-year-2026-10-15.csv'
    )
  })
  it('keeps the point in a 2.5-week length, so it never reads "2 to 5 week"', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-22T20:00:00Z'))
    expect(csvFilename(2027, 'Length: 2.5-week')).toBe('2027-length-2.5-week-2026-12-22.csv')
    expect(csvFilename(2027, 'Dr. Total. 5')).toBe('2027-dr-total-5-2026-12-22.csv')
  })
})
