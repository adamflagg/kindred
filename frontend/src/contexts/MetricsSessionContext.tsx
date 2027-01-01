/**
 * MetricsSessionProvider - URL-based session state for metrics module
 *
 * Provides a unified session filter that applies across all metrics tabs (Registration, Retention, Trends). What is
 * picked (`pick`) persists in the URL and survives tab navigation: single sessions, whole groups (At Camp, Quests, SCIT,
 * TLI) or At Camp with lengths, one or several (`utils/analyticsPick.ts` reads and writes it). Default: At Camp.
 *
 * A teen program is picked by its type, never by a session: a teen session in the address is read as its program.
 *
 * Pattern: Similar to CurrentYearContext - provider here, hook in useMetricsSession.ts
 */
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { useCurrentYear } from '../hooks/useCurrentYear'
import { useMetricsSessions, type MetricsSession } from '../hooks/useMetricsSessions'
import { metricsFilter } from '../hooks/useMetrics'
import { useSessionLineages } from '../hooks/useSessionLineages'
import { matchStaleSession } from '../utils/resolveSessionForYear'
import { MetricsSessionContext, type MetricsSessionContextType } from '../hooks/useMetricsSession'
import {
  sortSessionsByDate,
  getSessionLengthCategory,
  groupSessionsByDuration,
} from '../utils/sessionUtils'
import {
  TEEN_PROGRAM_TYPES,
  isQuestSession,
  isMainOrEmbedded,
} from '../utils/sessionTypePredicates'
import {
  groupOf,
  pickTypes,
  readPick,
  samePick,
  sentPick,
  settlePick,
  writePick,
  type AnalyticsPick,
} from '../utils/analyticsPick'
import { fileWords, namedPick } from '../pages/metrics/scopeLine'
import { UNFILTERED } from '../components/metrics/metricsControls'
import { PickInFilesContext } from '../hooks/useCsvFilename'

const SESSION_PARAM = 'session'
const VIEW_PARAM = 'view'
const COMPARE_PARAM = 'compare'
const TEEN_PIPELINE_PARAM = 'teen_pipeline'

/** A season from the URL; null for an invalid or missing one. */
function parseYearParam(param: string | null): number | null {
  if (!param) return null
  const parsed = parseInt(param, 10)
  return isNaN(parsed) ? null : parsed
}

/**
 * What the address change that dropped a session leaves behind for the page to say (`notRun`), until a new pick or season.
 * Every other setting kept in the address hands it on.
 */
interface DroppedState {
  notRun?: number[]
}
const NONE: readonly number[] = []

