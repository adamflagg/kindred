/** What Manage › Registration reads for a year, and its one Save. */
import { useMemo } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import {
  useAdminSessions,
  useCancelledAdminSessions,
  type AdminSessionWithSection,
} from '../../../hooks/useAdminSessions'
import { useRegistrationDates } from '../../../hooks/useRegistrationDates'
import {
  useSeasonFacts,
  useSetAidDeadline,
  useSetSessionPrices,
} from '../../../hooks/useSeasonFacts'
import { useSessionNames, useSetSessionNames } from '../../../hooks/useSessionNames'
import { pb } from '../../../lib/pocketbase'
import type { ConfigRecord } from '../../../types/pocketbase-types'
import { invalidateServerCaches } from '../../../utils/queryClient'
import {
  invalidateRegistrationConfigQueries,
  queryKeys,
  userDataOptions,
} from '../../../utils/queryKeys'
import {
  FEE_FIELDS,
  buildRows,
  buildWrites,
  type ConfigWrite,
  type SeasonEdits,
  type SetupRow,
  type SetupSession,
  type StoredSeason,
} from './seasonSetupModel'
import { nameKeys, nameWrites, namesShown, type NamedSession } from './shortNamesModel'

/** One read of the year's `config` rows. The three keys are shared with every writer's refresh. */
function useConfigRows(queryKey: readonly unknown[], filter: string) {
  return useQuery({
    queryKey,
    ...userDataOptions,
    queryFn: () =>
      pb.collection('config').getFullList<ConfigRecord>({ filter, sort: 'config_key' }),
  })
}

export const toSetupSession = (s: AdminSessionWithSection): SetupSession => ({
  cm_id: s.cm_id,
  name: s.name,
  session_type: s.session_type,
  section: s.section,
  start_date: s.start_date,
  end_date: s.end_date,
  parent_id: typeof s['parent_id'] === 'number' && s['parent_id'] > 0 ? s['parent_id'] : null,
})

/** Refresh every reader of the season's config rows, after a Save or a Copy wrote some (a failed one too). */
export async function refreshConfigReads(
  queryClient: QueryClient,
  year: number,
  datesWritten: boolean
): Promise<void> {
  // Forecast also sits in the API's 2 h server-side metrics_cache, so clear it BEFORE the invalidations below trigger a
  // refetch, or the refetch reads the stale cached body. Best-effort: a failed clear never fails a save.
  await invalidateServerCaches()
  // The metrics views read these rows server-side. The phase dates also draw the Velocity chart's marks, and more
  // besides, so a date refreshes every metrics read.
  const metrics = datesWritten
    ? [['metrics']]
    : [queryKeys.forecastRoot(), queryKeys.todayRoot(), queryKeys.registrationRoot()]
  await Promise.all([
    invalidateRegistrationConfigQueries(queryClient, year),
    ...[queryKeys.sessionAvailabilityRoot(), ...metrics].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey })
    ),
  ])
}

/** The parts of a save in the order they run, in the words a failed one is reported with. */
type Part =
  'fees' | 'aid deadline' | 'short names' | 'registration dates' | 'grades' | 'limited at' | 'goals'

export interface SaveOutcome {
  /** The cells that were written: the card forgets their edits. */
  cells: string[]
  /** The parts written, the failed one too when some of its rows were. */
  saved: Part[]
  failed: { part: Part; message: string } | null
  /** A failed save left raised goals unwritten: they go last, so any failure stops them. */
  goalsLeft: boolean
}

