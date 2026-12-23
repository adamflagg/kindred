/** Copy from last year (Manage › Registration): what last year holds that this year does not, and the writes. */
import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import {
  useSeasonFacts,
  useSetSessionPrices,
  type SeasonFacts,
} from '../../../hooks/useSeasonFacts'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { pb } from '../../../lib/pocketbase'
import { queryKeys, userDataOptions } from '../../../utils/queryKeys'
import { liveOnly } from '../../../utils/retired'
import type { SessionLineageMap } from '../../../utils/sessionLineage'
import { SUMMER_CAMP_TYPES } from '../../../utils/sessionTypePredicates'
import {
  buildPreview,
  figureWrites,
  matchSessions,
  type ConfigRecordLike,
  type PopulatePreview,
  type SessionData,
} from '../populateUtils'
import { FEE_FIELDS, pairAdultRegs, setupName } from './seasonSetupModel'
import { refreshConfigReads } from './useSeasonSetup'

export const COPY_GROUPS = ['dates', 'grades', 'caps', 'goals', 'fees'] as const
export type CopyGroup = (typeof COPY_GROUPS)[number]

interface CopySession extends SessionData {
  retired_at?: string | null
}

/**
 * Every session of the year, retired or not: last year's are a source to copy from. This year's destinations hide a
 * session CampMinder no longer returns where the preview is built (PERSON-RETIRE, OD-08 "the mix").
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

const isBlank = (item: { existingValue: unknown }) => item.existingValue === null

/** How many values each group would write: an Adult Reg that goes along with its weekend is not one. */
export function copyCounts(preview: PopulatePreview): Record<CopyGroup, number> {
  return {
    dates: preview.registrationDates.filter(isBlank).length,
    grades:
      preview.gradeItems.filter(isBlank).length +
      (preview.threshold?.existingValue === null ? 1 : 0),
    caps: preview.capItems.filter(isBlank).length,
    goals: preview.budgetItems.filter(isBlank).length,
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

/** What last year holds, and which of it this year has already. */
function previewOf(
  year: number,
  last: SeasonReads,
  now: SeasonReads,
  lineages: SessionLineageMap
): PopulatePreview {
  // The names the card shows, so a weekend reads the same in both places.
  const targets = liveOnly(now.sessions).map((s) => ({ ...s, name: setupName(s).name }))
  const priceOf = new Map(now.facts.prices.map((p) => [p.cm_id, p]))
  const takesAFee = (s: SessionData) => {
    const p = priceOf.get(s.cm_id)
    return !p?.not_running && !p?.cancelled && !p?.placeholder
  }
  // A paired Adult Reg pays its weekend's fee: it goes along with the weekend, and is no target of its own.
  const pairs = pairAdultRegs(targets.filter((s) => !priceOf.get(s.cm_id)?.placeholder))
  const adultRegs = new Map(
    [...pairs].map(([weekend, regs]) => [weekend, regs.filter(takesAFee).map((s) => s.cm_id)])
  )
  const goAlong = new Set([...pairs.values()].flat())
  // An AG session's fee is its parent's (owner, 2026-12-18), and AG sessions are never lineages, so they are no fee
  // target either.
  const feeTargets = targets.filter(
    (s) => takesAFee(s) && s.session_type !== 'ag' && !goAlong.has(s)
  )
  return buildPreview(
    matchSessions(withGrades(targets), withGrades(last.sessions), lineages),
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
      locked: now.facts.locked,
      adultRegs,
    }
  )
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
  const setPrices = useSetSessionPrices(year)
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
  const readAgain = async (): Promise<PopulatePreview | null> => {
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
    return previewOf(
      year,
      last,
      {
        sessions: now.sessions,
        dates,
        grades,
        goals,
        // A lock that arrived since is the server's to refuse, in its own words: dropping the fees here would be silent.
        facts: { ...facts, locked: now.facts.locked },
      },
      lineages
    )
  }

  /** Write the ticked groups' blanks, and answer how many values that was. A refusal rejects with the server's words. */
  const copy = async (groups: ReadonlySet<CopyGroup>): Promise<number> => {
    const from = await readAgain()
    if (from === null) return 0
    const config = pb.collection('config')
    const subcategory = String(year)
    let copied = 0
    const written = { any: false }
    const write = async (request: Promise<unknown>, values = 1) => {
      written.any = true
      await request
      copied += values
    }
    /** Create the row, or fill in place one that is there and lacks the value. */
    const writeRow = (category: string, config_key: string, id: string | null, value: unknown) =>
      id === null
        ? config.create({ category, subcategory, config_key, value })
        : config.update(id, { value })
    try {
      for (const item of groups.has('dates') ? from.registrationDates.filter(isBlank) : [])
        await write(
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
      // Grades and a cap share a row, so ticking both makes one write.
      for (const row of figureWrites(from, groups))
        await write(
          writeRow('session_availability', row.configKey, row.recordId, row.value),
          row.values
        )
      if (groups.has('grades') && from.threshold?.existingValue === null)
        await write(
          writeRow('session_availability', 'limited_threshold', null, from.threshold.newValue)
        )
      for (const item of groups.has('goals') ? from.budgetItems.filter(isBlank) : [])
        await write(writeRow('budget', item.newConfigKey, item.existingRecordId, item.writeValue))
    } finally {
      if (written.any) await refreshConfigReads(queryClient, year, groups.has('dates'))
    }
    // Fees go last, in one PUT that is all or nothing, so a refused one (the season locked since the panel opened)
    // leaves the values above already saved and refreshed.
    const fees = groups.has('fees') ? from.priceItems.filter((p) => !p.existing) : []
    if (fees.length > 0) {
      await setPrices.mutateAsync(
        fees.flatMap((p) => [
          { cm_id: p.targetCmId, ...p.previous },
          ...p.alsoTo.map((cm_id) => ({
            cm_id,
            price: p.previous.family_rate_standard,
            family_rate_standard: null,
            family_rate_infant: null,
          })),
        ])
      )
      copied += fees.length
    }
    return copied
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
