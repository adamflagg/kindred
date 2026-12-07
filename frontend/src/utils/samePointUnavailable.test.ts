/**
 * MG-8: a season whose registration dates can't be used has no comparison. Every same-point page says so
 * in one line, in Retention's words, instead of quietly comparing with last year's final.
 */
import { describe, it, expect } from 'vitest'
import { samePointUnavailableLine } from './samePointUnavailable'

describe('samePointUnavailableLine', () => {
  it("says the season's dates could not be read", () => {
    expect(
      samePointUnavailableLine(2027, {
        prior_basis: 'unavailable',
        prior_unavailable_reason: 'season_dates_unreadable',
      })
    ).toBe("No comparison: 2027's registration dates couldn't be read.")
  })

  it('says when the season has no registration dates set', () => {
    expect(
      samePointUnavailableLine(2027, {
        prior_basis: 'unavailable',
        prior_unavailable_reason: 'no_registration_anchor',
      })
    ).toBe('No comparison: 2027 has no registration dates set.')
  })

  it.each(['same_point', 'final', null, undefined] as const)(
    'is silent for a %s basis',
    (basis) => {
      expect(samePointUnavailableLine(2027, { prior_basis: basis })).toBeNull()
    }
  )

  it('is silent for the reasons other pages word themselves', () => {
    expect(
      samePointUnavailableLine(2027, {
        prior_basis: 'unavailable',
        prior_unavailable_reason: 'waitlist_not_rebuildable',
      })
    ).toBeNull()
    expect(
      samePointUnavailableLine(2027, {
        prior_basis: 'unavailable',
        prior_unavailable_reason: 'registration_dates_unreadable',
      })
    ).toBeNull()
  })

  it('is silent with no response', () => {
    expect(samePointUnavailableLine(2027, undefined)).toBeNull()
  })
})
