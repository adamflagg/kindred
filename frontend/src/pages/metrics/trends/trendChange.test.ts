import { describe, expect, it } from 'vitest'
import { trendChange } from './trendChange'

const seasons = (...totals: number[]) =>
  totals.map((total_enrolled, i) => ({ year: 2023 + i, total_enrolled }))

describe('trendChange with nothing picked', () => {
  it('reads the first season to the last, as before', () => {
    expect(trendChange(seasons(100, 120, 140), null)).toEqual({
      kind: 'change',
      since: null,
      seasons: 3,
      totalChange: 40,
      percentChange: 40,
      avgGrowth: 20,
    })
  })

  it('does not move for a first season with nobody in it', () => {
    expect(trendChange(seasons(0, 0, 76), null)).toMatchObject({
      kind: 'change',
      since: null,
      seasons: 3,
      totalChange: 76,
      percentChange: null, // a gain from nobody has no percent
      avgGrowth: 38,
    })
  })

  it('is 0% when neither end has anyone', () => {
    expect(trendChange(seasons(0, 50, 0), null)).toMatchObject({
      totalChange: 0,
      percentChange: 0,
    })
  })

  it('counts the years between the two ends, with a season cancelled whole left out between them', () => {
    const shown = seasons(1000, 1050, 0, 1150, 1200).filter((s) => s.total_enrolled > 0)
    expect(trendChange(shown, null)).toMatchObject({ seasons: 5, totalChange: 200, avgGrowth: 50 })
  })

  it('does not move for one season', () => {
    expect(trendChange(seasons(50), null)).toMatchObject({
      kind: 'change',
      totalChange: 0,
      avgGrowth: 0,
    })
  })
})

describe('trendChange with a length picked', () => {
  it('reads from the first season that ran the length, never a gain from nothing', () => {
    expect(trendChange(seasons(0, 0, 70, 90), 'length')).toEqual({
      kind: 'change',
      since: 2025,
      seasons: 2,
      totalChange: 20,
      percentChange: (20 / 70) * 100,
      avgGrowth: 20,
    })
  })

  it('is no change at all when only the newest season ran it', () => {
    expect(trendChange(seasons(0, 0, 0, 76), 'length')).toEqual({
      kind: 'none',
      reason: 'First season of this length',
    })
  })

  it('is no change when no season ran it', () => {
    expect(trendChange(seasons(0, 0, 0), 'length')).toEqual({
      kind: 'none',
      reason: 'No campers of this length yet',
    })
  })

  it('a season in the middle that ran none does not move the ends', () => {
    expect(trendChange(seasons(50, 0, 60, 80), 'length')).toMatchObject({
      kind: 'change',
      since: 2023,
      seasons: 4,
      totalChange: 30,
      avgGrowth: 10,
    })
  })

  it('a length every season ran reads from the first, as with none picked', () => {
    expect(trendChange(seasons(100, 120, 140), 'length')).toMatchObject({
      totalChange: 40,
      seasons: 3,
      avgGrowth: 20,
    })
  })
})

describe('trendChange with a session picked', () => {
  it('reads from the first season the session ran', () => {
    expect(trendChange(seasons(0, 0, 70, 90), 'session')).toMatchObject({
      kind: 'change',
      since: 2025,
      totalChange: 20,
    })
  })

  it("says why there is no change in a session's words", () => {
    expect(trendChange(seasons(0, 0, 76), 'session')).toEqual({
      kind: 'none',
      reason: 'First season of this session',
    })
    expect(trendChange(seasons(0, 0, 0), 'session')).toEqual({
      kind: 'none',
      reason: 'No campers in this session yet',
    })
  })

  it('speaks of several when several are picked', () => {
    expect(trendChange(seasons(0, 0, 76), 'session', true)).toMatchObject({
      reason: 'First season of these sessions',
    })
    expect(trendChange(seasons(0, 0, 0), 'session', true)).toMatchObject({
      reason: 'No campers in these sessions yet',
    })
    expect(trendChange(seasons(0, 0, 76), 'length', true)).toMatchObject({
      reason: 'First season of these lengths',
    })
    expect(trendChange(seasons(0, 0, 0), 'length', true)).toMatchObject({
      reason: 'No campers of these lengths yet',
    })
  })
})
