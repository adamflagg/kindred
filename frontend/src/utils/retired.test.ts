import { describe, expect, it } from 'vitest'

import { isRetired, liveOnly, retiredSinceDate } from './retired'

// PERSON-RETIRE (owner ruling OD-08 = a, "the mix"): a record CampMinder stops returning keeps its row with
// `retired_at` stamped. One helper decides "retired?" for every surface, so a picker that hides it and a page
// that marks it can never disagree about which rows those are.
describe('isRetired', () => {
  it('reads an empty, null or missing retired_at as live', () => {
    expect(isRetired('')).toBe(false)
    expect(isRetired(null)).toBe(false)
    expect(isRetired(undefined)).toBe(false)
    expect(isRetired('   ')).toBe(false)
  })

  it('reads any stamp as retired', () => {
    expect(isRetired('2026-11-03 10:12:00.000Z')).toBe(true)
    expect(isRetired('2026-11-03')).toBe(true)
  })
})

describe('liveOnly', () => {
  it('drops retired rows and keeps live ones in order, including rows with no retired_at field', () => {
    const rows = [
      { cm_id: 1, retired_at: '' },
      { cm_id: 2, retired_at: '2026-09-14 10:00:00.000Z' },
      { cm_id: 3 },
      { cm_id: 4, retired_at: null },
    ]
    expect(liveOnly(rows).map((r) => r.cm_id)).toEqual([1, 3, 4])
  })
})

describe('retiredSinceDate', () => {
  it('formats a PocketBase stamp as "Nov 3, 2026" on camp time', () => {
    expect(retiredSinceDate('2026-11-03 18:00:00.000Z')).toBe('Nov 3, 2026')
  })

  it('reads the day on camp time, not UTC: 03:00Z on Nov 4 is still the evening of Nov 3 at camp', () => {
    expect(retiredSinceDate('2026-11-04 03:00:00.000Z')).toBe('Nov 3, 2026')
  })

  it('reads an ISO "T" stamp the same way', () => {
    expect(retiredSinceDate('2026-11-03T18:00:00.000Z')).toBe('Nov 3, 2026')
  })

  it('reads a bare day as that day, never shifting it', () => {
    expect(retiredSinceDate('2026-09-14')).toBe('Sep 14, 2026')
  })

  it('returns anything unreadable unchanged rather than inventing a date', () => {
    expect(retiredSinceDate('soon')).toBe('soon')
  })
})
