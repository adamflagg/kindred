/**
 * Last year's split (#3034; owner 2026-12-11): a reference on each pool card, never a plan or a cap. The committed basis:
 * what the pool actually committed last season, divided by round, so the shares sum to 100%. It needs no budget for last
 * year, and the server has already done the sums (D21): last season's own Rounds & budget read carries each pool's
 * committed per round. Ghost ticks (a target split) are off by the same ruling.
 */
import type { ApiAidBudget } from '../../../types/api-types'
import { toCents } from '../../../kit/money'

export interface LastYearPart {
  readonly round: 1 | 2 | 3
  /** Share of the pool's committed money, 0 to 100. */
  readonly pct: number
  readonly committed: number
}

/** A pool's committed money by round last season, as shares; null when there is nothing to divide (no read, no such pool, $0). */
export function lastYearSplit(
  lastSeason: ApiAidBudget | undefined,
  poolKey: string
): LastYearPart[] | null {
  const pool = lastSeason?.pools.find((p) => p.pool === poolKey)
  if (pool === undefined) return null
  const rounds = [...pool.rounds]
    .sort((a, b) => a.round - b.round)
    .filter((r) => toCents(r.committed ?? 0) > 0)
  const total = rounds.reduce((sum, r) => sum + toCents(r.committed ?? 0), 0)
  if (total <= 0) return null
  return rounds.map((r) => ({
    round: r.round as 1 | 2 | 3,
    pct: (100 * toCents(r.committed ?? 0)) / total,
    committed: r.committed ?? 0,
  }))
}

/** A share in words: whole percents, and "<1%" for a sliver the bar still draws (owner 2026-12-17). */
function shareWords(pct: number): string {
  const whole = Math.round(pct)
  return whole === 0 && pct > 0 ? '<1%' : `${String(whole)}%`
}

export function lastYearWords(split: readonly LastYearPart[]): string {
  return split.map((p) => `Round ${String(p.round)} ${shareWords(p.pct)}`).join(' · ')
}