export function useSeasonSetup(year: number) {
  const queryClient = useQueryClient()
  // The season read says which sessions are holders (hidden) and not running (read-only), both read server-side, so a
  // registrar without the aid permissions sees what finance sees.
  const factsRead = useSeasonFacts(year)
  const facts = factsRead.data
  const holders = useMemo(
    () => new Set(facts?.prices.filter((p) => p.placeholder).map((p) => p.cm_id)),
    [facts]
  )
  const sessionsRead = useAdminSessions(year, holders)
  const cancelled = useCancelledAdminSessions(year, holders).data // the same read, so no state of its own
  const datesRead = useRegistrationDates(year)
  const season = `category = "session_availability" && subcategory = "${String(year)}"`
  const gradesRead = useConfigRows(
    queryKeys.gradeEligibilityConfig(year),
    `${season} && config_key != "limited_threshold"`
  )
  const thresholdRead = useConfigRows(
    queryKeys.gradeEligibilityThreshold(year),
    `${season} && config_key = "limited_threshold"`
  )
  const goalsRead = useConfigRows(
    queryKeys.sessionBudgetConfig(year),
    `category = "budget" && subcategory = "${String(year)}"`
  )
  const namesRead = useSessionNames(year)
  const setPrices = useSetSessionPrices()
  const setDeadline = useSetAidDeadline()
  const setNames = useSetSessionNames()

  const sessions = sessionsRead.data
  const dates = datesRead.data
  const grades = gradesRead.data
  const threshold = thresholdRead.data
  const goals = goalsRead.data
  const givenNames = namesRead.data?.names
  // Nothing is listed before every read is in: the facts say which sessions to hide, so listing first would show
  // sessions that then disappear.
  const loaded = useMemo(() => {
    if (
      !sessions ||
      !cancelled ||
      !facts ||
      !dates ||
      !grades ||
      !threshold ||
      !goals ||
      !givenNames
    )
      return null
    const rows: SetupRow[] = buildRows(
      sessions.map(toSetupSession),
      grades,
      goals,
      facts,
      year,
      cancelled.map(toSetupSession)
    )
    const stored: StoredSeason = {
      records: [...dates, ...threshold],
      deadline: facts.application_deadline,
      locked: facts.locked,
    }
    const sections = new Map(sessions.map((s) => [s.cm_id, s.section]))
    const names: NamedSession[] = givenNames.map((n) => ({
      ...n,
      section: sections.get(n.cm_id) ?? 'downTheMountain',
    }))
    return { rows, names, stored, locked: facts.locked, grades, threshold, goals }
    // The rows' own names come from every page's store of them, which a save fills again before `givenNames` changes.
  }, [sessions, cancelled, facts, dates, grades, threshold, goals, givenNames, year])

  const reads = [
    factsRead,
    sessionsRead,
    datesRead,
    gradesRead,
    thresholdRead,
    goalsRead,
    namesRead,
  ]

  /**
   * Save what the edits change, and stop at the first part refused: a refused fee (the season locked since the page
   * loaded) stops the save before any goal is written. Fees go first, in one PUT that is all or nothing.
   */
  const save = async (edits: SeasonEdits): Promise<SaveOutcome> => {
    const outcome: SaveOutcome = { cells: [], saved: [], failed: null, goalsLeft: false }
    if (loaded === null) return outcome
    const writes = buildWrites({
      rows: loaded.rows,
      edits,
      year,
      stored: loaded.stored,
      gradeRecords: loaded.grades,
      budgetRecords: loaded.goals,
      thresholdId: loaded.threshold[0]?.id,
    })
    const names = nameWrites(namesShown(loaded.names, edits))
    const config = { written: false }
    const markSaved = (part: Part) => {
      if (!outcome.saved.includes(part)) outcome.saved.push(part)
    }
    const writeRows = (rows: ConfigWrite[]) => async (part: Part) => {
      for (const { id, payload, cells } of rows) {
        config.written = true
        if (id === undefined) await pb.collection('config').create(payload)
        else await pb.collection('config').update(id, payload)
        outcome.cells.push(...cells)
        markSaved(part)
      }
    }
    const parts: Array<[Part, boolean, (part: Part) => Promise<unknown>]> = [
      [
        'fees',
        writes.prices.length > 0,
        async () => {
          await setPrices.mutateAsync({ year, prices: writes.prices })
          const isFee = (key: string) => FEE_FIELDS.some((f) => key.endsWith(`.${f}`))
          outcome.cells.push(...Object.keys(edits).filter(isFee))
        },
      ],
      [
        'aid deadline',
        writes.deadline !== null,
        async () => {
          await setDeadline.mutateAsync({ year, deadline: writes.deadline })
          outcome.cells.push('aid_deadline')
        },
      ],
      [
        'short names',
        names.length > 0,
        async () => {
          await setNames.mutateAsync({ year, names })
          outcome.cells.push(...names.flatMap((n) => nameKeys(n.cm_id)))
        },
      ],
      ['registration dates', writes.dates.length > 0, writeRows(writes.dates)],
      ['goals', writes.loweredGoals.length > 0, writeRows(writes.loweredGoals)],
      ['grades', writes.grades.length > 0, writeRows(writes.grades)],
      ['limited at', writes.threshold.length > 0, writeRows(writes.threshold)],
      ['goals', writes.goals.length > 0, writeRows(writes.goals)],
    ]
    for (const [part, changed, write] of parts) {
      if (!changed) continue
      try {
        await write(part)
        markSaved(part)
      } catch (error) {
        outcome.failed = { part, message: error instanceof Error ? error.message : 'Unknown error' }
        outcome.goalsLeft = writes.goals.length > 0
        break
      }
    }

    if (config.written) await refreshConfigReads(queryClient, year, writes.dates.length > 0)
    return outcome
  }

  const readError = reads.find((r) => r.error !== null)?.error ?? null
  return {
    loaded,
    error: loaded === null ? readError : null,
    /** A later refresh failed. The card, and what staff typed, stay on screen under a line that says so. */
    refreshFailed: loaded !== null && readError !== null,
    retry: () => {
      for (const r of reads) if (r.error !== null) void r.refetch()
    },
    save,
  }
}
