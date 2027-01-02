import { describe, expect, it } from 'vitest'
import type { RetentionMetrics, RetentionRateBarItem } from '../types/metrics'
import {
  SMALL_BASE_CAMPERS,
  changeArrow,
  changeInk,
  describeRetentionBasis,
  firstSummerPairKeys,
  formatSignedPoints,
  isSmallBase,
  pointsBetween,
  regionPriorBars,
  retentionUnavailableText,
  sessionPairKeys,
  withPriorRates,
} from './retentionCompare'
import { DELTA_INK } from './deltaTokens'
import type { SessionLineageMap } from './sessionLineage'
import { lineageMap } from '../test/lineageFixtures'

const bar = (name: string, rate: number, base = 100, id?: number): RetentionRateBarItem => ({
  name,
  retentionRate: rate,
  baseCount: base,
  returnedCount: Math.round(rate * base),
  ...(id !== undefined ? { id } : {}),
})

function prior(extra: Partial<RetentionMetrics>): RetentionMetrics {
  return {
    base_year: 2024,
    compare_year: 2025,
    base_year_total: 2250,
    returned_count: 1179,
    overall_retention_rate: 0.524,
    by_gender: [],
    by_grade: [],
    by_session: [],
    by_years_at_camp: [],
    ...extra,
  }
}

describe('the small-row rule (#91)', () => {
  it('is one constant: under 30 base-season campers is small', () => {
    expect(SMALL_BASE_CAMPERS).toBe(30)
    expect(isSmallBase(29)).toBe(true)
    expect(isSmallBase(30)).toBe(false)
  })
})

describe('changeInk', () => {
  it('judges the colour on the one-decimal change, as the arrow is judged', () => {
    // "0.0" in green or red would say a change the figure does not show
    expect(changeInk(0.03)).toBe(DELTA_INK.neutral)
    expect(changeInk(-0.04)).toBe(DELTA_INK.neutral)
    expect(changeInk(0.06)).toBe(DELTA_INK.good)
    expect(changeInk(-0.06)).toBe(DELTA_INK.bad)
  })
})

describe('points', () => {
  it('reads a change of rates in points, one decimal, with a true minus', () => {
    expect(pointsBetween(0.545, 0.524)).toBeCloseTo(2.1, 5)
    expect(pointsBetween(0.6, null)).toBeNull()
    expect(formatSignedPoints(1.94)).toBe('+1.9 pts')
    expect(formatSignedPoints(-6.1)).toBe('−6.1 pts')
    expect(formatSignedPoints(0.04)).toBe('0.0 pts')
    expect(changeArrow(1.9)).toBe('▲ ')
    expect(changeArrow(-0.2)).toBe('▼ ')
    expect(changeArrow(0.04)).toBe('')
  })
})

describe('an unreadable viewed season (MG-8)', () => {
  it("says the season's dates could not be read, in the same line", () => {
    const unreadable = prior({
      prior_basis: 'unavailable',
      prior_unavailable_reason: 'season_dates_unreadable',
    })
    expect(retentionUnavailableText(unreadable, 2026)).toBe(
      "No comparison: 2026's registration dates couldn't be read."
    )
  })

  it('says when the season has no registration dates set', () => {
    const unset = prior({
      prior_basis: 'unavailable',
      prior_unavailable_reason: 'no_registration_anchor',
    })
    expect(retentionUnavailableText(unset, 2026)).toBe(
      'No comparison: 2026 has no registration dates set.'
    )
  })
})

describe('an unreadable comparison year', () => {
  it('has no basis, and says why in one line', () => {
    const unreadable = prior({
      prior_basis: 'unavailable',
      prior_unavailable_reason: 'registration_dates_unreadable',
    })
    expect(
      describeRetentionBasis(unreadable, { year: 2026, base: 2400, returned: 1308 })
    ).toBeNull()
    expect(retentionUnavailableText(unreadable, 2026)).toBe(
      "No comparison: 2025's registration dates couldn't be read."
    )
  })

  it('says nothing for a readable comparison', () => {
    expect(retentionUnavailableText(prior({ prior_basis: 'final' }), 2026)).toBeNull()
    expect(retentionUnavailableText(undefined, 2026)).toBeNull()
  })
})

