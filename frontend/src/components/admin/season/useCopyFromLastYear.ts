/** Copy from last year (Manage › Registration): what last year holds that this year does not, and the writes. */
import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import {
  useSeasonFacts,
  useSetSessionPrices,
  type SeasonFacts,
  type SessionPriceChange,
} from '../../../hooks/useSeasonFacts'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { pb } from '../../../lib/pocketbase'
import { isCancelled, runningOnly } from '../../../utils/cancelled'
import { queryKeys, userDataOptions } from '../../../utils/queryKeys'
import { liveOnly } from '../../../utils/retired'
import type { SessionLineageMap } from '../../../utils/sessionLineage'
import {
  SUMMER_CAMP_TYPES,
  getSummerWindow,
  registrationSection,
} from '../../../utils/sessionTypePredicates'
import { sortSessionsByDate } from '../../../utils/sessionUtils'
import {
  buildPreview,
  figureWrites,
  leftOutPairs,
  matchSessions,
  type ConfigRecordLike,
  type PopulatePreview,
  type SessionData,
} from '../populateUtils'
import {
  FEE_FIELDS,
  adultRegWeekends,
  buildRows,
  setupNames,
  type SetupRow,
} from './seasonSetupModel'
import { refreshConfigReads } from './useSeasonSetup'

export const COPY_GROUPS = ['dates', 'grades', 'caps', 'goals', 'fees'] as const
export type CopyGroup = (typeof COPY_GROUPS)[number]

export interface CopyOutcome {
  /** How many values were written. */
  values: number
  /** The parts written, the failed one too when some of its rows were. */
  saved: string[]
  failed: { part: string; message: string } | null
}

interface CopySession extends SessionData {
  start_date: string
  end_date: string
  retired_at?: string | null
  cancelled_at?: string | null
}

/**
 * Every session of the year, retired and cancelled ones too: last year's are a source to copy from, and a session that
 * was cancelled last year still has the fee, grades and goal to start from. This year's destinations leave both out
 * where the preview is built, as the card does (`useAdminSessions`).
 */
function useYearSessions(year: number) {
  return useQuery({
    queryKey: ['populate-sessions', year],
    queryFn: () =>
      pb.collection('camp_sessions').getFullList<CopySession>({
        filter: `year = ${String(year)}`,
        sort: 'start_date',
      }),
    enabled: year > 0,
    ...userDataOptions,
  })
}

function useConfigByCategory(category: string, year: number) {
  return useQuery({
    queryKey: queryKeys.populateConfig(category, year, ''),
    queryFn: () =>
      pb.collection('config').getFullList<ConfigRecordLike>({
        filter: `category = "${category}" && subcategory = "${String(year)}"`,
      }),
    enabled: year > 0,
    ...userDataOptions,
  })
}

// A Winter-Retreat-style `teen` session carries grades and a goal under its own cm_id, like a summer session, so it
// matches the same way. SCIT and TLI keep their `type_<name>` keys. Every type takes a fee.
const GRADE_AND_GOAL_TYPES: readonly string[] = [...SUMMER_CAMP_TYPES, 'teen']
const withGrades = (sessions: readonly SessionData[]) =>
  sessions.filter((s) => GRADE_AND_GOAL_TYPES.includes(s.session_type))

/** The programs outside summer that Forecast lists a goal for, session by session (kindred#3696). None has grades. */
const GOAL_TYPES: readonly string[] = ['family', 'family_adult', 'adult', 'bmitzvah']
const withGoal = (sessions: readonly SessionData[]) =>
  sessions.filter((s) => GOAL_TYPES.includes(s.session_type))

const isBlank = (item: { existingValue: unknown }) => item.existingValue === null

/** How many values each group would write, with these groups ticked: a Max is checked against a goal copied too. */
export function copyCounts(
  preview: PopulatePreview,
  ticked: ReadonlySet<CopyGroup>
): Record<CopyGroup, number> {
  const leftOut = leftOutPairs(preview, ticked)
  return {
    dates: preview.registrationDates.filter(isBlank).length,
    grades:
      preview.gradeItems.filter(isBlank).length +
      (preview.threshold?.existingValue === null ? 1 : 0),
    caps: preview.capItems.filter(isBlank).length - leftOut.caps.size,
    goals: preview.budgetItems.filter(isBlank).length - leftOut.goals.size,
    fees: preview.priceItems.filter((p) => !p.existing).length,
  }
}

