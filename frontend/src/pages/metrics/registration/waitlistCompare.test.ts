/**
 * The Waitlist tab has no comparison while registration is live (PM-8 A): a past waitlist can't be
 * rebuilt for a day. After the season it compares with the compare year's final, as before.
 */
import { describe, it, expect } from 'vitest'
import { waitlistCompareView } from './waitlistCompare'

describe('waitlistCompareView', () => {
  it('drops the comparison while the season is live, and says why once, plainly', () => {
    const view = waitlistCompareView(2025, { prior_basis: 'unavailable' }, 2026)
    expect(view.comparable).toBe(false)
    expect(view.line).toBe("No comparison: a past waitlist can't be rebuilt for a day.")
  })

  it("compares with the compare year's final after the season", () => {
    const view = waitlistCompareView(2025, { prior_basis: 'final' }, 2026)
    expect(view.comparable).toBe(true)
    expect(view.line).toBeNull()
  })

  it('says nothing without a compare year', () => {
    expect(waitlistCompareView(null, undefined, 2026)).toEqual({
      comparable: false,
      offersComparable: false,
      line: null,
    })
  })

  it('keeps comparing while the compare year loads, so its busy cue still shows', () => {
    expect(waitlistCompareView(2025, undefined, 2026)).toEqual({
      comparable: true,
      offersComparable: true,
      line: null,
    })
  })

  it("says the season's dates could not be read, not that a waitlist can't be rebuilt (MG-8)", () => {
    const view = waitlistCompareView(
      2025,
      { prior_basis: 'unavailable', prior_unavailable_reason: 'season_dates_unreadable' },
      2026
    )
    expect(view.comparable).toBe(false)
    expect(view.line).toBe("No comparison: 2026's registration dates couldn't be read.")
  })

  it('says when the season has no registration dates set (MG-8)', () => {
    const view = waitlistCompareView(
      2025,
      { prior_basis: 'unavailable', prior_unavailable_reason: 'no_registration_anchor' },
      2026
    )
    expect(view.comparable).toBe(false)
    expect(view.line).toBe('No comparison: 2026 has no registration dates set.')
  })

  it('compares the offers only when the compare year recorded them', () => {
    const view = (offers_recorded: boolean | null) =>
      waitlistCompareView(2025, { prior_basis: 'final', offers_recorded }, 2026)
    expect(view(true).offersComparable).toBe(true)
    // A response that does not say: compare as before
    expect(view(null).offersComparable).toBe(true)
    expect(view(false)).toEqual({ comparable: true, offersComparable: false, line: null })
  })
})

describe("waitlistCompareView — a length one season did not run (Today's words)", () => {
  const length = (primary?: boolean) => ({
    duration: '2.5-week',
    primary: { length_not_run: primary },
  })

  it('says last year ran none, ahead of the waitlist line, and compares nothing', () => {
    const view = waitlistCompareView(
      2025,
      { prior_basis: 'final', length_not_run: true },
      2026,
      length()
    )
    expect(view).toMatchObject({ comparable: false, line: 'No 2.5-week program in 2025' })
  })

  it('says this season ran none, the other way round', () => {
    const view = waitlistCompareView(2025, { prior_basis: 'final' }, 2026, length(true))
    expect(view).toMatchObject({ comparable: false, line: 'No 2.5-week program in 2026' })
  })

  it('compares a length both seasons ran, as before', () => {
    const view = waitlistCompareView(2025, { prior_basis: 'final' }, 2026, length(false))
    expect(view).toMatchObject({ comparable: true, line: null })
  })
})
