import type { SessionBreakdown } from '../types/metrics'
import type { ApiOverviewPair, ApiTodayPriorPart } from '../types/api-types'
import { buildSessionDetailRows } from '../components/metrics/sessionDetailRows'
import { transformSessionData, type ChartDataPoint } from './metricsTransforms'
import {
  otherLengthWords,
  pairSessions,
  type PairingSeasons,
  type SessionsRun,
} from './sessionPairing'
import { rollUpTliSessions } from './tliRollup'
import type { SessionDateLookup, SessionTypeLookup } from './sessionUtils'

/** A compare item: a chart point, with last year's breakdown when sessions were added to its figure. */
export interface ComparePoint {
  name: string
  value: number
  priorParts?: readonly ApiTodayPriorPart[]
  [key: string]: unknown
}

/**
 * Rows for the Overview's Session Enrollment Comparison, paired by `pairSessions` through the
 * session lineage (epic #3207, D-SESSION-MATCH) instead of by display name. Both years' TLI rows roll into one line first.
 * Each current row and the prior row(s) it pairs with share a `pairKey`; render the table with
 * `matchKey="pairKey"`. Several prior teen rows sum into one compare item; a prior session with
 * no pair keeps its own key and shows as GONE. Order is the chart order of each year. A session that ran
 * with nobody in it comes in as a row at 0 (`sessionsAtZero`), so it pairs instead of reading NEW or GONE. With `run`,
 * a session the other season ran at another length says that instead (`otherLengthWords`).
 * `priorRows` null: the match itself could not be read, so each current row stands alone with no change.
 */
export function buildSessionComparisonData(
  currentRows: readonly SessionBreakdown[] | undefined,
  priorRows: readonly SessionBreakdown[] | null | undefined,
  seasons: PairingSeasons,
  sessionDateLookup: SessionDateLookup,
  sessionTypeLookup?: SessionTypeLookup,
  serverPairs?: readonly ApiOverviewPair[],
  run?: SessionsRun
): { primaryData: ChartDataPoint[]; compareData: ComparePoint[] } {
  const current = rollUpTliSessions(currentRows ?? [])
  if (priorRows === null) {
    const alone = transformSessionData(
      current,
      seasons.year,
      sessionDateLookup,
      sessionTypeLookup
    ).map((point, i) => ({ ...point, pairKey: `current-${i}` }))
    for (const point of alone) Object.assign(point, { skipChange: true })
    return { primaryData: alone, compareData: [] }
  }
  const prior = rollUpTliSessions(priorRows ?? [])
  const { pairs, retired } = pairSessions(current, prior, seasons)
  const otherLength = otherLengthWords(
    { current: currentRows ?? [], prior: priorRows ?? [] },
    seasons,
    run
  )

  const pairKeyOfCurrent = new Map<SessionBreakdown, string>()
  const pairOfPrior = new Map<SessionBreakdown, string>()
  current.forEach((c, i) => {
    pairKeyOfCurrent.set(c, `pair-${i}`)
    for (const p of pairs[i] ?? []) pairOfPrior.set(p, `pair-${i}`)
  })
  retired.forEach((p, i) => pairOfPrior.set(p, `retired-${i}`))

  // A chart point carries only the id and chart name, so find its row by both, each row once:
  // rows that share an id (0 means "no id") must not all collapse onto the first one.
  const rowOfPoint =
    (rows: readonly SessionBreakdown[], year: number, taken: Set<SessionBreakdown>) =>
    (point: ChartDataPoint) => {
      const row = rows.find(
        (r) =>
          !taken.has(r) &&
          String(r.session_cm_id) === point['id'] &&
          // the chart name is the short form, or the full name where two sessions share a short one
          (r.session_name === point.name ||
            transformSessionData([r], year, sessionDateLookup, sessionTypeLookup)[0]?.name ===
              point.name)
      )
      if (row) taken.add(row)
      return row
    }

  const currentRowOf = rowOfPoint(current, seasons.year, new Set())
  const primaryData = transformSessionData(
    current,
    seasons.year,
    sessionDateLookup,
    sessionTypeLookup
  ).map((point) => {
    const row = currentRowOf(point)
    return {
      ...point,
      pairKey: (row && pairKeyOfCurrent.get(row)) ?? `current-${point['id']}`,
      ...(row && otherLength.current(row)),
    }
  })

  // One compare item per pair, at the place of its first prior row in the prior year's order.
  const priorPoints = transformSessionData(
    prior,
    seasons.priorYear,
    sessionDateLookup,
    sessionTypeLookup
  )
  const compareByKey = new Map<string, ComparePoint>()
  const priorRowOf = rowOfPoint(prior, seasons.priorYear, new Set())
  for (const point of priorPoints) {
    const row = priorRowOf(point)
    const key = row && pairOfPrior.get(row)
    if (!key) continue
    const existing = compareByKey.get(key)
    if (existing) {
      // Several of last year's on one row (a merge, a teen type's routes): their sum, under the row's own name, so it
      // reads no "was". The chart order is not the rows' order: find the row by its key.
      compareByKey.set(key, {
        ...existing,
        name: primaryData.find((p) => p.pairKey === key)?.name ?? existing.name,
        value: existing.value + point.value,
      })
    } else {
      compareByKey.set(key, { ...point, pairKey: key, ...otherLength.prior(row) })
    }
  }
  // The sessions a split or a merge links read as Session Details reads them (one rule, `buildSessionDetailRows`)
  if (serverPairs?.length) {
    const detail = buildSessionDetailRows(
      seasons.year,
      currentRows ?? [],
      priorRows,
      true,
      seasons,
      undefined,
      serverPairs
    )
    // A session Session Details added to a row has no "not offered" row there, and no "gone" row here
    const listed = new Set(detail.filter((r) => r.retired).map((r) => r.priorCmId))
    retired.forEach((p, i) => {
      if (!listed.has(p.session_cm_id)) compareByKey.delete(`retired-${i}`)
    })
    current.forEach((_, i) => {
      const row = detail[i]
      const key = `pair-${i}`
      const point = primaryData.find((p) => p.pairKey === key)
      if (!row || !point) return
      if (row.compared != null) Object.assign(point, { compared: row.compared })
      if (row.together) Object.assign(point, { note: row.together })
      if (row.partOfLead) {
        Object.assign(point, { skipChange: true })
        compareByKey.delete(key)
      } else if (row.priorEnrolled != null) {
        // At 0 too: a session last year had with nobody in it yet that day is a match, not a new session
        const existing = compareByKey.get(key)
        compareByKey.set(key, {
          ...(existing ?? point),
          pairKey: key,
          value: row.priorEnrolled,
          ...(row.priorParts ? { priorParts: row.priorParts } : {}),
        })
      }
    })
  }
  return { primaryData, compareData: [...compareByKey.values()] }
}