interface SeasonReads {
  sessions: CopySession[]
  dates: ConfigRecordLike[]
  grades: ConfigRecordLike[]
  goals: ConfigRecordLike[]
  facts: SeasonFacts
}

/** The card's rows with their fees: they say which sessions share one box. */
function feeRows(year: number, sessions: readonly CopySession[], facts: SeasonFacts): SetupRow[] {
  const holders = new Set(facts.prices.filter((p) => p.placeholder).map((p) => p.cm_id))
  const window = getSummerWindow([...sessions])
  const season = sortSessionsByDate(liveOnly(sessions).filter((s) => !holders.has(s.cm_id))).map(
    (s) => ({ ...s, section: registrationSection(s, window), parent_id: s.parent_id ?? null })
  )
  const marked = season.filter((s) => isCancelled(s.cancelled_at))
  return buildRows(runningOnly(season), [], [], facts, year, marked)
}

/** What last year holds, and which of it this year has already. */
function previewOf(
  year: number,
  last: SeasonReads,
  now: SeasonReads,
  lineages: SessionLineageMap
): PopulatePreview {
  const priceOf = new Map(now.facts.prices.map((p) => [p.cm_id, p]))
  const live = runningOnly(liveOnly(now.sessions))
  // The names the card shows, out of the sessions it lists (`useAdminSessions`), so a weekend reads the same in both.
  const nameOf = setupNames(
    live.filter((s) => !priceOf.get(s.cm_id)?.placeholder),
    year
  )
  const targets = live.map((s) => ({ ...s, name: nameOf(s).name }))
  const takesAFee = (s: SessionData) => !priceOf.get(s.cm_id)?.placeholder
  // An AG session's fee is its parent's (owner, 2026-12-18) and a paired Adult Reg's its weekend's (2026-12-23), so
  // neither is a fee target. An AG session is never a lineage either.
  const adultRegs = adultRegWeekends(targets, priceOf)
  const feeTargets = targets.filter(
    (s) => takesAFee(s) && s.session_type !== 'ag' && !adultRegs.has(s.cm_id)
  )
  return buildPreview(
    matchSessions(
      // A weekend that takes no fee is a holder, or pays another's, so the card has no goal box for it either
      [...withGrades(targets), ...withGoal(feeTargets)],
      [...withGrades(last.sessions), ...withGoal(last.sessions)],
      lineages
    ),
    last.dates,
    last.grades,
    last.goals,
    now.dates,
    now.grades,
    now.goals,
    year,
    {
      matches: matchSessions(feeTargets, last.sessions, lineages),
      previous: last.facts.prices,
      current: now.facts.prices,
      boxIsSet: new Set(
        feeRows(year, now.sessions, now.facts)
          .filter((row) => row.memberPrices.some((p) => p !== null))
          .flatMap((row) => row.priceCmIds)
      ),
      locked: now.facts.locked,
    }
  )
}

/**
 * What the copied fees add for this year's sessions marked cancelled: one that shares the card's box with a session
 * just given a fee takes what the box then shows, as Save writes it (`SetupRow.cancelledCmIds`).
 */
function cancelledFees(
  year: number,
  sessions: readonly CopySession[],
  facts: SeasonFacts,
  copied: readonly SessionPriceChange[]
): SessionPriceChange[] {
  const copiedFee = new Map(copied.map((p) => [p.cm_id, p.price]))
  return feeRows(year, sessions, facts).flatMap((row) => {
    // A box that held a fee is never copied to, so every fee here is last year's, in whole dollars.
    const price = row.priceCmIds.map((id) => copiedFee.get(id) ?? null).find((p) => p !== null)
    if (price === undefined) return []
    const rates = { family_rate_standard: null, family_rate_infant: null }
    return row.cancelledCmIds.map((cm_id) => ({ cm_id, price, ...rates }))
  })
}

