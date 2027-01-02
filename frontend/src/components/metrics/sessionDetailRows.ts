import type { ApiOverviewPair, ApiTodayPriorPart } from '../../types/api-types'
import type { SessionBreakdown } from '../../types/metrics'
import { formatCount } from '../../utils/numberFormat'
import { detailSessionName } from '../../utils/sessionName'
import { notSet, maxWaits } from '../../utils/sessionMax'
import { sameSessionIn } from '../../utils/sessionLineage'
import {
  otherLengthTest,
  pairSessions,
  partThatTakes,
  sessionsWithNobody,
  type PairingSeasons,
  type RunSession,
  type SessionsRun,
} from '../../utils/sessionPairing'
import { rollUpTliSessions } from '../../utils/tliRollup'

/** One row of the Overview's Session Details table. */
export interface SessionDetailRow {
  key: string
  /** The session's CampMinder id; null on a retired row. */
  cmId: number | null
  /** The session's own name: the current year's, or the prior year's for a retired row. */
  sessionName: string
  /** Current-year figures; null on a retired row. */
  enrolled: number | null
  capacity: number | null
  utilization: number | null
  /** Why there is no Max, in words; null when it has one or nobody is in it. */
  noMax: string | null
  /** The teen program's other sessions its Max and percent count. */
  maxWith: string | null
  /** Its campers count in the Max of a row that has one: its own, or its teen program's. */
  inMax: boolean
  /** The prior year's name when one prior session matched under another name ("was: …"). */
  priorName: string | null
  /** Prior-year count; null outside compare mode or with no prior match. */
  priorEnrolled: number | null
  /** Current minus prior; a retired row's is minus its prior count. */
  delta: number | null
  /** A prior-year session with no current match: it was not offered this year, or not at the picked length. */
  retired: boolean
  /** `retired`, but only because it runs at another length than the one picked. */
  otherLength: boolean
  /** A picked split: who this row's comparison counts, or whose row counts this one (Today's words). */
  together: string | null
  /** The campers `delta` compares when that is not `enrolled`: a split's parts together, each camper once. */
  compared: number | null
  /** A part of a split whose campers another row compares ("counted with …"): its own Enrolled stays out of the compared total. */
  partOfLead: boolean
  /** A retired row: the prior session's CampMinder id (the page drops it when the server added it to a row). */
  priorCmId: number | null
  /** Last year's figure added up from several sessions (a merge, an embedded session added in), in Today's order. */
  priorParts: readonly ApiTodayPriorPart[] | null
}

/** A picked session's campers in each season, each counted once: the figures the page's cards compare. */
export interface PickedCampers {
  enrolled: number
  prior: number
}

function maxWords(row: SessionBreakdown, year: number) {
  const { count, capacity, max_with } = row
  const others = max_with?.join(', ') ?? null
  const none = capacity === null && count > 0
  return {
    noMax: none ? (others === null ? notSet(maxWaits(row, year)) : `counted with ${others}`) : null,
    maxWith: capacity === null ? null : others,
    inMax: capacity !== null || others !== null,
  }
}

/** The first of `rows` by CampMinder id, as an index. */
function lowestId(rows: readonly SessionBreakdown[], ids: readonly number[]): number {
  const id = Math.min(...ids)
  return rows.findIndex((r) => r.session_cm_id === id)
}

/**
 * A picked split's parts with last year's sessions, by Today's rules (`match_prior_sessions`,
 * `pair_split_sessions`): a last-year session goes to the part that kept its id, else to the lowest id. When every
 * part then has one they compare one by one (`lead` null). Otherwise all of them sit on the `lead` row: the part that
 * keeps its id from the season before or into the next, else the lowest id.
 */
function pairSplit(
  parts: readonly SessionBreakdown[],
  prior: readonly SessionBreakdown[],
  { lineages, year }: PairingSeasons
): { pairs: SessionBreakdown[][]; lead: number | null } {
  const ids = parts.map((r) => r.session_cm_id)
  const pairs: SessionBreakdown[][] = parts.map(() => [])
  for (const p of prior) {
    pairs[partThatTakes(ids, p.session_cm_id)]?.push(p)
  }
  if (prior.length === 0 || pairs.every((m) => m.length > 0)) return { pairs, lead: null }
  const carried = ids.filter((id) =>
    [year - 1, year + 1].some((season) => sameSessionIn(lineages, year, id, season).includes(id))
  )
  const lead = lowestId(parts, carried.length > 0 ? carried : ids)
  return { pairs: parts.map((_, i) => (i === lead ? [...prior] : [])), lead }
}

/**
 * With no session picked, the sessions a split or a merge links to several of last year's carry Today's figures
 * (`pairs`, from the server: each camper once, which a sum of session counts cannot give). A merge row compares with
 * its campers last year, once each. A split reads on one row in Today's words and its other parts say "counted with" it.
 * A split with a part that is not in view is left as the page pairs it, and so is every session the server did not list.
 * A row that last year's embedded sessions are added to carries their campers too, with Today's breakdown; the
 * sessions added are returned so the page drops their own "not offered" rows.
 */
