/**
 * The model behind By session's change bars (#3207 PR 12, DELTA-PACE; owner rulings #92–#102, decision 19).
 *
 * Every number comes from the By Session table's own reads: "now" is a session's own count, and
 * "last" is its prior summary found by `sessionPriorOf`, read at the same registration day while the
 * viewed season is live and at the final once it is over (#98, the server's `prior_basis`). Embedded sessions
 * of last year that ran inside a session are already in its "last" (owner, 2026-12-22; this replaced ruling #97's
 * switch); `addedInRows` names them under the table.
 */
import type { PriorYearSessionSummary, VelocityCurve } from '../../types/velocity'
import type { NamedCount } from '../metrics/namedCount'
import { countOf, priorSessionCount, sessionPriorOf } from './velocityCompare'
import type { SeasonCount } from './velocityCompare'
import { velocitySessionName } from './velocitySessionName'

/** Decision 19 / ruling #93: a session within this many campers of last year reads "level" and draws no bar. */
export const PACE_LEVEL_CAMPERS = 2
/** On Cancellations only the same number is level: a few of them are worth a colour. */
export const levelWithin = (count: SeasonCount) => (count === 'cancelled' ? 0 : PACE_LEVEL_CAMPERS)

/** The bar scale's floor, so a one-camper swing in a quiet season never fills a bar. */
export const PACE_MIN_SCALE = 5

export type PaceBasis = 'same_point' | 'final'

export interface PaceRow {
  cmId: number
  name: string
  now: number
  prior: number
  change: number
  level: boolean
}

export interface PaceModel {
  /** The comparable sessions, most behind first (#101). */
  rows: PaceRow[]
  counts: { behind: number; level: number; ahead: number; new: number }
  /** The largest change in the table, at least PACE_MIN_SCALE: half the bar track. */
  scale: number
  /** Last year's sessions this year does not offer (#96): outside the counts and the scale. */
  notOffered: NamedCount[]
}

interface PaceInput {
  /** The By Session table's rows, in its order (the tie-break). */
  sessions: readonly VelocityCurve[]
  priorSessionMap: ReadonlyMap<number, PriorYearSessionSummary>
  /** The comparison year's session summaries. */
  summaries: readonly PriorYearSessionSummary[]
  basis: PaceBasis
  /** The count the page is on. */
  count: SeasonCount
  /** A session the comparison year cancelled: compared with nothing, and not new. */
  isApart?: (cmId: number | null) => boolean
}

export function buildPaceModel({
  sessions,
  priorSessionMap,
  summaries,
  basis,
  count,
  isApart = () => false,
}: PaceInput): PaceModel {
  const rows: PaceRow[] = []
  const claimed = new Set<PriorYearSessionSummary>()
  let fresh = 0
  for (const session of sessions) {
    const summary = sessionPriorOf(session, priorSessionMap)
    if (!summary) {
      if (!isApart(session.session_cm_id)) fresh += 1
      continue
    }
    claimed.add(summary)
    const prior = priorSessionCount(summary, count, basis)
    if (prior == null || session.session_cm_id == null) continue
    const latest = session.weekly.at(-1)
    const now = latest ? countOf(latest, count) : 0
    rows.push({
      cmId: session.session_cm_id,
      name: velocitySessionName(session),
      now,
      prior,
      change: 0,
      level: false,
    })
  }

  const notOffered: NamedCount[] = []
  for (const summary of summaries) {
    if (claimed.has(summary)) continue
    // Matched to a session this year that has no row yet (no applications): offered, so never "not offered".
    if (summary.current_session_cm_id != null) continue
    const prior = priorSessionCount(summary, count, basis)
    if (prior == null) continue
    notOffered.push({
      name: velocitySessionName(summary),
      prior,
    })
  }
  const counts = { behind: 0, level: 0, ahead: 0, new: fresh }
  for (const row of rows) {
    row.change = row.now - row.prior
    row.level = Math.abs(row.change) <= levelWithin(count)
    if (row.level) counts.level += 1
    else if (row.change < 0) counts.behind += 1
    else counts.ahead += 1
  }
  const scale = Math.max(PACE_MIN_SCALE, ...rows.map((row) => Math.abs(row.change)))
  // Array.prototype.sort is stable: equal changes keep the table's order.
  rows.sort((a, b) => a.change - b.change)
  return { rows, counts, scale, notOffered }
}
