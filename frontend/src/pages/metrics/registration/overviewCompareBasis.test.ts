/**
 * What Overview says about its comparison year (decision 7, PR 7): "vs same point" while the
 * season is live, "vs final" after. Numbered notes, never hover text (decision 11).
 */
import { describe, it, expect } from 'vitest'
import {
  describeCompareBasis,
  describeGeoCompareBasis,
  samePointUnavailable,
} from './overviewCompareBasis'

const samePoint = {
  prior_basis: 'same_point' as const,
  day_offset: 110,
  prior_day_offset: 110,
  as_of_date: '2025-03-02',
  total_waitlisted: null,
}

describe('describeCompareBasis', () => {
  it('reads "vs same point" with the day the compare year was read through', () => {
    const basis = describeCompareBasis(2025, samePoint)
    expect(basis?.label).toBe('vs same point')
    expect(basis?.text).toContain('2025 as it stood on Mar 2, 2025')
    expect(basis?.pending).toBe(false)
    expect(basis?.waitlistComparable).toBe(false)
  })

  it('notes that the compare year is rebuilt from registration dates and has no waitlist', () => {
    const basis = describeCompareBasis(2025, samePoint)
    expect(basis?.notes).toHaveLength(1)
    expect(basis?.notes[0]?.text).toMatch(/registered by Mar 2, 2025 and not cancelled by then/)
    expect(basis?.notes[0]?.text).toMatch(/waitlist/i)
  })

  it('adds the two-day note on an opening day, where the prior is read through the next day', () => {
    const basis = describeCompareBasis(2025, {
      ...samePoint,
      day_offset: 7,
      prior_day_offset: 8,
      as_of_date: '2024-11-27',
    })
    expect(basis?.notes).toHaveLength(2)
    expect(basis?.notes[1]?.text).toMatch(/opening day and the next day/)
    expect(basis?.pending).toBe(false)
  })

  it('waits a day on the priority date itself (ruling 9)', () => {
    const basis = describeCompareBasis(2025, {
      ...samePoint,
      day_offset: 0,
      prior_day_offset: 1,
      as_of_date: '2024-11-13',
    })
    expect(basis?.pending).toBe(true)
  })

  it('reads "vs final" once the season is over', () => {
    const basis = describeCompareBasis(2025, {
      prior_basis: 'final',
      day_offset: null,
      prior_day_offset: null,
      as_of_date: null,
      total_waitlisted: 40,
    })
    expect(basis?.label).toBe('vs final')
    expect(basis?.text).toContain("2025's final numbers")
    expect(basis?.notes).toEqual([])
    expect(basis?.waitlistComparable).toBe(true)
  })

  it('says nothing when there is no comparison', () => {
    expect(describeCompareBasis(null, samePoint)).toBeNull()
    expect(describeCompareBasis(2025, undefined)).toBeNull()
  })
})

describe('describeCompareBasis note numbers', () => {
  it('numbers its notes from the first free number on the page', () => {
    const basis = describeCompareBasis(
      2025,
      {
        prior_basis: 'same_point',
        day_offset: 0,
        prior_day_offset: 1,
        as_of_date: '2024-11-13',
        total_waitlisted: null,
      },
      3
    )
    expect(basis?.notes.map((n) => n.n)).toEqual([3, 4])
  })
})

describe('describeGeoCompareBasis (PM-8 A: Geo moves to the same day)', () => {
  it('reads "vs same point" in Overview\'s grammar, with a note on how the compare year is rebuilt', () => {
    const basis = describeGeoCompareBasis(2025, samePoint, 1)
    expect(basis?.label).toBe('vs same point')
    expect(basis?.text).toBe(
      'Compared with 2025 as it stood on Mar 2, 2025, the same registration day as today.'
    )
    expect(basis?.notes).toHaveLength(1)
    expect(basis?.notes[0]?.text).toMatch(/registered by Mar 2, 2025 and not cancelled by then/)
    // Geo has no waitlist figure: its note never mentions one
    expect(basis?.notes[0]?.text).not.toMatch(/waitlist/i)
  })

  it('reads "vs final" once the season is over', () => {
    const basis = describeGeoCompareBasis(2025, {
      prior_basis: 'final',
      day_offset: null,
      prior_day_offset: null,
      as_of_date: null,
    })
    expect(basis?.label).toBe('vs final')
    expect(basis?.notes).toEqual([])
  })
})

describe('samePointUnavailable (MG-8)', () => {
  const unreadable = {
    prior_basis: 'unavailable' as const,
    prior_unavailable_reason: 'season_dates_unreadable' as const,
  }

  it('gives the page its one line and withholds the comparison year', () => {
    const comp = { ...samePoint, ...unreadable, total_enrolled: 99 }
    const read = samePointUnavailable(2026, comp)
    expect(read.line).toBe("No comparison: 2026's registration dates couldn't be read.")
    expect(read.comparison).toBeUndefined()
  })

  it('hands a real comparison through untouched', () => {
    const read = samePointUnavailable(2026, samePoint)
    expect(read.line).toBeNull()
    expect(read.comparison).toBe(samePoint)
  })

  it('hands a missing response through as missing', () => {
    expect(samePointUnavailable(2026, undefined)).toEqual({ line: null, comparison: undefined })
  })

  describe('with a length picked', () => {
    const length = (primary?: { length_not_run?: boolean }) => ({
      duration: '2.5-week',
      primary: { year: 2027, ...primary },
      compareYear: 2026,
    })

    it('says a length last year did not run is no program there, and withholds the comparison', () => {
      const comp = { ...samePoint, length_not_run: true, total_enrolled: 0 }
      const read = samePointUnavailable(2027, comp, length())
      expect(read.line).toBe('No 2.5-week program in 2026')
      expect(read.comparison).toBeUndefined()
    })

    it('says it the other way round, when this season did not run it', () => {
      const read = samePointUnavailable(2027, samePoint, length({ length_not_run: true }))
      expect(read.line).toBe('No 2.5-week program in 2027')
      expect(read.comparison).toBeUndefined()
    })

    it('hands a comparison of a length both seasons ran through untouched', () => {
      const read = samePointUnavailable(2027, samePoint, length())
      expect(read.line).toBeNull()
      expect(read.comparison).toBe(samePoint)
    })

    it('keeps the dates line when the dates are the reason', () => {
      const read = samePointUnavailable(
        2027,
        { ...samePoint, ...unreadable, length_not_run: true },
        length()
      )
      expect(read.line).toBe("No comparison: 2027's registration dates couldn't be read.")
    })
  })
})
