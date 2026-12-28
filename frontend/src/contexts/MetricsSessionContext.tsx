/**
 * MetricsSessionProvider - URL-based session state for metrics module
 *
 * Provides a unified session filter that applies across all metrics tabs
 * (Registration, Retention, Trends). Session selection persists in URL
 * params (?session=<cm_id>) and survives tab navigation.
 *
 * View mode (?view=) selects a session-type grouping: 'quests' (quest
 * sessions), 'teens' (SCIT/TLI), or 'all' (every summer type including teens).
 * Default (no view param) shows camp sessions only. Individual teen sessions
 * are selected via ?teen=<scit|tli>, never via ?session=<cm_id>.
 *
 * Duration filter (?duration=<category>) filters sessions by length category
 * (e.g., "1-week", "2-week"). Mutually exclusive with session selection --
 * setting one clears the other.
 *
 * Pattern: Similar to CurrentYearContext - provider here, hook in useMetricsSession.ts
 */
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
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
  type DurationCategory,
  DURATION_CATEGORIES,
} from '../utils/sessionUtils'
import {
  AT_CAMP_TYPES,
  LENGTH_SESSION_TYPES,
  QUEST_SESSION_TYPES,
  SUMMER_CAMP_TYPES,
  TEEN_PROGRAM_TYPES,
  isQuestSession,
  isMainOrEmbedded,
  type MetricsViewMode,
} from '../utils/sessionTypePredicates'

const SESSION_PARAM = 'session'
const VIEW_PARAM = 'view'
const COMPARE_PARAM = 'compare'
const DURATION_PARAM = 'duration'
const TEEN_PARAM = 'teen'
const TEEN_PIPELINE_PARAM = 'teen_pipeline'

/**
 * Parse session param from URL
 * Returns null for invalid/missing values
 */
function parseSessionParam(param: string | null): number | null {
  if (!param) return null
  const parsed = parseInt(param, 10)
  return isNaN(parsed) ? null : parsed
}

/**
 * Parse duration param from URL
 * Returns null for invalid/missing values
 */
function parseDurationParam(param: string | null): DurationCategory | null {
  if (param && (DURATION_CATEGORIES as readonly string[]).includes(param)) {
    return param as DurationCategory
  }
  return null
}

/**
 * Parse view param from URL
 * Returns 'sessions' for invalid/missing values
 */
function parseViewParam(param: string | null): MetricsViewMode {
  if (param === 'quests') return 'quests'
  if (param === 'all') return 'all'
  if (param === 'teens') return 'teens'
  return 'sessions'
}

/**
 * Parse teen type param from URL
 * Returns null for invalid/missing values
 */
function parseTeenTypeParam(param: string | null): 'scit' | 'tli' | null {
  if (param === 'scit') return 'scit'
  if (param === 'tli') return 'tli'
  return null
}