function applyServerPairs(
  rows: SessionDetailRow[],
  ids: readonly number[],
  pairs: readonly ApiOverviewPair[],
  year: number
): Set<number> {
  const named = (names: readonly string[]) => names.map((name) => detailSessionName(name, year))
  const rowOf = new Map(ids.map((id, i) => [id, rows[i]]))
  const added = new Set<number>()
  for (const pair of pairs) {
    const row = rowOf.get(pair.session_cm_id)
    if (!row || pair.prior == null) continue
    if (pair.split_with == null) {
      row.priorEnrolled = pair.prior
      row.delta = row.enrolled != null ? row.enrolled - pair.prior : null
      row.priorName = null
      row.priorParts = pair.prior_parts ?? null
      for (const id of pair.folded_session_cm_ids ?? []) added.add(id)
      continue
    }
    const others = pairs.filter(
      (p) => p.lead_session_cm_id === pair.session_cm_id && rowOf.has(p.session_cm_id)
    )
    if (others.length !== pair.split_with.length) continue
    const together = pair.compared_enrolled ?? row.enrolled ?? 0
    row.priorEnrolled = pair.prior
    row.delta = together - pair.prior
    row.priorName = null
    row.priorParts = pair.prior_parts ?? null
    for (const id of pair.folded_session_cm_ids ?? []) added.add(id)
    row.compared = together
    row.together = `${formatCount(together)} together with ${named(pair.split_with).join(' and ')}`
    for (const other of others) {
      const part = rowOf.get(other.session_cm_id)
      if (!part) continue
      part.priorEnrolled = null
      part.delta = null
      part.priorName = null
      part.together = `counted with ${named(other.split_with ?? []).join(', ')}`
      part.partOfLead = true
    }
  }
  return added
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
 * all one program: they compare together, each camper once, on one row, as the cards and Today do (`pairSplit`).
 *
 * `run`, the sessions each season ran in the page's scope, tells a retired row that runs at another length than the
 * picked one from a session not offered.
 */
export function buildSessionDetailRows(
  year: number,
  currentRows: readonly SessionBreakdown[],
  priorRows: readonly SessionBreakdown[] | null | undefined,
  isComparing: boolean,
  seasons: PairingSeasons | null,
  picked?: PickedCampers,
  serverPairs?: readonly ApiOverviewPair[],
  run?: SessionsRun
): SessionDetailRow[] {
  const comparing = isComparing && priorRows != null && seasons != null
  const current = comparing ? rollUpTliSessions(currentRows) : currentRows
  const prior = comparing ? rollUpTliSessions(priorRows) : []
  const { pairs, retired } = comparing
    ? pairSessions(current, prior, seasons)
    : { pairs: current.map((): SessionBreakdown[] => []), retired: [] }
  const split =
    comparing && picked && current.length > 1 ? pairSplit(current, pairs.flat(), seasons) : null
  const matchedPrior = split?.pairs ?? pairs

  const rows: SessionDetailRow[] = current.map((session, i) => {
    const matches = matchedPrior[i] ?? []
    const priorEnrolled = matches.length ? matches.reduce((sum, p) => sum + p.count, 0) : null
    const only = matches.length === 1 ? matches[0] : undefined
    const was =
      only && seasons ? detailSessionName(only.session_name, seasons.priorYear) : undefined
    return {
      key: `current-${session.session_cm_id}-${session.session_name}`,
      cmId: session.session_cm_id,
      sessionName: session.session_name,
      enrolled: session.count,
      capacity: session.capacity,
      utilization: session.utilization,
      ...maxWords(session, year),
      priorName:
        was !== undefined && was !== detailSessionName(session.session_name, year) ? was : null,
      priorEnrolled,
      delta: priorEnrolled != null ? session.count - priorEnrolled : null,
      retired: false,
      otherLength: false,
      together: null,
      compared: null,
      partOfLead: false,
      priorParts: null,
      priorCmId: null,
    }
  })

  if (!comparing) return rows
  const addedIn =
    !picked && serverPairs?.length
      ? applyServerPairs(
          rows,
          current.map((c) => c.session_cm_id),
          serverPairs,
          year
        )
      : new Set<number>()
  // One row alone compares together too when it is a merge, or TLI's routes rolled into one line
  const merged = rows.length === 1 && (currentRows.length > 1 || priorRows.length > 1)
  const lead = split ? rows[split.lead ?? -1] : merged ? rows[0] : undefined
  if (picked && lead?.priorEnrolled != null) {
    const others = rows.filter((r) => r !== lead)
    lead.priorEnrolled = picked.prior
    lead.delta = picked.enrolled - picked.prior
    if (others.length > 0) {
      lead.compared = picked.enrolled
      lead.together = `${formatCount(picked.enrolled)} together with ${others.map((r) => detailSessionName(r.sessionName, year)).join(' and ')}`
    } else if (picked.enrolled !== lead.enrolled) {
      // TLI's routes, rolled into one line above: a camper on two of them compares once
      lead.compared = picked.enrolled
      lead.together = `${formatCount(picked.enrolled)} compared`
    }
    for (const r of others) {
      r.priorEnrolled = null
      r.delta = null
      r.together = `counted with ${detailSessionName(lead.sessionName, year)}`
      r.partOfLead = true
    }
    return rows
  }
  const atOtherLength = otherLengthTest(currentRows, seasons, run)
  for (const p of retired) {
    if (addedIn.has(p.session_cm_id)) continue
    rows.push({
      key: `retired-${p.session_cm_id}-${p.session_name}`,
      cmId: null,
      sessionName: p.session_name,
      enrolled: null,
      capacity: null,
      utilization: null,
      noMax: null,
      maxWith: null,
      inMax: false,
      priorName: null,
      priorEnrolled: p.count,
      delta: -p.count,
      retired: true,
      otherLength: atOtherLength(p),
      together: null,
      compared: null,
      partOfLead: false,
      priorParts: null,
      priorCmId: p.session_cm_id,
    })
  }
  return rows
}

/**
 * The rows to add, at 0, for sessions that run with nobody enrolled: this season's that match a row Session Details
 * would call "not offered", and last season's that match a row it would compare with nothing. For Session Details and
 * the Session Enrollment Comparison only: the charts and the length table show the sessions somebody is in. Rows that
 * already pair, last year's embedded sessions added to a row, and a split's other parts need none. A part that kept its
 * id from last year and has nobody in it yet does, unless the server lists the split (then one row stands for every
 * part): without it the part beside it would compare with both of last year's. An added row has no Max, so the Total
 * row's Max and percent stay the same.
 */
export function sessionsAtZero(
  currentRows: readonly SessionBreakdown[],
  priorRows: readonly SessionBreakdown[],
  seasons: PairingSeasons,
  run: SessionsRun | undefined,
  serverPairs?: readonly ApiOverviewPair[]
): { current: SessionBreakdown[]; prior: SessionBreakdown[] } {
  if (!run) return { current: [], prior: [] }
  const rows = buildSessionDetailRows(
    seasons.year,
    currentRows,
    priorRows,
    true,
    seasons,
    undefined,
    serverPairs
  )
  const notOffered = new Set(rows.filter((r) => r.retired).map((r) => r.priorCmId))
  const current = rollUpTliSessions(currentRows)
  const prior = rollUpTliSessions(priorRows)
  // Last year's parts on the row of another part that kept its own id, though theirs runs this year too, with nobody
  const shown = new Set(current.map((r) => r.session_cm_id))
  const runs = new Set(run.current.map((s) => s.cm_id))
  const inSplit = new Set(
    (serverPairs ?? []).flatMap((p) => (p.split_with != null ? [p.session_cm_id] : []))
  )
  pairSessions(current, prior, seasons).pairs.forEach((taken, i) => {
    const own = current[i]?.session_cm_id
    if (own === undefined || inSplit.has(own) || !taken.some((p) => p.session_cm_id === own)) return
    for (const { session_cm_id: id } of taken)
      if (runs.has(id) && !shown.has(id)) notOffered.add(id)
  })
  const comparedWithNothing = new Set(
    rows.filter((r) => !r.retired && !r.partOfLead && r.priorEnrolled === null).map((r) => r.cmId)
  )
  const added = sessionsWithNobody(
    { current: currentRows, prior: priorRows },
    {
      current: current.filter((r) => comparedWithNothing.has(r.session_cm_id)),
      prior: prior.filter((r) => notOffered.has(r.session_cm_id)),
    },
    seasons,
    run
  )
  const atZero = (s: RunSession): SessionBreakdown => ({
    session_cm_id: s.cm_id,
    session_name: s.name,
    session_type: s.session_type,
    count: 0,
    capacity: null,
    utilization: null,
  })
  return { current: added.current.map(atZero), prior: added.prior.map(atZero) }
}

/**
 * The Total row: sums of the column; the Max's percent is over the sessions that have one, and
 * `inMax` says how many campers that is when it is not Total Enrolled. Delta is
 * Total Enrolled minus the prior total, so a session new this year (no prior, "—" in its own Delta)
 * still counts toward the change, as the PR 10 mock's total does. A picked split's delta is its campers together,
 * and `compared` says how many when that is not Total Enrolled.
 */
export function sessionDetailTotals(rows: readonly SessionDetailRow[]) {
  const sum = (pick: (r: SessionDetailRow) => number | null) =>
    rows.reduce((acc, r) => acc + (pick(r) ?? 0), 0)
  const capacity = sum((r) => r.capacity)
  const inMax = sum((r) => (r.inMax ? r.enrolled : null))
  const enrolled = sum((r) => r.enrolled)
  const priorEnrolled = sum((r) => r.priorEnrolled)
  const compared = sum((r) => (r.partOfLead ? null : (r.compared ?? r.enrolled)))
  return {
    enrolled,
    capacity: capacity || null,
    utilization: capacity > 0 ? (inMax / capacity) * 100 : null,
    inMax: capacity > 0 && inMax !== enrolled ? inMax : null,
    priorEnrolled,
    delta: compared - priorEnrolled,
    compared: compared === enrolled ? null : compared,
  }
}
