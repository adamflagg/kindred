/** Last year's split (#3034): what a pool committed last season, as each round's share of that one total. Reference only. */
import { describe, expect, it } from 'vitest'

import type { ApiAidBudget } from '../../../types/api-types'
import { BUDGET } from './budgetFixtures'
import { lastYearSplit, lastYearWords } from './lastYearSplit'

/** Last season's budget as the server sends it: only each round's committed matters here. */
function lastSeason(committed: Record<string, Array<number | null>>): ApiAidBudget {
  return {
    ...BUDGET,
    year: 2026,
    pools: BUDGET.pools.map((p) =>
      p.pool in committed
        ? {
            ...p,
            rounds: [1, 2, 3].map((n) => ({
              ...(p.rounds.find((r) => r.round === n) ?? p.rounds[0]!),
              round: n,
              committed: committed[p.pool]?.[n - 1] ?? null,
            })),
          }
        : p
    ),
  }
}

describe("last year's split (#3034, committed basis)", () => {
  it("divides the pool's committed money by round into shares of 100%", () => {
    const split = lastYearSplit(lastSeason({ pool_a: [8000, 1500, 500] }), 'pool_a')
    expect(split).toEqual([
      { round: 1, pct: 80, committed: 8000 },
      { round: 2, pct: 15, committed: 1500 },
      { round: 3, pct: 5, committed: 500 },
    ])
  })

  it('leaves out a round that committed nothing', () => {
    const split = lastYearSplit(lastSeason({ pool_a: [9000, 0, 1000] }), 'pool_a')
    expect(split?.map((p) => p.round)).toEqual([1, 3])
  })

  it("is absent without last year's read, without the pool, or when the pool committed nothing", () => {
    expect(lastYearSplit(undefined, 'pool_a')).toBeNull()
    expect(lastYearSplit(lastSeason({ pool_a: [100, 0, 0] }), 'no_such_pool')).toBeNull()
    expect(lastYearSplit(lastSeason({ pool_a: [0, 0, null] }), 'pool_a')).toBeNull()
  })

  it('names the shares in words, rounded to whole percents', () => {
    const split = lastYearSplit(lastSeason({ pool_a: [8000, 1500, 500] }), 'pool_a')
    expect(lastYearWords(split ?? [])).toBe('Round 1 80% · Round 2 15% · Round 3 5%')
  })

  it('says under 1% for a sliver that would round to 0% (owner 2026-12-17)', () => {
    const split = lastYearSplit(lastSeason({ pool_a: [99600, 0, 400] }), 'pool_a')
    expect(lastYearWords(split ?? [])).toBe('Round 1 100% · Round 3 <1%')
  })
})