export function useCopyFromLastYear(year: number, open: boolean) {
  const lastYear = year - 1
  const queryClient = useQueryClient()
  const prevSessionsRead = useYearSessions(lastYear)
  const curSessionsRead = useYearSessions(year)
  const prevDatesRead = useConfigByCategory('registration', lastYear)
  const prevGradesRead = useConfigByCategory('session_availability', lastYear)
  const prevGoalsRead = useConfigByCategory('budget', lastYear)
  const curDatesRead = useConfigByCategory('registration', year)
  const curGradesRead = useConfigByCategory('session_availability', year)
  const curGoalsRead = useConfigByCategory('budget', year)
  // Fees (#3048) are read from each year's season facts, and written to this year's through the prices endpoint.
  const prevFactsRead = useSeasonFacts(lastYear)
  const curFactsRead = useSeasonFacts(year)
  const setPrices = useSetSessionPrices()
  // Which of last year's sessions each of this year's is (`matchSessions`).
  const lineagesRead = useSessionLineages()

  const prevSessions = prevSessionsRead.data
  const curSessions = curSessionsRead.data
  const prevDates = prevDatesRead.data
  const prevGrades = prevGradesRead.data
  const prevGoals = prevGoalsRead.data
  const curDates = curDatesRead.data
  const curGrades = curGradesRead.data
  const curGoals = curGoalsRead.data
  const prevFacts = prevFactsRead.data
  const curFacts = curFactsRead.data
  const lineages = lineagesRead.data

  /** Last year holds something worth copying. */
  const available =
    (prevSessions?.length ?? 0) > 0 &&
    ((prevFacts?.prices.some((r) => FEE_FIELDS.some((f) => r[f] !== null)) ?? false) ||
      [prevDates, prevGrades, prevGoals].some((rows) => (rows?.length ?? 0) > 0))

  const last = useMemo<SeasonReads | null>(
    () =>
      prevSessions && prevDates && prevGrades && prevGoals && prevFacts
        ? {
            sessions: prevSessions,
            dates: prevDates,
            grades: prevGrades,
            goals: prevGoals,
            facts: prevFacts,
          }
        : null,
    [prevSessions, prevDates, prevGrades, prevGoals, prevFacts]
  )
  // This year's reads decide what is "already set", so a missing one would offer, and write, a value the season has.
  const now = useMemo<SeasonReads | null>(
    () =>
      curSessions && curDates && curGrades && curGoals && curFacts
        ? {
            sessions: curSessions,
            dates: curDates,
            grades: curGrades,
            goals: curGoals,
            facts: curFacts,
          }
        : null,
    [curSessions, curDates, curGrades, curGoals, curFacts]
  )
  // The lineage map pairs the sessions; there is no pairing by name to fall back on.
  const preview = useMemo(
    () => (open && last && now && lineages ? previewOf(year, last, now, lineages) : null),
    [open, year, last, now, lineages]
  )

  /**
   * This year's values as they are at this moment. The panel may have been open a while, and a value someone else has
   * set since must stay: Copy fills blanks only. A failed read rejects before anything is written.
   */
  const readAgain = async (): Promise<{ from: PopulatePreview; current: SeasonReads } | null> => {
    if (!last || !now || !lineages) return null
    // By key, never the hooks' own `refetch`: that answers with the season on screen when it lands, and staff can
    // switch seasons meanwhile.
    const fresh = async <T>(queryKey: readonly unknown[]) => {
      await queryClient.refetchQueries({ queryKey, exact: true }, { throwOnError: true })
      return queryClient.getQueryData<T>(queryKey)
    }
    const config = (category: string) =>
      fresh<ConfigRecordLike[]>(queryKeys.populateConfig(category, year, ''))
    const [dates, grades, goals, facts] = await Promise.all([
      config('registration'),
      config('session_availability'),
      config('budget'),
      fresh<SeasonFacts>(queryKeys.seasonFacts(year)),
    ])
    if (!dates || !grades || !goals || !facts) return null
    const current: SeasonReads = {
      sessions: now.sessions,
      dates,
      grades,
      goals,
      // A lock that arrived since is the server's to refuse, in its own words: dropping the fees here would be silent.
      facts: { ...facts, locked: now.facts.locked },
    }
    return { from: previewOf(year, last, current, lineages), current }
  }

  /** Write the ticked groups' blanks, and stop at the first one refused. A failed check rejects: nothing was written. */
  const copy = async (groups: ReadonlySet<CopyGroup>): Promise<CopyOutcome> => {
    const outcome: CopyOutcome = { values: 0, saved: [], failed: null }
    const again = await readAgain()
    if (again === null) return outcome
    const { from, current } = again
    const config = pb.collection('config')
    const subcategory = String(year)
    const written = { any: false, part: '' }
    const write = async (part: string, request: Promise<unknown>, values = 1) => {
      written.any = true
      written.part = part
      await request
      outcome.values += values
      if (!outcome.saved.includes(part)) outcome.saved.push(part)
    }
    const refuse = (e: unknown) => {
      const message = e instanceof Error ? e.message : 'Unknown error'
      outcome.failed = { part: written.part, message }
    }
    const blanks = copyCounts(from, groups)
    const figures = [
      ...(groups.has('grades') && blanks.grades > 0 ? ['grades'] : []),
      ...(groups.has('caps') && blanks.caps > 0 ? ['Max'] : []),
    ].join(' and ')
    /** Create the row, or fill in place one that is there and lacks the value. */
    const writeRow = (category: string, config_key: string, id: string | null, value: unknown) =>
      id === null
        ? config.create({ category, subcategory, config_key, value })
        : config.update(id, { value })
    try {
      for (const item of groups.has('dates') ? from.registrationDates.filter(isBlank) : [])
        await write(
          'registration dates',
          config.create({
            category: 'registration',
            subcategory,
            config_key: item.key,
            value: item.newValue,
            metadata: {
              business_category: 'registration',
              component_type: 'date',
              friendly_name: item.label,
              source: 'default_config',
            },
            description: `Registration date for ${item.key}`,
          })
        )
      // Grades and a Max share a row, so ticking both makes one write.
      for (const row of figureWrites(from, groups))
        await write(
          figures,
          writeRow('session_availability', row.configKey, row.recordId, row.value),
          row.values
        )
      if (groups.has('grades') && from.threshold?.existingValue === null)
        await write(
          'limited at',
          writeRow('session_availability', 'limited_threshold', null, from.threshold.newValue)
        )
      const { goals: refused } = leftOutPairs(from, groups)
      const goals = from.budgetItems.filter((i) => isBlank(i) && !refused.has(i))
      for (const item of groups.has('goals') ? goals : [])
        await write(
          'goals',
          writeRow('budget', item.newConfigKey, item.existingRecordId, item.writeValue)
        )
    } catch (e) {
      refuse(e)
    } finally {
      if (written.any) await refreshConfigReads(queryClient, year, groups.has('dates'))
    }
    // Fees go last, in one PUT that is all or nothing, so a refused one (the season locked since the panel opened)
    // leaves the values above already saved and refreshed.
    const fees = groups.has('fees') ? from.priceItems.filter((p) => !p.existing) : []
    if (fees.length > 0 && outcome.failed === null) {
      const copied = fees.map((p) => ({ cm_id: p.targetCmId, ...p.previous }))
      const prices = [...copied, ...cancelledFees(year, current.sessions, current.facts, copied)]
      await write('fees', setPrices.mutateAsync({ year, prices }), fees.length).catch(refuse)
    }
    return outcome
  }

  const reads = [
    prevSessionsRead,
    curSessionsRead,
    prevDatesRead,
    prevGradesRead,
    prevGoalsRead,
    curDatesRead,
    curGradesRead,
    curGoalsRead,
    prevFactsRead,
    curFactsRead,
  ]
  const failed = reads.find((r) => r.data === undefined && r.error !== null)
  const failure =
    lineages === undefined && lineagesRead.error !== null
      ? { label: 'session pairing', error: lineagesRead.error, retry: lineagesRead.refetch }
      : failed?.error
        ? { label: 'last year', error: failed.error, retry: failed.refetch }
        : null

  return {
    available,
    /** Last year has an aid deadline. It is never copied, and the panel says so. */
    leavesDeadline: (prevFacts?.application_deadline ?? null) !== null,
    noSessions: curSessions?.length === 0,
    preview,
    /** Why there is no preview, for the panel's Try again. */
    failure,
    copy,
  }
}