export function MetricsSessionProvider({ children }: { children: ReactNode }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const { pathname, state: historyState } = useLocation() as {
    pathname: string
    state: DroppedState | null
  }
  const { currentYear } = useCurrentYear()
  const [expandedRetention, setExpandedRetention] = useState(false)

  // Fetch sessions for the current year
  const {
    data: loadedSessions,
    isLoading,
    isPlaceholderData,
    error: listError,
    refetch: refetchList,
  } = useMetricsSessions(currentYear)
  const sessions = useMemo(() => loadedSessions ?? [], [loadedSessions])

  // What the address picks, then the same against this season's own sessions.
  const asked = useMemo(() => readPick(searchParams), [searchParams])
  const pick = useMemo(() => settlePick(asked, sessions), [asked, sessions])
  const {
    several,
    selectedSessionCmId,
    selectedSession,
    selectedDuration,
    selectedTeenType,
    viewMode,
  } = useMemo(() => namedPick(pick, sessions), [pick, sessions])

  // Get compare year from URL param. The season on screen is no comparison (it would read 0 change everywhere): a
  // Season change keeps the URL's other params, so ?compare= can name it. The param stays, for going back.
  const compareYear = useMemo(() => {
    const year = parseYearParam(searchParams.get(COMPARE_PARAM))
    return year === currentYear ? null : year
  }, [searchParams, currentYear])

  // Get includeTeenPipeline flag from URL param
  const includeTeenPipeline = useMemo(
    () => searchParams.get(TEEN_PIPELINE_PARAM) === '1',
    [searchParams]
  )

  const isComparing = compareYear !== null

  // A session in the address the viewed year doesn't have (Season changed, or a stale
  // bookmark) is mapped onto that year's session through the session lineage
  // map, or dropped (and the page says so: `notRun`). Only judged once the list is this year's own, never
  // keepPreviousData from the old year, and once the map has loaded: a loading
  // map would read a renamed session as gone. A map that failed to load drops
  // the session rather than guess (there is no name matching).
  const listIsThisYears = loadedSessions !== undefined && !isPlaceholderData
  const { data: lineageMap, error: lineagesError } = useSessionLineages()
  const lineagesFailed = lineagesError !== null

  useEffect(() => {
    if (!listIsThisYears) return
    const isStale = (id: number) => !sessions.some((s) => s.cm_id === id)
    const anyStale = asked.sessions.some(isStale)
    if (anyStale && !lineageMap && !lineagesFailed) return
    const notRun: number[] = []
    const mapped = asked.sessions.flatMap((id) => {
      if (!isStale(id)) return [id]
      const match = lineageMap ? matchStaleSession(sessions, lineageMap, id, currentYear) : null
      if (match === null) notRun.push(id)
      return match ?? []
    })
    // A teen session (a hand-made address, or a stale one mapped onto it) is written as its program here.
    const settled = settlePick({ ...asked, sessions: mapped }, sessions)
    if (samePick(settled, asked)) return
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        // Nothing left of it: the rest of the address says what is picked, as if it had named no session.
        if (settled.sessions.length + settled.groups.length === 0) next.delete(SESSION_PARAM)
        else writePick(next, settled)
        if (next.has('teen')) next.set(VIEW_PARAM, 'teens')
        return next
      },
      { replace: true, ...(notRun.length > 0 ? { state: { notRun } satisfies DroppedState } : {}) }
    )
  }, [asked, listIsThisYears, lineageMap, lineagesFailed, sessions, currentYear, setSearchParams])
  const notRun = historyState?.notRun ?? NONE

  const activeSessionTypes = useMemo(() => pickTypes(pick), [pick])

  // The sessions each season ran in this scope. keepPreviousData can hand back another season's list while one
  // loads: neither is used until both are their own.
  const {
    data: compareSessions,
    isPlaceholderData: compareIsPlaceholder,
    error: compareListError,
    refetch: refetchCompareList,
  } = useMetricsSessions(compareYear ?? 0)
  const sessionsRun = useMemo(() => {
    if (compareYear === null || !loadedSessions || !compareSessions) return undefined
    if (isPlaceholderData || compareIsPlaceholder) return undefined
    const types: readonly string[] = activeSessionTypes
    const inScope = (s: MetricsSession) =>
      !s.retired_at &&
      types.includes(s.session_type) &&
      (pick.lengths.length === 0 ||
        pick.lengths.some((d) => d === getSessionLengthCategory(s.start_date, s.end_date)))
    const isPicked = (s: MetricsSession) =>
      pick.sessions.length === 0 ||
      pick.sessions.includes(s.cm_id) ||
      pick.groups.some((g) => g === groupOf(s.session_type))
    return {
      current: loadedSessions.filter((s) => inScope(s) && isPicked(s)),
      prior: compareSessions.filter(inScope),
      byLength: pick.lengths.length > 0,
    }
  }, [
    compareYear,
    loadedSessions,
    isPlaceholderData,
    compareSessions,
    compareIsPlaceholder,
    activeSessionTypes,
    pick,
  ])
  // Without both lists a session with nobody in one season would read NEW or GONE: the pages wait, or say so.
  const sessionsRunError =
    compareYear !== null && !sessionsRun ? (listError ?? compareListError ?? null) : null
  const sessionsRunLoading = compareYear !== null && !sessionsRun && sessionsRunError === null
  const retrySessionsRun = useCallback(() => {
    if (listError) void refetchList()
    if (compareListError) void refetchCompareList()
  }, [listError, refetchList, compareListError, refetchCompareList])

  const sessionTypesParam = useMemo(() => {
    return activeSessionTypes.join(',')
  }, [activeSessionTypes])

  // Split sessions into camp (main/embedded only), quest, and teen groups. A session CampMinder no longer returns
  // (PERSON-RETIRE, OD-08) stays in these: Staff Analysis and Bunk Retention date and order their columns from
  // `campSessions`, and the data pages read them. MetricsSessionSelector hides a retired one where it draws options.
  const campSessions = useMemo(() => {
    return sortSessionsByDate(sessions.filter(isMainOrEmbedded))
  }, [sessions])

  const questSessions = useMemo(() => {
    return sortSessionsByDate(sessions.filter(isQuestSession))
  }, [sessions])

  const teenSessions = useMemo(() => {
    return sortSessionsByDate(
      sessions.filter((s) =>
        TEEN_PROGRAM_TYPES.includes(s.session_type as (typeof TEEN_PROGRAM_TYPES)[number])
      )
    )
  }, [sessions])

  const hasScit = useMemo(() => teenSessions.some((s) => s.session_type === 'scit'), [teenSessions])
  const hasTli = useMemo(() => teenSessions.some((s) => s.session_type === 'tli'), [teenSessions])

  // Group camp + teen sessions by duration for dropdown
  const durationGroups = useMemo(() => {
    return groupSessionsByDuration([...campSessions, ...teenSessions])
  }, [campSessions, teenSessions])

  // Pre-built filter options for metrics hooks
  const filterOptions = useMemo(
    () => metricsFilter({ sessionTypes: sessionTypesParam, ...sentPick(pick) }),
    [sessionTypesParam, pick]
  )
  const pickedSessions = filterOptions.sessionCmId ?? null
  const durationParam = filterOptions.duration

  const setPick = useCallback(
    (next: AnalyticsPick) => {
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          writePick(newParams, next)
          return newParams
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )

  // Set comparison year (null to disable)
  const setCompareYear = useCallback(
    (year: number | null) => {
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          if (year === null) {
            newParams.delete(COMPARE_PARAM)
          } else {
            newParams.set(COMPARE_PARAM, year.toString())
          }
          return newParams
        },
        { replace: true, state: historyState }
      )
    },
    [setSearchParams, historyState]
  )

  // Set teen pipeline inclusion flag (URL: teen_pipeline=1)
  const setIncludeTeenPipeline = useCallback(
    (value: boolean) => {
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          if (value) newParams.set(TEEN_PIPELINE_PARAM, '1')
          else newParams.delete(TEEN_PIPELINE_PARAM)
          return newParams
        },
        { replace: true, state: historyState }
      )
    },
    [setSearchParams, historyState]
  )

  // Every pick has the camp -> teen transition (owner, 2026-12-22, #3659): any summer program this year counts as a
  // return, so a tenth grader of an At Camp, Quests, length or one-session group can go on to a teen program, and the
  // "Include camp → teen transition" box is usable everywhere. Kept as a field for the pages and tests that read it.
  const scopeHasTeens = true

  const value: MetricsSessionContextType = useMemo(
    () => ({
      selectedSessionCmId,
      selectedSession,
      sessions,
      isLoading,
      pick,
      setPick,
      several,
      pickedSessions,
      pickedLengths: pick.lengths,
      notRun,
      viewMode,
      activeSessionTypes,
      sessionTypesParam,
      campSessions,
      questSessions,
      teenSessions,
      hasScit,
      hasTli,
      selectedTeenType,
      selectedDuration,
      durationParam,
      filterOptions,
      durationGroups,
      expandedRetention,
      setExpandedRetention,
      compareYear,
      setCompareYear,
      isComparing,
      sessionsRun,
      sessionsRunLoading,
      sessionsRunError,
      retrySessionsRun,
      includeTeenPipeline,
      setIncludeTeenPipeline,
      scopeHasTeens,
    }),
    [
      selectedSessionCmId,
      selectedSession,
      sessions,
      isLoading,
      pick,
      setPick,
      several,
      pickedSessions,
      notRun,
      viewMode,
      activeSessionTypes,
      sessionTypesParam,
      campSessions,
      questSessions,
      teenSessions,
      hasScit,
      hasTli,
      selectedTeenType,
      selectedDuration,
      durationParam,
      filterOptions,
      durationGroups,
      expandedRetention,
      compareYear,
      setCompareYear,
      isComparing,
      sessionsRun,
      sessionsRunLoading,
      sessionsRunError,
      retrySessionsRun,
      includeTeenPipeline,
      setIncludeTeenPipeline,
      scopeHasTeens,
    ]
  )

  return (
    <MetricsSessionContext value={value}>
      <PickInFilesContext value={UNFILTERED.includes(pathname) ? '' : fileWords(value)}>
        {children}
      </PickInFilesContext>
    </MetricsSessionContext>
  )
}
