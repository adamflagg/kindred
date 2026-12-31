/**
 * Hook and context for unified session filtering in the metrics module
 *
 * Similar pattern to useCurrentYear.ts - defines the context type, creates
 * the context, and provides the hook. The provider is in MetricsSessionContext.tsx.
 */
import { useContext, createContext } from 'react'
import type { MetricsSession } from './useMetricsSessions'
import type { MetricsViewMode } from '../utils/sessionTypePredicates'
import type { DurationCategory } from '../utils/sessionUtils'
import type { MetricsFilterOptions } from './useMetrics'
import type { AnalyticsPick, OneOrMore, PickedSessions } from '../utils/analyticsPick'
import type { SeveralWords } from '../pages/metrics/scopeLine'
import type { SessionsRun } from '../utils/sessionPairing'

export interface MetricsSessionContextType {
  /** The one session picked, by cm_id (null with none, or several things, picked) */
  selectedSessionCmId: number | null
  /** The full session object for the selected session (undefined if all sessions or not found) */
  selectedSession: MetricsSession | undefined
  /** Available sessions for the current year */
  sessions: MetricsSession[]
  /** Whether sessions are loading */
  isLoading: boolean
  /** All that is picked: whole groups and single sessions, or At Camp with lengths */
  pick: AnalyticsPick
  /** Pick something else, over all that was picked */
  setPick: (pick: AnalyticsPick) => void
  /** With several things picked at once, their names and what they leave out; null for one pick, which the fields here name */
  several: SeveralWords | null
  /** The sessions picked as every answer asks for them (`filterOptions.sessionCmId`); null while no single session is picked */
  pickedSessions: PickedSessions | null
  /** The lengths picked, one or several */
  pickedLengths: readonly DurationCategory[]
  /** Sessions the last season change or link named that this season did not run, by their CampMinder ID */
  notRun: readonly number[]
  /** The one view picked: 'sessions' (camp, and beside a session, a teen program or a length); null for several */
  viewMode: MetricsViewMode | null
  /** Active session types derived from viewMode + selectedSessionCmId */
  activeSessionTypes: readonly string[]
  /** Comma-joined activeSessionTypes for API calls */
  sessionTypesParam: string
  /** Main/embedded sessions only, sorted by date */
  campSessions: MetricsSession[]
  /** Quest sessions only, sorted by date */
  questSessions: MetricsSession[]
  /** scit/tli sessions for the year (window-gated upstream), sorted by date */
  teenSessions: MetricsSession[]
  /** Whether any summer SCIT sessions exist this year */
  hasScit: boolean
  /** Whether any summer TLI sessions exist this year */
  hasTli: boolean
  /** The one teen program picked (null = none) */
  selectedTeenType: 'scit' | 'tli' | null
  /** The one session length picked (null = none, or several) */
  selectedDuration: DurationCategory | null
  /** Duration param for API calls (e.g., '1-week', or several) - undefined when not filtering by duration */
  durationParam: OneOrMore<string> | undefined
  /** Pre-built filter options for metrics hooks (sessionTypes + sessionCmId/duration, mutually exclusive) */
  filterOptions: MetricsFilterOptions
  /** Camp + teen sessions grouped by duration, for the dropdown */
  durationGroups: Map<DurationCategory, MetricsSession[]>
  /** Whether expanded retention analysis is enabled (5 years instead of 3) */
  expandedRetention: boolean
  /** Toggle expanded retention analysis */
  setExpandedRetention: (v: boolean) => void
  /** Year to compare against (null = comparison mode off, as when it is the season on screen) */
  compareYear: number | null
  /**
   * With a comparison on, the sessions each season ran in the scope on screen, enrolled in or not (a picked session
   * alone this season; all of the other season's, which the lineage map matches to it). Undefined until both
   * seasons' own lists have loaded.
   */
  sessionsRun: SessionsRun | undefined
  /** A comparison is on and `sessionsRun` is still on its way */
  sessionsRunLoading: boolean
  /** A season's session list failed to load, so there is no `sessionsRun` */
  sessionsRunError: Error | null
  /** Ask again for the list that failed */
  retrySessionsRun: () => void
  /** Set the comparison year (null to disable comparison) */
  setCompareYear: (year: number | null) => void
  /** Whether comparison mode is active */
  isComparing: boolean
  /** Retention: credit the grade-10 → teen pipeline in summary numbers (URL: teen_pipeline=1) */
  includeTeenPipeline: boolean
  setIncludeTeenPipeline: (value: boolean) => void
  /** True when the active session scope includes at least one teen program (SCIT or TLI) */
  scopeHasTeens: boolean
}

export const MetricsSessionContext = createContext<MetricsSessionContextType | undefined>(undefined)

/**
 * Hook to access the metrics session context
 * Must be used within a MetricsSessionProvider
 */
export function useMetricsSession(): MetricsSessionContextType {
  const context = useContext(MetricsSessionContext)
  if (!context) {
    throw new Error('useMetricsSession must be used within a MetricsSessionProvider')
  }
  return context
}