describe('describeRetentionBasis (#86)', () => {
  it('while live says "vs same point last year", with the computed date in the sentence and note 1', () => {
    const basis = describeRetentionBasis(
      prior({
        prior_basis: 'same_point',
        as_of_date: '2025-10-16',
        day_offset: -27,
      }),
      { year: 2026, base: 2400, returned: 1308 }
    )!
    expect(basis.live).toBe(true)
    expect(basis.label).toBe('vs same point last year')
    expect(basis.text).toBe(
      'Compared with 2025 as it stood on Oct 16, 2025, the same registration day as today.'
    )
    expect(basis.notes).toHaveLength(1)
    expect(basis.notes[0]!.n).toBe(1)
    expect(basis.notes[0]!.text).toContain(
      'of the 2,400 campers enrolled in 2025, 1,308 are already enrolled for 2026'
    )
    expect(basis.notes[0]!.text).toContain(
      'campers from 2024 who were enrolled by Oct 16, 2025 and not cancelled by then'
    )
  })

  it('numbers its notes from the first free number', () => {
    const basis = describeRetentionBasis(
      prior({ prior_basis: 'final' }),
      { year: 2026, base: 2400, returned: 1400 },
      3
    )!
    expect(basis.notes[0]!.n).toBe(3)
  })

  it('after registration says "vs last year\'s final"', () => {
    const basis = describeRetentionBasis(prior({ prior_basis: 'final' }), {
      year: 2026,
      base: 2400,
      returned: 1400,
    })!
    expect(basis.live).toBe(false)
    expect(basis.label).toBe("vs last year's final")
    expect(basis.text).toBe("Compared with 2025's final numbers.")
    expect(basis.notes[0]!.text).toMatch(/2024 → 2025/)
  })

  it('is nothing until the comparison has loaded', () => {
    expect(describeRetentionBasis(undefined, { year: 2026, base: 1, returned: 1 })).toBeNull()
    expect(describeRetentionBasis(prior({}), { year: 2026, base: 1, returned: 1 })).toBeNull()
  })
})

