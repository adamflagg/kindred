import type { SessionBreakdown } from '../../types/metrics'
import { formatCount } from '../../utils/numberFormat'
import { pairSessions, type PairingSeasons } from '../../utils/sessionPairing'
import { rollUpTliSessions } from '../../utils/tliRollup'

/** One row of the Overview's Session Details table. */
export interface SessionDetailRow {
  key: string
  /** The session's own name: the current year's, or the prior year's for a retired row. */
  sessionName: string
  /** Current-year figures; null on a retired row. */
  enrolled: number | null
  capacity: number | null
  utilization: number | null
  /** The prior year's name when one prior session matched under another name ("was: …"). */
  priorName: string | null
  /** Prior-year count; null outside compare mode or with no prior match. */
  priorEnrolled: number | null
  /** Current minus prior; a retired row's is minus its prior count. */
  delta: number | null
  /** A prior-year session with no current match: it was not offered this year. */
  retired: boolean
  /** A picked split: who this row's comparison counts, or whose row counts this one (Today's words). */
  together: string | null
  /** The campers `delta` compares when that is not `enrolled`: a picked split's parts together, each camper once. */
  compared: number | null
}

/** A picked session's campers in each season, each counted once: the figures the page's cards compare. */
export interface PickedCampers {
  enrolled: number
  prior: number
}

/**
 * Session Details rows. Current sessions keep their order, paired with the prior year by
 * `pairSessions` (the session lineage; epic #3207 D-SESSION-MATCH). In compare mode, each prior
 * session no current session matches follows them as a retired row (decision 43 / K8), so the
 * Delta column sums to the real change. With no lineage map yet (`seasons` null) there is no
 * comparison: the page shows its loading state until the map arrives.
 *
 * Teen programs (SCIT, TLI) match by program type, as Forecast does (ruling 12, 2026-10-14): a
 * prior teen row no name matches goes to the first current row of its type with no name match,
 * or to the type's only current row, so one TLI row is compared with every prior TLI route. A
 * lone current row of a type therefore takes the whole prior type. Prior teen rows of a type
 * the current year does not run stay retired rows.
 *
 * In compare mode both years' TLI rows first roll into one "Teen Leadership Institute" line
 * (owner, 2026-10-14; `rollUpTliSessions`), so TLI pairs as one line through the type matching
 * above whatever its routes' lineages say. With Compare off the rows stay as CampMinder has them.
 *
 * With one session picked (`picked`) that is several sessions in either year (a split or a merge), the rows are
 * all one program: they compare together, each camper once, on the first paired row, as the cards and Today do.
 */
export function buildSessionDetailRows(
  currentRows: readonly SessionBreakdown[],
  priorRows: readonly SessionBreakdown[] | null | undefined,
  isComparing: boolean,
  seasons: PairingSeasons | null,
  picked?: PickedCampers
): SessionDetailRow[] {
  const comparing = isComparing && priorRows != null && seasons != null
  const current = comparing ? rollUpTliSessions(currentRows) : currentRows
  const prior = comparing ? rollUpTliSessions(priorRows) : []
  const { pairs: matchedPrior, retired } = comparing
    ? pairSessions(current, prior, seasons)
    : { pairs: current.map((): SessionBreakdown[] => []), retired: [] }

  const rows: SessionDetailRow[] = current.map((session, i) => {
    const matches = matchedPrior[i] ?? []
    const priorEnrolled = matches.length ? matches.reduce((sum, p) => sum + p.count, 0) : null
    const only = matches.length === 1 ? matches[0] : undefined
    return {
      key: `current-${session.session_cm_id}-${session.session_name}`,
      sessionName: session.session_name,
      enrolled: session.count,
      capacity: session.capacity,
      utilization: session.utilization,
      priorName: only && only.session_name !== session.session_name ? only.session_name : null,
      priorEnrolled,
      delta: priorEnrolled != null ? session.count - priorEnrolled : null,
      retired: false,
      together: null,
      compared: null,
    }
  })

  if (!comparing) return rows
  const lead = rows.find((r) => r.priorEnrolled != null)
  // Parts that each have a match of their own (both ids kept from last season) compare one by one, as on Today
  const together =
    rows.length > 1
      ? rows.some((r) => r.priorEnrolled == null)
      : currentRows.length > 1 || priorRows.length > 1
  if (picked && lead && together) {
    const others = rows.filter((r) => r !== lead)
    lead.priorEnrolled = picked.prior
    lead.delta = picked.enrolled - picked.prior
    if (others.length > 0) {
      lead.compared = picked.enrolled
      lead.together = `${formatCount(picked.enrolled)} together with ${others.map((r) => r.sessionName).join(' and ')}`
    } else if (picked.enrolled !== lead.enrolled) {
      // TLI's routes, rolled into one line above: a camper on two of them compares once
      lead.compared = picked.enrolled
      lead.together = `${formatCount(picked.enrolled)} compared`
    }
    for (const r of others) {
      r.priorEnrolled = null
      r.delta = null
      r.together = `counted with ${lead.sessionName}`
    }
    return rows
  }
  for (const p of retired) {
    rows.push({
      key: `retired-${p.session_cm_id}-${p.session_name}`,
      sessionName: p.session_name,
      enrolled: null,
      capacity: null,
      utilization: null,
      priorName: null,
      priorEnrolled: p.count,
      delta: -p.count,
      retired: true,
      together: null,
      compared: null,
    })
  }
  return rows
}

/**
 * The Total row: sums of the column; utilization is over the sessions that have a capacity. Delta is
 * Total Enrolled minus the prior total, so a session new this year (no prior, "—" in its own Delta)
 * still counts toward the change, as the PR 10 mock's total does. A picked split's delta is its campers together,
 * and `compared` says how many when that is not Total Enrolled.
 */
export function sessionDetailTotals(rows: readonly SessionDetailRow[]) {
  const sum = (pick: (r: SessionDetailRow) => number | null) =>
    rows.reduce((acc, r) => acc + (pick(r) ?? 0), 0)
  const capacity = sum((r) => r.capacity)
  const enrolledWithCapacity = sum((r) => (r.capacity ? r.enrolled : null))
  const enrolled = sum((r) => r.enrolled)
  const priorEnrolled = sum((r) => r.priorEnrolled)
  const compared = rows.find((r) => r.compared != null)?.compared ?? null
  return {
    enrolled,
    capacity,
    utilization: capacity > 0 ? (enrolledWithCapacity / capacity) * 100 : null,
    priorEnrolled,
    delta: (compared ?? enrolled) - priorEnrolled,
    compared: compared === enrolled ? null : compared,
  }
}
