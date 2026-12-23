import { describe, expect, it } from 'vitest'
import { trendChange } from './trendChange'

const seasons = (...totals: number[]) =>
  totals.map((total_enrolled, i) => ({ year: 2023 + i, total_enrolled }))

describe('trendChange with no length picked', () => {
  it('reads the first season to the last, as before', () => {
    expect(trendChange(seasons(100, 120, 140), false)).toEqual({
      kind: 'change',
      since: null,
      seasons: 3,
      totalChange: 40,
      percentChange: 40,
      avgGrowth: 20,
    })
  })

  it('does not move for a first season with nobody in it', () => {
    expect(trendChange(seasons(0, 0, 76), false)).toMatchObject({
      kind: 'change',
      since: null,
      seasons: 3,
      totalChange: 76,
      percentChange: 0,
      avgGrowth: 38,
    })
  })

  it('does not move for one season', () => {
    expect(trendChange(seasons(50), false)).toMatchObject({
      kind: 'change',
      totalChange: 0,
      avgGrowth: 0,
    })
  })
})

describe('trendChange with a length picked', () => {
  it('reads from the first season that ran the length, never a gain from nothing', () => {
    expect(trendChange(seasons(0, 0, 70, 90), true)).toEqual({
      kind: 'change',
      since: 2025,
      seasons: 2,
      totalChange: 20,
      percentChange: (20 / 70) * 100,
      avgGrowth: 20,
    })
  })

  it('is no change at all when only the newest season ran it', () => {
    expect(trendChange(seasons(0, 0, 0, 76), true)).toEqual({
      kind: 'none',
      reason: 'First season of this length',
    })
  })

  it('is no change when no season ran it', () => {
    expect(trendChange(seasons(0, 0, 0), true)).toEqual({
      kind: 'none',
      reason: 'No campers of this length yet',
    })
  })

  it('a season in the middle that ran none does not move the ends', () => {
    expect(trendChange(seasons(50, 0, 60, 80), true)).toMatchObject({
      kind: 'change',
      since: 2023,
      seasons: 4,
      totalChange: 30,
      avgGrowth: 10,
    })
  })

  it('a length every season ran reads from the first, as with none picked', () => {
    expect(trendChange(seasons(100, 120, 140), true)).toMatchObject({
      totalChange: 40,
      seasons: 3,
      avgGrowth: 20,
    })
  })
})