describe('pairing rows with last year', () => {
  it('pairs by name, and leaves a row last year did not have without a prior', () => {
    const paired = withPriorRates([bar('5', 0.7), bar('6', 0.6)], [bar('5', 0.65)])
    expect(paired[0]!.priorRate).toBe(0.65)
    expect(paired[1]!.priorRate).toBeNull()
  })

  describe('sessions, through the session lineage map', () => {
    // Bars of 2026 (current) against 2025 (prior): the seasons each side's sessions belong to.
    const pairRates = (
      map: SessionLineageMap,
      now: RetentionRateBarItem[],
      then: RetentionRateBarItem[],
      run?: Parameters<typeof sessionPairKeys>[4]
    ) => {
      const { current, prior: priorKey } = sessionPairKeys(map, 2026, 2025, now, run)
      return withPriorRates(now, then, current, priorKey).map((b) => b.priorRate)
    }

    it('pairs a renamed session through its lineage row', () => {
      const map = lineageMap([
        { year: 2025, cm_id: 9100001, key: 'L:a' },
        { year: 2026, cm_id: 9100002, key: 'L:a' },
      ])
      expect(
        pairRates(map, [bar('Session B', 0.7, 100, 9100002)], [bar('Session A', 0.5, 100, 9100001)])
      ).toEqual([0.5])
    })

    it('pairs a kept id', () => {
      const map = lineageMap([
        { year: 2025, cm_id: 9100003 },
        { year: 2026, cm_id: 9100003 },
      ])
      expect(
        pairRates(map, [bar('Session C', 0.7, 100, 9100003)], [bar('Session C', 0.4, 100, 9100003)])
      ).toEqual([0.4])
    })

    it('does not pair a new id by its name', () => {
      const map = lineageMap([
        { year: 2025, cm_id: 9100004 },
        { year: 2026, cm_id: 9100005 },
      ])
      expect(
        pairRates(map, [bar('Session D', 0.7, 100, 9100005)], [bar('Session D', 0.4, 100, 9100004)])
      ).toEqual([null])
    })

    it("pools last year's parts of one program into the row they pair with", () => {
      const map = lineageMap([
        { year: 2025, cm_id: 9100006, key: 'L:t', role: 'part' },
        { year: 2025, cm_id: 9100007, key: 'L:t', role: 'part' },
        { year: 2026, cm_id: 9100008, key: 'L:t' },
      ])
      expect(
        pairRates(
          map,
          [bar('Session E', 0.7, 100, 9100008)],
          [bar('Session E1', 0.5, 20, 9100006), bar('Session E2', 0.2, 20, 9100007)]
        )
      ).toEqual([(10 + 4) / 40])
    })

    describe('a session that runs in parts this year', () => {
      const parts = (year: number, ids: number[]) =>
        ids.map((cm_id) => ({ year, cm_id, key: 'L:4', role: 'part' as const }))
      const east = (rate: number, base = 40) => bar('Session 4 East', rate, base, 9100061)
      const west = (rate: number, base = 40) => bar('Session 4 West', rate, base, 9100062)
      const bothYears = lineageMap([
        ...parts(2025, [9100061, 9100062]),
        ...parts(2026, [9100061, 9100062]),
      ])

      it('compares each part with its own, when each kept its id from last year', () => {
        expect(
          pairRates(bothYears, [east(0.55), west(0.65)], [west(0.6, 10), east(0.5, 30)])
        ).toEqual([0.5, 0.6])
      })

      it('gives a part with no campers to follow last year no rate, not the other part’s', () => {
        expect(pairRates(bothYears, [east(0.55), west(0.65)], [east(0.5, 30)])).toEqual([0.5, null])
      })

      it('adds a third part of last year to the lowest id, as Today does', () => {
        const map = lineageMap([
          ...parts(2025, [9100061, 9100062, 9100063]),
          ...parts(2026, [9100061, 9100062]),
        ])
        const north = bar('Session 4 North', 0.2, 10, 9100063)
        expect(
          pairRates(map, [west(0.65), east(0.55)], [north, east(0.5, 30), west(0.6, 10)])
        ).toEqual([0.6, (2 + 15) / 40])
      })

      it('compares every part with the whole of last year when one has nothing of its own', () => {
        const map = lineageMap([...parts(2025, [9100061]), ...parts(2026, [9100061, 9100062])])
        expect(pairRates(map, [east(0.55), west(0.65)], [east(0.5, 80)])).toEqual([0.5, 0.5])
      })

      it('compares the one part left with both of last year', () => {
        const map = lineageMap([...parts(2025, [9100061, 9100062]), ...parts(2026, [9100061])])
        expect(pairRates(map, [east(0.55)], [east(0.5, 30), west(0.6, 10)])).toEqual([21 / 40])
      })

      const runs = (...ids: number[]) => ids.map((cm_id) => ({ cm_id }))

      it('compares a part with its own while the other part runs with nobody in it yet', () => {
        const then = [east(0.5, 30), west(0.6, 10)]
        expect(
          pairRates(bothYears, [east(0.55)], then, { current: runs(9100061, 9100062) })
        ).toEqual([0.5])
        // The other part was cancelled this year: the one left compares with both, as Today does
        expect(pairRates(bothYears, [east(0.55)], then, { current: runs(9100061) })).toEqual([
          21 / 40,
        ])
      })

      it('compares the parts together when one of them was cancelled last year', () => {
        const now = [east(0.55), west(0.65)]
        const both = runs(9100061, 9100062)
        const then = [east(0.5, 30)]
        expect(pairRates(bothYears, now, then, { current: both, prior: runs(9100061) })).toEqual([
          0.5, 0.5,
        ])
        // It ran, with nobody to follow on that day: no rate of its own, and not the other part's
        expect(pairRates(bothYears, now, then, { current: both, prior: both })).toEqual([0.5, null])
      })
    })

    it('pairs nothing for a session the map does not hold, even with the same id', () => {
      expect(
        pairRates(
          lineageMap([]),
          [bar('Session F', 0.7, 100, 9100009)],
          [bar('Session F', 0.4, 100, 9100009)]
        )
      ).toEqual([null])
    })
  })

  it("pairs First Summer Year by summers in: this year's first-timers with last year's", () => {
    const { current, prior: priorKey } = firstSummerPairKeys
    const now = [
      bar('2017 or earlier', 0.8, 50, 2017),
      bar('2018', 0.7, 50, 2018),
      bar('2025', 0.5, 50, 2025),
    ]
    const then = [bar('2017 or earlier', 0.75, 50, 2017), bar('2024', 0.45, 50, 2024)]
    const paired = withPriorRates(now, then, current, priorKey)
    // 2025's first-timers against 2024's; the folded bucket against the folded bucket
    expect(paired.find((b) => b.id === 2025)!.priorRate).toBe(0.45)
    expect(paired.find((b) => b.id === 2017)!.priorRate).toBe(0.75)
    // 2018 sits next to the fold last year, so it has no exact match
    expect(paired.find((b) => b.id === 2018)!.priorRate).toBeNull()
  })

  it("aggregates last year's whole city list into regions", () => {
    const rows = regionPriorBars([
      { city: 'Unknown City A', base_count: 10, returned_count: 5, retention_rate: 0.5 },
      { city: 'Unknown City B', base_count: 30, returned_count: 25, retention_rate: 0.8333 },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.baseCount).toBe(40)
    expect(rows[0]!.retentionRate).toBeCloseTo(30 / 40, 5)
  })
})
