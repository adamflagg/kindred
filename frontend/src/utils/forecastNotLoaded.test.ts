import { describe, expect, it } from 'vitest'
import { forecastNotLoaded } from './forecastNotLoaded'

describe('forecastNotLoaded', () => {
  it.each([
    [['prior'], '2026 could not be loaded, so nothing is compared with it.'],
    [['two_year'], '2025 could not be loaded, so nothing is compared with it.'],
    [['prior', 'two_year'], '2026 and 2025 could not be loaded, so nothing is compared with them.'],
    [
      ['pairing'],
      'The list that matches sessions across seasons could not be loaded, so no session is compared.',
    ],
    [['maxes'], 'Max could not be loaded.'],
    [
      ['maxes', 'prior'],
      '2026 could not be loaded, so nothing is compared with it. Max could not be loaded.',
    ],
  ] as const)('%s', (parts, words) => {
    expect(forecastNotLoaded(2027, { not_loaded: [...parts] })).toBe(words)
  })

  it("says the season's own dates in place of the earlier seasons they would be read by", () => {
    expect(
      forecastNotLoaded(2027, {
        prior_unavailable_reason: 'season_dates_unreadable',
        not_loaded: ['maxes', 'prior'],
      })
    ).toBe("No comparison: 2027's registration dates couldn't be read. Max could not be loaded.")
  })

  it('is silent when everything was read, or no dates are set', () => {
    expect(forecastNotLoaded(2027, { not_loaded: [] })).toBeUndefined()
    expect(
      forecastNotLoaded(2027, { prior_unavailable_reason: 'no_registration_anchor' })
    ).toBeUndefined()
    expect(forecastNotLoaded(2027, null)).toBeUndefined()
  })
})