export function MetricsSessionProvider({ children }: { children: ReactNode }) {
  const [searchParams, setSearchParams] = useSearchParams()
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

  // Get session from URL param
  const selectedSessionCmId = useMemo(() => {
    return parseSessionParam(searchParams.get(SESSION_PARAM))
  }, [searchParams])

  // Get view mode from URL param
  const viewMode = useMemo(() => {
    return parseViewParam(searchParams.get(VIEW_PARAM))
  }, [searchParams])

  // Get duration from URL param
  const selectedDuration = useMemo(() => {
    return parseDurationParam(searchParams.get(DURATION_PARAM))
  }, [searchParams])

  // Get compare year from URL param. The season on screen is no comparison (it would read 0 change everywhere): a
  // Season change keeps the URL's other params, so ?compare= can name it. The param stays, for going back.
  const compareYear = useMemo(() => {
    const year = parseSessionParam(searchParams.get(COMPARE_PARAM))
    return year === currentYear ? null : year
  }, [searchParams, currentYear])

  // Get selected teen type from URL param
  const selectedTeenType = useMemo(() => {
    return parseTeenTypeParam(searchParams.get(TEEN_PARAM))
  }, [searchParams])

  // Get includeTeenPipeline flag from URL param
  const includeTeenPipeline = useMemo(
    () => searchParams.get(TEEN_PIPELINE_PARAM) === '1',
    [searchParams]
  )

  const isComparing = compareYear !== null

  // A ?session= the viewed year doesn't have (Season changed, or a stale
  // bookmark) is mapped onto that year's session through the session lineage
  // map, or dropped. Only judged once the list is this year's own, never
  // keepPreviousData from the old year, and once the map has loaded: a loading
  // map would read a renamed session as gone. A map that failed to load drops
  // the param rather than guess (there is no name matching).
  const sessionIsStale =
    selectedSessionCmId !== null &&
    loadedSessions !== undefined &&
    !isPlaceholderData &&
    !loadedSessions.some((s) => s.cm_id === selectedSessionCmId)
  const { data: lineageMap, error: lineagesError } = useSessionLineages()
  const lineagesFailed = lineagesError !== null

  // A teen program (scit/tli) is chosen by type (?view=teens&teen=<type>), never by ?session=:
  // a picked session forces the summer camp types below, which would filter out every teen row.
  // So a ?session= that is (or maps onto) a teen program becomes that teen view instead.
  const teenTypeOf = useCallback(
    (cmId: number | null): 'scit' | 'tli' | null => {
      if (cmId === null) return null
      return parseTeenTypeParam(sessions.find((s) => s.cm_id === cmId)?.session_type ?? null)
    },
    [sessions]
  )

  const showSessionOrTeenView = useCallback(
    (cmId: number | null) => {
      const teenType = teenTypeOf(cmId)
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          if (cmId === null || teenType !== null) newParams.delete(SESSION_PARAM)
          else newParams.set(SESSION_PARAM, cmId.toString())
          if (teenType !== null) {
            newParams.set(VIEW_PARAM, 'teens')
            newParams.set(TEEN_PARAM, teenType)
          }
          return newParams
        },
        { replace: true }
      )
    },
    [teenTypeOf, setSearchParams]
  )

  useEffect(() => {
    if (!sessionIsStale) return
    if (!lineageMap && !lineagesFailed) return
    const mapped = lineageMap
      ? matchStaleSession(sessions, lineageMap, selectedSessionCmId, currentYear)
      : null
    showSessionOrTeenView(mapped)
  }, [
    sessionIsStale,
    lineageMap,
    lineagesFailed,
    selectedSessionCmId,
    sessions,
    currentYear,
    showSessionOrTeenView,
  ])

  // A hand-made URL can name this season's teen session in ?session= (the picker never lists one).
  const selectedTeenSessionType = teenTypeOf(selectedSessionCmId)
  useEffect(() => {
    if (selectedTeenSessionType !== null) showSessionOrTeenView(selectedSessionCmId)
  }, [selectedTeenSessionType, selectedSessionCmId, showSessionOrTeenView])

  // Find the selected session object
  const selectedSession = useMemo(() => {
    if (selectedSessionCmId === null) return undefined
    return sessions.find((s) => s.cm_id === selectedSessionCmId)
  }, [selectedSessionCmId, sessions])

  // Derive active session types based on view mode and selection
  const activeSessionTypes = useMemo(() => {
    // SUMMER_CAMP_TYPES excludes scit/tli, and the backend applies session_types
    // AND session_cm_id conjunctively. Teen programs are intentionally selected
    // via selectedTeenType (type-based), NEVER via setSelectedSessionCmId. If a
    // future change makes individual teen sessions cm_id-selectable, this branch
    // MUST include the teen types or it will silently zero out the selected
    // session's own attendees (session_type ∈ SUMMER_CAMP_TYPES filters them all out).
    // A teen session in ?session= is rewritten to its teen view (effect above); until then it
    // reads as its own type, never the summer camp types.
    if (selectedTeenSessionType !== null) return [selectedTeenSessionType] as const
    if (selectedSessionCmId !== null) return SUMMER_CAMP_TYPES
    if (selectedTeenType) return [selectedTeenType] as const
    // A length counts camp sessions only: a teen program changes length apart from camp's (27 days one season, 20 the
    // next), so it would join a length in one season and not the next. Quests have their own view.
    if (selectedDuration) return LENGTH_SESSION_TYPES
    if (viewMode === 'all') return [...SUMMER_CAMP_TYPES, ...TEEN_PROGRAM_TYPES] as const
    if (viewMode === 'teens') return TEEN_PROGRAM_TYPES
    if (viewMode === 'quests') return QUEST_SESSION_TYPES
    return AT_CAMP_TYPES
  }, [selectedTeenSessionType, selectedSessionCmId, selectedTeenType, selectedDuration, viewMode])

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
      (selectedDuration === null ||
        getSessionLengthCategory(s.start_date, s.end_date) === selectedDuration)
    return {
      current: loadedSessions.filter(
        (s) => inScope(s) && (selectedSessionCmId === null || s.cm_id === selectedSessionCmId)
      ),
      prior: compareSessions.filter(inScope),
      byLength: selectedDuration !== null,
    }
  }, [
    compareYear,
    loadedSessions,
    isPlaceholderData,
    compareSessions,
    compareIsPlaceholder,
    activeSessionTypes,
    selectedDuration,
    selectedSessionCmId,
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

  // Duration param for API calls
  const durationParam = selectedDuration ?? undefined

  // Pre-built filter options for metrics hooks
  const filterOptions = useMemo(
    () =>
      metricsFilter({
        sessionTypes: sessionTypesParam,
        sessionCmId: selectedSessionCmId,
        duration: durationParam,
      }),
    [sessionTypesParam, selectedSessionCmId, durationParam]
  )

  // Set duration filter (clears session, view, and teen params)
  const setSelectedDuration = useCallback(
    (duration: DurationCategory | null) => {
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          newParams.delete(SESSION_PARAM)
          newParams.delete(VIEW_PARAM)
          newParams.delete(TEEN_PARAM)
          if (duration) {
            newParams.set(DURATION_PARAM, duration)
          } else {
            newParams.delete(DURATION_PARAM)
          }
          return newParams
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )

  // Update URL param when session changes (clears view, duration, and teen params)
  const setSelectedSessionCmId = useCallback(
    (cmId: number | null) => {
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          newParams.delete(DURATION_PARAM)
          newParams.delete(TEEN_PARAM)
          if (cmId === null) {
            newParams.delete(SESSION_PARAM)
          } else {
            newParams.set(SESSION_PARAM, cmId.toString())
            newParams.delete(VIEW_PARAM)
          }
          return newParams
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )

  // Set view mode (clears session, duration, and teen params)
  const setViewMode = useCallback(
    (mode: MetricsViewMode) => {
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          newParams.delete(SESSION_PARAM)
          newParams.delete(DURATION_PARAM)
          newParams.delete(TEEN_PARAM)
          if (mode === 'quests') {
            newParams.set(VIEW_PARAM, 'quests')
          } else if (mode === 'all') {
            newParams.set(VIEW_PARAM, 'all')
          } else if (mode === 'teens') {
            newParams.set(VIEW_PARAM, 'teens')
          } else {
            newParams.delete(VIEW_PARAM)
          }
          return newParams
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )

  // Set teen sub-type (clears session, view, and duration params)
  const setSelectedTeenType = useCallback(
    (t: 'scit' | 'tli' | null) => {
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          newParams.delete(SESSION_PARAM)
          newParams.delete(VIEW_PARAM)
          newParams.delete(DURATION_PARAM)
          if (t) {
            newParams.set(TEEN_PARAM, t)
          } else {
            newParams.delete(TEEN_PARAM)
          }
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
        { replace: true }
      )
    },
    [setSearchParams]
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
        { replace: true }
      )
    },
    [setSearchParams]
  )

  // Clear session filter
  const clearSession = useCallback(() => {
    setSelectedSessionCmId(null)
  }, [setSelectedSessionCmId])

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
      setSelectedSessionCmId,
      clearSession,
      viewMode,
      setViewMode,
      activeSessionTypes,
      sessionTypesParam,
      campSessions,
      questSessions,
      teenSessions,
      hasScit,
      hasTli,
      selectedTeenType,
      setSelectedTeenType,
      selectedDuration,
      setSelectedDuration,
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
      setSelectedSessionCmId,
      clearSession,
      viewMode,
      setViewMode,
      activeSessionTypes,
      sessionTypesParam,
      campSessions,
      questSessions,
      teenSessions,
      hasScit,
      hasTli,
      selectedTeenType,
      setSelectedTeenType,
      selectedDuration,
      setSelectedDuration,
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

  return <MetricsSessionContext value={value}>{children}</MetricsSessionContext>
}
