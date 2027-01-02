/**
 * Centralized query keys for consistent caching
 *
 * Always use these factory functions for query keys to ensure:
 * 1. Type-safe cache invalidation
 * 2. Consistent key structure across components
 * 3. Proper cache sharing between related queries
 */
import type { AuditQuery } from '../types/auditLog'
import type { OneOrMore, PickedSessions } from './analyticsPick'

export interface SolverRunsFilters {
  sessionId?: number
  sourceKind?: 'production' | 'scenario' | 'all'
  sweepId?: string
  /** When true, restrict to runs not associated with any sweep. */
  manualOnly?: boolean
  hideFailed?: boolean
  since?: string
  /**
   * Scopes runs to a specific year via the `year` column on `solver_runs`.
   * Omit for no year scoping (used in tests and non-year-scoped views).
   */
  year?: number
}

export const queryKeys = {
  // Sessions (Tier 1 - sync data)
  sessions: (year: number) => ['sessions', year] as const,
  allSessions: (year: number) => ['all-sessions', year] as const,
  /**
   * The bunking board's one read of the year's camp_sessions: the hierarchy hook, the bunks query
   * and the campers query all find their session in it. Under the `all-sessions` prefix so the
   * solver's `invalidateQueries({ queryKey: ['all-sessions'] })` still refreshes it; kept apart
   * from `allSessions(year)`, which AllCampersView fills with a differently filtered list.
   */
  boardYearSessions: (year: number) => ['all-sessions', year, 'board'] as const,
  /** The season's session names (Camperships' Season tabs; Decision 28). Not under the aid prefix: aid writes don't move it. */
  campSessionNames: (year: number) => ['camp-sessions', 'names', year] as const,
  /** The Rules card's session catalog (type, parent, date, order): `camp-sessions`, so a completed sync refreshes it. */
  campSessionCatalog: (year: number) => ['camp-sessions', 'catalog', year] as const,
  /** Every season's session names and parents (`useSeasonIndex`): `camp-sessions`, so a completed sync refreshes it. */
  campSessionsEverySeason: () => ['camp-sessions', 'every-season'] as const,
  /** The names staff gave every season's sessions (`SessionNamesGate`): `camp-sessions`, so a completed sync refreshes it. */
  campSessionGivenNames: () => ['camp-sessions', 'given-names'] as const,
  allSessionsList: (year: number) => ['sessions', 'list', year] as const,
  /** One season's record: CampMinder reuses a session id across years, so the id alone names several. */
  session: (year: number, cmId: number | undefined) => ['session', year, cmId] as const,
  sessionGroups: (year: number) => ['session-groups', year] as const,
  sessionPrograms: (year: number) => ['session-programs', year] as const,

  // Campers (Tier 1 - sync data)
  allCampers: () => ['all-campers'] as const,
  /** The All Campers list, cabins included. `allCampers()` is its prefix. */
  allCampersForYear: (year: number) => ['all-campers', year] as const,
  // Compare Scenarios' CampMinder column: `bunk_assignments` of the session and its all-gender part, and the prefix a
  // sync refreshes.
  productionAssignments: (sessionCmIds: readonly number[], year: number) =>
    ['production-assignments', sessionCmIds, year] as const,
  productionAssignmentsPrefix: () => ['production-assignments'] as const,
  camper: (id: string) => ['camper', id] as const,
  // The board's bunks and campers. The session is the SECOND segment because the solver and
  // drag-drop writers invalidate by `['bunks' | 'campers', selectedSession]`; the year is in the key
  // because that id is a CampMinder id, reused across seasons.
  campersForSession: (
    selectedSession: string | undefined,
    agSessionIds: string[],
    year: number,
    scenarioId: string | undefined
  ) => ['campers', selectedSession, agSessionIds.toSorted(), year, scenarioId] as const,

  // Bunks (Tier 1 - sync data)
  bunksForSession: (
    selectedSession: string | undefined,
    sessionCmId: number | undefined,
    agSessionIds: string[],
    year: number
  ) => ['bunks', selectedSession, sessionCmId, agSessionIds.toSorted(), year] as const,

  // Invalidation prefixes for the two roots the summer board reads through.
  // A writer that knows only "the bunking data moved" cannot name the session,
  // its AG children or the open scenario, so it has to invalidate by root or it
  // matches nothing that is cached. See `invalidateBunkingQueries`
  // (utils/queryInvalidation.ts).
  bunksPrefix: () => ['bunks'] as const,
  campersPrefix: () => ['campers'] as const,
  // `useBunkNames` (hooks/useBunkNames.ts) — the social graph's bunk picker and
  // its label fallback. An inline key, and it reads `bunk_plans` and `bunks`.
  bunkNamesPrefix: () => ['bunk-names'] as const,
  // Three inline `bunk_plans` readers, none of which the two roots above
  // reach: a prefix matches from the FIRST element, so `['bunks']` does not
  // match `['session-bunks', …]`. All three sit behind the app default 30
  // minute staleTime like everything else on this list.
  //   `AllCampersView`      — the camper table's bunk filter
  //   `BunkSocialGraphModal`— the graph's own bunk navigation
  //   `useSessionHierarchy` — gates which child sessions are offered at all
  allBunksWithPlansPrefix: () => ['all-bunks-with-plans'] as const,
  sessionBunksPrefix: () => ['session-bunks'] as const,
  sessionBunkPlanCountsPrefix: () => ['session-bunk-plan-counts'] as const,

  // Enrollment (Tier 1 - sync data)
  enrolledCampers: (personCmId: number, year: number) =>
    ['enrolled-campers', personCmId, year] as const,
  // The invalidation prefix: the full camper page (`useCamperEnrollment`) reads
  // the CURRENT year's `bunk_assignments` through this, and a sync-completion
  // handler knows no person. The side panel's read is `camperDetails`.
  enrolledCampersPrefix: () => ['enrolled-campers'] as const,
  // Enrolled attendee cm_ids for a session and its all-gender part — used to exclude staff from
  // scenario-comparison counts (staff hold assignments but no attendee row, #1791).
  enrolledAttendeeCmIds: (sessionCmIds: readonly number[], year: number) =>
    ['enrolled-attendee-cmids', sessionCmIds, year] as const,

  // Historical data (Tier 1 - sync data)
  historicalBunking: (personCmId: number, year: number) =>
    ['historical-bunking', personCmId, year] as const,

  // Statistics (Tier 1 - sync data)
  /** One session's counts on the Summer sessions page: campers, placed and unplaced. */
  sessionStats: (sessionId: string, sessionType: string) =>
    ['session-stats', sessionId, sessionType] as const,
  sessionStatsPrefix: () => ['session-stats'] as const,

  // Scenarios (Tier 2 - user data)
  savedScenarios: (sessionCmId: number, year?: number) =>
    year
      ? (['saved-scenarios', sessionCmId, year] as const)
      : (['saved-scenarios', sessionCmId] as const),
  scenario: (id: string) => ['scenario', id] as const,

  // Session Campers (Tier 1 - sync data, shared by CreateRequestModal + EditableRequestTarget)
  sessionCampers: (sessionId: number, year: number) =>
    ['session-campers', sessionId, year] as const,

  // Bunk Requests (Tier 2 - user data)
  bunkRequests: (sessionId: string, year: number) => ['bunk-requests', sessionId, year] as const,
  // Count uses same 'bunk-requests' prefix so invalidateQueries({ queryKey: ['bunk-requests'] })
  // automatically invalidates the tab-badge count without additional call sites.
  bunkRequestsCount: (selectedSession: string, year: number, ...rest: unknown[]) =>
    ['bunk-requests', 'count', selectedSession, year, ...rest] as const,
  // The Requests tab's list: every live request of a session and the all-gender ones under it.
  sessionRequests: (sessionCmIds: readonly number[], year: number) =>
    ['bunk-requests', 'session', sessionCmIds, year] as const,
  // Where the friends are who are asked for but not enrolled in that session.
  friendPlaces: (sessionCmIds: readonly number[], year: number, friendCmIds: readonly number[]) =>
    ['friend-places', sessionCmIds, year, friendCmIds] as const,
  lastYearCabins: (sessionCmId: number, year: number, camperCmIds: readonly number[]) =>
    ['last-year-cabins', sessionCmId, year, camperCmIds] as const,
  // Solver/movement status derived from bunk requests (no parameters — global flag).
  bunkRequestStatus: () => ['bunk-request-status'] as const,

  // Compare Scenarios (Tier 2 - user data): a scenario's cabins, and each side's scores.
  draftAssignments: (scenarioId: string, sessionCmId: number, year: number) =>
    ['draft-assignments', scenarioId, sessionCmId, year] as const,
  /** One camper's cabins in a scenario (the camper panel). Under the same prefix: every move invalidates it. */
  scenarioCabins: (scenarioId: string | null, personCmId: number | null, year: number) =>
    ['draft-assignments', 'camper', scenarioId, personCmId, year] as const,
  draftAssignmentsPrefix: () => ['draft-assignments'] as const,
  scenarioValidation: (scenarioId: string, sessionCmId: number, year: number) =>
    ['scenario-validation', scenarioId, sessionCmId, year] as const,
  scenarioValidationPrefix: () => ['scenario-validation'] as const,

  // Locked Groups (Tier 2 - user data). The records themselves, as the board's lock provider reads them.
  lockedGroups: (scenarioId: string | null, sessionId: string | null, year: number) =>
    ['locked-groups', scenarioId, sessionId, year] as const,
  // Compare's camper → group pairs: another shape, so its own key. It starts with the one above, so a
  // lock write that refreshes the records refreshes these too.
  lockedGroupsByCamper: (scenarioId: string, sessionId: string, year: number) =>
    ['locked-groups', scenarioId, sessionId, year, 'by-camper'] as const,

  // Sync Status (Tier 2 - frequently updated)
  syncStatus: () => ['sync-status'] as const,
  // One synced season's per-job statuses (Manage > Sync, `?year=`). Under the syncStatus()
  // prefix, so every invalidation of the payload reaches it too.
  syncStatusForYear: (year: number) => ['sync-status', year] as const,
  syncStatusForService: (service: string) => ['sync-status', service] as const,
  /** The Jotform pull the weekend header is watching. Client state, never fetched: it
   * outlives the button, which unmounts when staff leave the weekend (kindred#3666). */
  jotformPullWatch: () => ['jotform-pull-watch'] as const,
  // Sync Phases (Tier 1 - changes only when someone edits syncJobMeta in code, i.e. on
  // deploy) -- inherits the app default staleTime rather than sync-status's polling cadence.
  syncPhases: () => ['sync-phases'] as const,
  /** Admin > Sync's session matching audit; a finished `sessions` sync invalidates it. */
  sessionLineageAudit: () => ['session-lineage-audit'] as const,
  /** Manage > Sync's summers with no cabins; a finished sessions, attendees or assignments sync invalidates it. */
  missingCabins: () => ['missing-cabins'] as const,
  csvPipelineStatus: () => ['csv-pipeline-status'] as const,
  lastUploadSummaryPrefix: () => ['lastUploadSummary'] as const,
  lastUploadSummary: (year: number) => ['lastUploadSummary', year] as const,
  sessionUploadChangesPrefix: () => ['sessionUploadChanges'] as const,
  // sessionCmIds is sorted so cache identity is stable regardless of the
  // caller's [sessionCmId, ...agSessionCmIds] order (matches cohortBunkAssignments).
  sessionUploadChanges: (runId: string, sessionCmIds: number[]) =>
    ['sessionUploadChanges', runId, sessionCmIds.toSorted((a, b) => a - b)] as const,
  // The live requests behind that upload's answers. Under the 'bunk-requests' prefix, so every
  // decision staff make on a request refreshes the "N new" button and its window. The campers are in
  // the key because the read names them, and a run still being written gains campers.
  uploadedRequests: (runId: string, sessionCmIds: number[], camperCmIds: number[]) =>
    [
      'bunk-requests',
      'uploaded',
      runId,
      sessionCmIds.toSorted((a, b) => a - b),
      camperCmIds.toSorted((a, b) => a - b),
    ] as const,

  // Users (Tier 2 - user data)
  users: () => ['users'] as const,

  // RBAC (Tier 2 - user data)
  roles: () => ['roles'] as const,
  userRoles: () => ['user-roles'] as const,
  userRolesForUser: (userId: string) => ['user-roles', userId] as const,
  permissionRegistry: () => ['permission-registry'] as const,
  permissionDescriptions: () => ['permission-descriptions'] as const,

  // The version each server's image was built at (useDeployedVersions).
  // Valid until the next deploy: 5 min stale, refetched on focus, and the
  // feedback modal invalidates the api's on open.
  deployedVersion: (component: 'api' | 'pocketbase') => ['deployed-version', component] as const,

  // Admin/Config (Tier 2 - user data)
  adminSettings: () => ['admin-settings'] as const,
  adminSessions: (year: number) => ['admin-sessions', year] as const,
  solverConfig: () => ['solver-config'] as const,

  // Debug (Tier 2 - frequently updated during testing)
  parseAnalysis: (filters?: {
    sessionCmId?: number | undefined
    sourceField?: string | undefined
  }) =>
    filters
      ? (['parse-analysis', filters.sessionCmId, filters.sourceField] as const)
      : (['parse-analysis'] as const),
  parseAnalysisDetail: (id: string) => ['parse-analysis', id] as const,
  originalRequests: (
    year: number,
    filters?: {
      sessionCmId?: number | undefined
      sourceField?: string | undefined
    }
  ) =>
    filters
      ? (['original-requests', year, filters.sessionCmId, filters.sourceField] as const)
      : (['original-requests', year] as const),
  originalRequestsWithStatus: (
    year: number,
    filters?: {
      sessionCmId?: number | undefined
      sourceField?: string | undefined
    }
  ) =>
    filters
      ? (['original-requests-with-status', year, filters.sessionCmId, filters.sourceField] as const)
      : (['original-requests-with-status', year] as const),
  parseResultWithFallback: (originalRequestId: string) =>
    ['parse-result-with-fallback', originalRequestId] as const,

  // Prompts (Tier 2 - editable config files)
  prompts: () => ['prompts'] as const,
  prompt: (name: string) => ['prompts', name] as const,

  // Pipeline Debug (Tier 2 - frequently updated during testing)
  pipelineTracePrefix: ['pipeline-trace'] as const,
  pipelineSummaryPrefix: ['pipeline-summary'] as const,
  pipelineRuns: () => ['pipeline-runs'] as const,
  pipelineSummary: (runId: string, filters?: Record<string, unknown>) =>
    filters
      ? (['pipeline-summary', runId, filters] as const)
      : (['pipeline-summary', runId] as const),
  pipelineTrace: (traceId: string) => ['pipeline-trace', traceId] as const,
  pipelineTracesByCamper: (cmId: number) => ['pipeline-traces-camper', cmId] as const,
  searchPersons: (query: string, year: number) => ['search-persons', query, year] as const,
  originalRequestsByCamper: (cmId: number, year: number) =>
    ['original-requests-camper', cmId, year] as const,
  browseOriginalRequests: (
    year: number,
    filters?: { session_cm_id?: number; source_field?: string }
  ) =>
    filters
      ? (['browse-original-requests', year, filters.session_cm_id, filters.source_field] as const)
      : (['browse-original-requests', year] as const),

  // Metrics (Tier 1 - sync data, historical analysis)
  retention: (
    baseYear: number,
    compareYear: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>,
    includeTeenPipeline?: boolean,
    samePointOf?: number,
    pickedIn?: number
  ) =>
    [
      'metrics',
      'retention',
      baseYear,
      compareYear,
      sessionTypes,
      sessionCmId,
      duration,
      // A same-point read (#3207 PR 11) is its own entry; the teen flag stays last
      samePointOf,
      pickedIn,
      includeTeenPipeline,
    ] as const,
  /** Root prefix of every Analytics query: a finished sync refetches them all (useAnalyticsSyncRefetch). */
  metricsRoot: () => ['metrics'] as const,
  metricsSessionsRoot: () => ['metrics', 'sessions'] as const,
  metricsSessions: (year: number) => ['metrics', 'sessions', year] as const,
  // Does a season have any countable summer attendee rows? Drives Analytics' empty state (PR 4).
  metricsSeasonRows: (year: number) => ['metrics', 'season-rows', year] as const,
  /** What two seasons beside each other leave out of a view, because camp cancelled it in one of them. */
  notCompared: (
    year: number,
    compareYear: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>
  ) => ['metrics', 'not-compared', year, compareYear, sessionTypes, sessionCmId, duration] as const,
  /** Root prefix for invalidating every Overview read at once: its Session Details show each session's Max. */
  registrationRoot: () => ['metrics', 'registration'] as const,
  registration: (
    year: number,
    sessionTypes?: string,
    statuses?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>,
    samePointOf?: number,
    samePointAllYear?: boolean,
    allParts?: boolean,
    pickedIn?: number,
    beside?: number
  ) =>
    [
      'metrics',
      'registration',
      year,
      sessionTypes,
      statuses,
      sessionCmId,
      duration,
      samePointOf,
      samePointAllYear,
      allParts,
      pickedIn,
      beside,
    ] as const,
  historical: (
    years?: string,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>
  ) => ['metrics', 'historical', years, sessionTypes, sessionCmId, duration] as const,
  retentionTrends: (
    currentYear: number,
    numYears?: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>,
    includeTeenPipeline?: boolean
  ) =>
    [
      'metrics',
      'retention-trends',
      currentYear,
      numYears,
      sessionTypes,
      sessionCmId,
      duration,
      includeTeenPipeline,
    ] as const,
  waitlist: (
    year: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>,
    samePointOf?: number,
    pickedIn?: number,
    beside?: number
  ) =>
    [
      'metrics',
      'waitlist',
      year,
      sessionTypes,
      sessionCmId,
      duration,
      samePointOf,
      pickedIn,
      beside,
    ] as const,
  cancellations: (
    year: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>,
    samePointOf?: number,
    pickedIn?: number,
    beside?: number
  ) =>
    [
      'metrics',
      'cancellations',
      year,
      sessionTypes,
      sessionCmId,
      duration,
      samePointOf,
      pickedIn,
      beside,
    ] as const,
  drilldown: (
    year: number,
    breakdownType?: string,
    breakdownValue?: string,
    sessionCmId?: PickedSessions,
    sessionTypes?: string,
    statusFilter?: string,
    compareYear?: number,
    duration?: OneOrMore<string>,
    includeTeenPipeline?: boolean,
    allParts?: boolean,
    returnedOnly?: boolean,
    asOf?: string,
    pickedIn?: number,
    beside?: number
  ) =>
    [
      'metrics',
      'drilldown',
      year,
      breakdownType,
      breakdownValue,
      sessionCmId,
      sessionTypes,
      statusFilter,
      compareYear,
      duration,
      allParts,
      returnedOnly,
      asOf,
      pickedIn,
      beside,
      includeTeenPipeline,
    ] as const,

  // Registration Config (Tier 2 - user data)
  registrationDatesConfig: (year: number) => ['registration-dates-config', year] as const,
  // The season's aid application deadline and whether Round 1 has locked it (GET /api/season-facts/{year})
  seasonFacts: (year: number) => ['season-facts', year] as const,
  /** Every season's: Copy from last year reads two, so a write refreshes them all. */
  seasonFactsPrefix: () => ['season-facts'] as const,
  /** The boxes for a season's short and tiny session names, and which sessions have none. */
  sessionNames: (year: number) => ['session-names', year] as const,
  /** Every session of a season with its cancelled mark (Manage › Registration's cancellation mode). */
  cancelledSessions: (year: number) => ['cancelled-sessions', year] as const,
  gradeEligibilityConfig: (year: number) => ['grade-eligibility-config', year] as const,
  gradeEligibilityThreshold: (year: number) => ['grade-eligibility-threshold', year] as const,
  sessionAvailability: (
    year: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>
  ) => ['metrics', 'session-availability', year, sessionTypes, sessionCmId, duration] as const,
  /** Root prefix for invalidating every session-availability query at once. Under 'metrics', so a sync reaches it. */
  sessionAvailabilityRoot: () => ['metrics', 'session-availability'] as const,
  sessionBudgetConfig: (year: number) => ['session-budget-config', year] as const,
  /** Copy from last year's own config reads (Manage › Registration), one per category, year and filter. */
  populateConfig: (category: string, year: number, extraFilter: string) =>
    ['populate-config', category, year, extraFilter] as const,
  /** Root prefix for every Copy-from-last-year config read. */
  populateConfigRoot: () => ['populate-config'] as const,

  // Forecast (Tier 1 - sync data)
  forecast: (
    year: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    /** A registration day, or the opening whose Day 1 is read. */
    point?: number | string,
    duration?: OneOrMore<string>
  ) => ['metrics', 'forecast', year, sessionTypes, sessionCmId, point, duration] as const,
  /** Its Weekend and Bay Area sections, read at the same `point`. */
  forecastPrograms: (year: number, point?: number | string) =>
    ['metrics', 'forecast', 'programs', year, point] as const,
  /** Root prefix for invalidating every forecast query at once. */
  forecastRoot: () => ['metrics', 'forecast'] as const,
  forecastWeekOptions: (year: number) => ['metrics', 'forecast', 'week-options', year] as const,

  // Analytics › Today (Tier 1 - sync data; #3207 PR 8). Session fill reads the budget goals and
  // Maxes the admin config edits, so its writers invalidate todayRoot() too.
  todaySessions: (
    year: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>
  ) => ['metrics', 'today', 'sessions', year, sessionTypes, sessionCmId, duration] as const,
  todayRecent: (
    year: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>
  ) => ['metrics', 'today', 'recent', year, sessionTypes, sessionCmId, duration] as const,
  // Registration › Overview's Session Details with no session picked (sync data): the sessions a split or a merge links
  overviewPairs: (year: number, compareYear: number) =>
    ['metrics', 'overview-pairs', year, compareYear] as const,
  /** Root prefix for invalidating every Today query at once. */
  todayRoot: () => ['metrics', 'today'] as const,

  // Camper Cohorts (Tier 1 - sync data, per-session school/congregation/city counts)
  camperCohorts: (personCmId: number | null, sessionCmId: number, year: number) =>
    ['camper-cohorts', personCmId, sessionCmId, year] as const,
  // Cohort Request Relations (Tier 2 - user-editable, drives modal badges)
  cohortRequestRelations: (personCmId: number | null, sessionCmId: number, year: number) =>
    ['cohort-request-relations', personCmId, sessionCmId, year] as const,
  // Cohort Bunk Assignments (Tier 2 — scenario or production assignments
  // shown inline next to each row). Keyed by scenarioId so production view
  // (null) and each scenario gets its own cache entry.
  cohortBunkAssignments: (
    scenarioId: string | null,
    sessionCmId: number,
    year: number,
    personCmIds: number[]
  ) => ['cohort-bunk-assignments', scenarioId, sessionCmId, year, personCmIds.toSorted()] as const,
  // The invalidation prefix: the real key carries a scenario, a session, a year
  // AND the exact cohort, none of which a sync-completion handler knows.
  cohortBunkAssignmentsPrefix: () => ['cohort-bunk-assignments'] as const,

  // Camper Request Summary (Tier 2 - user data, used in expanded row)
  camperRequestSummary: (requesterCmId: number, year: number) =>
    ['camper-request-summary', requesterCmId, year] as const,
  camperRequestSummaryPrefix: () => ['camper-request-summary'] as const,
  camperRequestSummaryPersons: (requesteeIds: number[], year: number) =>
    ['camper-request-summary-persons', requesteeIds, year] as const,

  // Social Graph (Tier 1 - sync data)
  socialGraph: (sessionCmId: number, year: number, scenarioId: string | null = null) =>
    ['social-graph', sessionCmId, year, scenarioId] as const,
  bunkSocialGraph: (
    bunkCmId: number,
    sessionCmId: number,
    year: number,
    scenarioId: string | null = null
  ) => ['bunk-social-graph', bunkCmId, sessionCmId, year, scenarioId] as const,
  /**
   * Scoped social graph keyed by useScopedGraphData (the hook actually used by
   * SocialNetworkGraph.tsx). Lives under the same `'social-graph'` root as the
   * unscoped variant so a single `socialGraphPrefix()` invalidation covers both
   * — see the prefix factory below for rationale.
   *
   * `unitsKey`/`bunksKey` are the comma-joined sorted filter signatures emitted
   * by useScopedGraphData; the caller is responsible for stable sorting.
   */
  scopedSocialGraph: (
    sessionCmIds: readonly number[],
    year: number,
    scenarioId: string | null,
    unitsKey: string,
    bunksKey: string,
    cross: boolean
  ) =>
    ['social-graph', 'scoped', sessionCmIds, year, scenarioId, unitsKey, bunksKey, cross] as const,
  // A main session's all-gender groups (resolved via parent_id + bunk_plans).
  linkedAgSession: (mainSessionCmId: number, year: number) =>
    ['linked-ag-session', mainSessionCmId, year] as const,
  // The invalidation prefix. This query answers "do the all-gender groups have
  // bunk_plans yet", so a bunking refresh that CREATES them is exactly what has
  // to make the AG tab appear — see `invalidateBunkingQueries`.
  linkedAgSessionPrefix: () => ['linked-ag-session'] as const,

  // Staff (Tier 1 - sync data)
  bunkStaff: (year: number) => ['bunk-staff', year] as const,
  // Prefix for invalidation: the bunk names this maps staff onto come out of
  // the `bunks` table, which a bunking refresh rewrites.
  bunkStaffPrefix: () => ['bunk-staff'] as const,

  // Geo Management (Tier 2 - user data)
  // Every geo read, the Analytics map's included: what a save on that page makes stale.
  geoPrefix: () => ['geo'] as const,
  geoGaps: (category: string, year: number, activeOnly?: boolean) =>
    ['geo', 'gaps', category, year, activeOnly] as const,
  geoCanonicals: (category: string, query: string, year: number) =>
    ['geo', 'canonicals', category, query, year] as const,
  geoAllCanonicals: (category: string, year: number, inUse: boolean, activeOnly: boolean) =>
    ['geo', 'all-canonicals', category, year, inUse, activeOnly] as const,
  geoSources: (category: string, canonicalName: string, year: number, activeOnly: boolean) =>
    ['geo', 'sources', category, canonicalName, year, activeOnly] as const,
  geoOverrides: (category: string, year: number) => ['geo', 'overrides', category, year] as const,
  geoSavedNames: (category: string, year: number) =>
    ['geo', 'saved-names', category, year] as const,
  geoOverrideCoords: (year: number) => ['geo', 'override-coords', year] as const,

  // Day 1 Registration (Tier 1 - sync data, historical analysis)
  day1: (
    year: number,
    sessionTypes?: string,
    sessionCmId?: PickedSessions,
    duration?: OneOrMore<string>
  ) => ['metrics', 'day1', year, sessionTypes, sessionCmId, duration] as const,

  // Velocity (Tier 1 - sync data, historical analysis)
  velocity: (
    year: number,
    sessionCmId?: PickedSessions,
    compareYears?: string,
    sessionTypes?: string,
    splitByGender?: boolean,
    metric?: string,
    duration?: OneOrMore<string>,
    genderBasis?: string
  ) =>
    [
      'metrics',
      'velocity',
      year,
      sessionCmId,
      compareYears,
      sessionTypes,
      splitByGender,
      metric,
      duration,
      genderBasis,
    ] as const,

  // Prefix factories for broad invalidation of bunk_request data.
  bunkRequestsPrefix: () => ['bunk-requests'] as const,
  allBunkRequestsPrefix: () => ['all-bunk-requests'] as const,
  personBunkRequestsPrefix: () => ['person-bunk-requests'] as const,
  personAllBunkRequestsPrefix: () => ['person-all-bunk-requests'] as const,
  requestSatisfactionPrefix: () => ['request-satisfaction'] as const,
  cohortRequestRelationsPrefix: () => ['cohort-request-relations'] as const,
  // Prefix factories for social-graph invalidation (Issue #1040).
  // Passing the bare prefix catches every keyed variant under each root:
  //   ['social-graph', sessionCmId, year, scenarioId]                — unscoped
  //   ['social-graph', 'scoped', sessionCmIds, year, ...filterSig]    — scoped (live graph)
  //   ['bunk-social-graph', bunkCmId, sessionCmId, year, scenarioId] — bunk subgraph
  // The `'scoped'` variant lives under the same root so a single
  // `socialGraphPrefix()` invalidation refreshes useScopedGraphData, which
  // SocialNetworkGraph.tsx renders from.
  socialGraphPrefix: () => ['social-graph'] as const,
  bunkSocialGraphPrefix: () => ['bunk-social-graph'] as const,

  // Satisfaction (Tier 2 - computed from solver + bunk assignments)
  satisfaction: (sessionCmId: number, year: number, scenarioId: string | null = null) =>
    ['satisfaction', sessionCmId, year, scenarioId] as const,
  satisfactionPrefix: () => ['satisfaction'] as const,

  // Parameterized fetch-site factories (Issue #1023, #1084)
  allBunkRequests: (sessionCmId: number, year: number) =>
    ['all-bunk-requests', sessionCmId, year] as const,
  // All three factories below require the caller to gate with enabled: !!cmId.
  // Caller must gate the consuming query with `enabled: !!cmId`. Passing
  // `undefined` produces a key like `['person-bunk-requests', undefined, year]`
  // which is fine as long as the query never actually runs.
  personBunkRequests: (cmId: number | undefined, year: number) =>
    ['person-bunk-requests', cmId, year] as const,
  personAllBunkRequests: (cmId: number | undefined, year: number) =>
    ['person-all-bunk-requests', cmId, year] as const,
  /**
   * Cache key for client-derived satisfaction snapshots.
   *
   * `requestIdsKey` is the caller's responsibility to compute as a stable,
   * sort-stable stringification of the request IDs that feed the snapshot —
   * conventionally `[...ids].sort().join(',')`. Without sort stability the
   * cache slot churns across renders even when the inputs are the same.
   *
   * Caller should also gate the consuming query with `enabled: !!personCmId`
   * (or similar) to avoid running with undefined ids.
   */
  requestSatisfaction: (
    personCmId: number | undefined,
    assignedBunkCmId: number | undefined,
    sessionCmId: number | undefined,
    camperGrade: number | undefined,
    year: number,
    requestIdsKey: string
  ) =>
    [
      'request-satisfaction',
      personCmId,
      assignedBunkCmId,
      sessionCmId,
      camperGrade,
      year,
      requestIdsKey,
    ] as const,

  // Parameterized fetch-site factories for CamperDetailsPanel (Issue #1025)
  camperDetails: (camperId: string, year: number) => ['camper-details', camperId, year] as const,
  camperDetailsPrefix: () => ['camper-details'] as const,
  // A camper's siblings and the cabin each is in (useSiblings).
  camperSiblings: (
    householdId: number | undefined,
    personCmId: number | null,
    year: number,
    viewer: 'child' | 'adult'
  ) => ['camper-siblings', householdId, personCmId, year, viewer] as const,
  camperSiblingsPrefix: () => ['camper-siblings'] as const,
  personForSiblings: (camperId: string, year: number) =>
    ['person-for-siblings', camperId, year] as const,
  // Filter: `requester.cm_id = {cmId}`. Returns denormalized
  // OriginalBunkData[] (used by useOriginalBunkData). Caller must gate
  // with `enabled: !!cmId`.
  originalBunkRequestsByRequesterCmId: (cmId: number | undefined, year: number) =>
    ['original-bunk-requests-by-requester-cm-id', cmId, year] as const,
  originalBunkRequestsByRequesterPrefix: () =>
    ['original-bunk-requests-by-requester-cm-id'] as const,
  // Source-link keys are auxiliary — only merge/split mutations rewrite
  // source linkages. Pass `includeSourceLinks: true` to invalidate these.
  sourceLinksPrefix: () => ['source-links'] as const,
  expandedSourceLinksPrefix: () => ['expanded-source-links'] as const,
  /** The answers a joined request came from, with their words. */
  expandedSourceLinks: (requestId: string) => ['expanded-source-links', requestId] as const,
  /** What is merged into one request: the Split window's list. */
  absorbedRequests: (requestId: string | undefined) => ['absorbed-requests', requestId] as const,
  /** The link to its own answer. Under the same prefix: a merge or a split changes both. */
  ownSourceLink: (requestId: string | undefined) =>
    ['absorbed-requests', requestId, 'own-source-link'] as const,
  absorbedRequestsPrefix: () => ['absorbed-requests'] as const,

  // Solver runs (debug view) — see frontend/src/hooks/useSolverRuns.ts
  solverRunsPrefix: () => ['solver-runs'] as const,
  solverRuns: (filters?: SolverRunsFilters) => ['solver-runs', filters ?? {}] as const,

  // Solver pre-validate (debug view) — see frontend/src/pages/summer/SolverDebugPage
  preCheck: (sessionCmId: number | null, year: number) => ['pre-check', sessionCmId, year] as const,
  /** Every pre-check report. It is made from requests, attendees, bunks and bunk plans, never from who is placed. */
  preCheckPrefix: () => ['pre-check'] as const,

  // Solver post-check validation (popout) — see frontend/src/pages/PostCheckPopout.
  // Year-scoped (mirrors the satisfaction key): CampMinder reuses session ids
  // across years, so the key must include year or a season switch reuses the
  // same cache slot and serves stale prior-year validator data.
  postCheck: (sessionCmId: number | null, year: number, scenarioId: string | undefined) =>
    ['post-check', sessionCmId, year, scenarioId] as const,
  /** Root prefix for invalidating every post-check query at once (all sessions/scenarios/years). */
  postCheckPrefix: () => ['post-check'] as const,

  // Saved scenarios list (year-scoped) — see frontend/src/hooks/useScenarioList.ts
  scenariosList: (year: number) => ['scenarios', 'list', year] as const,

  // Weekend lodging (family camp + adult weekends)
  weekendSessions: (year: number) => ['weekend-sessions', year] as const,
  /** The lander's single batched read: every weekend in a year, with counts. */
  weekendSummary: (year: number) => ['weekend-summary', year] as const,
  /**
   * `scenario` is the empty string for the CampMinder mirror and a
   * `saved_scenarios` id for a draft. It is REQUIRED rather than defaulted:
   * a scenario replaces the mirror (kindred#1974), so a call site that
   * forgot it would read a populated board out of the mirror's cache slot
   * and never refetch — these queries inherit the app default 30 minute
   * staleTime. Making it required puts that mistake in front of tsc.
   */
  weekendRoster: (year: number, sessionCmId: number, scenario: string) =>
    ['weekend-roster', year, sessionCmId, scenario] as const,
  /**
   * The write-in push comparison (kindred#2477): a scenario's write-ins
   * against the live board, for one weekend. `scenario` is required for the
   * same reason `weekendRoster` requires it — there is no meaningful "push
   * preview" for the mirror itself, only for a draft compared against it.
   */
  pushPreview: (year: number, sessionCmId: number, scenario: string) =>
    ['push-preview', year, sessionCmId, scenario] as const,
  // The invalidation prefix. `invalidateLodgingRegistryQueries` knows neither
  // the weekend nor the scenario, and every writer that moves a write-in
  // already goes through it — see the note on this key in that helper.
  pushPreviewPrefix: () => ['push-preview'] as const,
  /**
   * The scenario-vs-CampMinder comparison (kindred#2478 §5): where one
   * family-camp weekend's scenario puts each enrolled family against where
   * the mirror does. `scenario` is required for the same reason
   * `weekendRoster` and `pushPreview` require it — the mirror cannot be
   * compared against itself, and a call site that forgot it would read one
   * scenario's comparison out of another's cache slot.
   */
  scenarioCompare: (year: number, sessionCmId: number, scenario: string) =>
    ['scenario-compare', year, sessionCmId, scenario] as const,
  // The invalidation prefix: a Jotform write-in link moves the write-in mark
  // the compare modal draws, and the Jotform admin knows no scenario.
  scenarioComparePrefix: () => ['scenario-compare'] as const,
  // Prefixes for invalidation. The lodging admin panels edit registry rows
  // that feed the roster, but know neither the year nor the weekend, so they
  // cannot build a full key — see `invalidateLodgingRegistryQueries`.
  weekendSessionsPrefix: () => ['weekend-sessions'] as const,
  weekendSummaryPrefix: () => ['weekend-summary'] as const,
  weekendRosterPrefix: () => ['weekend-roster'] as const,
  /**
   * Staff-authored friend groups for one weekend (kindred#1913).
   *
   * NO `scenario`, unlike `weekendRoster` directly above, and the asymmetry is
   * the point: migration 1500000146 gives the table no scenario dimension
   * because a group records what households ASKED FOR, which is true of the
   * weekend in every plan for it. A scenario here would mint one cache entry
   * per plan for identical data, and make a group authored in one plan
   * invisible in another.
   */
  weekendFriendGroups: (year: number, sessionCmId: number) =>
    ['weekend-friend-groups', year, sessionCmId] as const,
  /**
   * A household's year-over-year family-camp record (kindred#2073).
   *
   * NO `year`, unlike every other weekend key above, and the asymmetry is the
   * contract rather than an oversight: the journey spans every year the
   * household has a trace in, so it is the SAME document whichever season the
   * board happens to be open on. Adding a year would mint one identical cache
   * entry per season and re-pay a multi-year sweep for nothing.
   */
  householdJourney: (householdCmId: number) => ['household-journey', householdCmId] as const,
  // The invalidation prefix, added by kindred#2332. `invalidateLodgingRegistryQueries`
  // knows no household at all, and the real key carries one.
  householdJourneyPrefix: () => ['household-journey'] as const,
  // Board notes (subject_notes). The board's ONE read: standard notes on the
  // board session's family plus the viewed scenario's plan-only notes. It
  // inherits the app defaults; every note write invalidates the PREFIX below,
  // and this UI is the table's only writer.
  subjectNotes: (sessionCmId: number, year: number, scenarioId: string) =>
    ['subject-notes', sessionCmId, year, scenarioId] as const,
  subjectNotesPrefix: () => ['subject-notes'] as const,
  /** The medical narrative. Only ever fetched behind a `bunking.manage` check. */
  householdMedical: (year: number, householdCmId: number) =>
    ['household-medical', year, householdCmId] as const,
  /** An adult guest's own need narrative. Same gate and cache rule as the medical one. */
  personNeedNarrative: (year: number, personCmId: number) =>
    ['person-need-narrative', year, personCmId] as const,
  /**
   * A person's camper journey as of one viewed year (useCamperJourney), one
   * server read since kindred#2776.
   */
  camperJourney: (personCmId: number, year: number) =>
    ['camper-journey', personCmId, year] as const,
  // The invalidation prefix. `invalidateLodgingRegistryQueries` knows neither
  // the person nor the year, and the real key carries both.
  camperJourneyPrefix: () => ['camper-journey'] as const,
  /**
   * The camper record's CURRENT-year rows (useCamperHistory). Keyed on the
   * ids, statuses and bunk ids of the resolved current-year attendees —
   * never on object identity or `.length` (CR #4, kindred#2753): a
   * secondary attendee's session/status/bunk can change while the array
   * stays the same length and the primary camper's own object is untouched,
   * and neither of those would move the old key at all.
   */
  currentYearCamperRows: (
    personCmId: number | null,
    year: number,
    attendees: ReadonlyArray<{
      person_cm_id: number
      session_cm_id: number
      attendee_status?: string
      assigned_bunk?: string
    }>
  ) =>
    [
      'camper-current-year-rows',
      personCmId,
      year,
      attendees.map(
        (a) =>
          `${a.person_cm_id}:${a.session_cm_id}:${a.attendee_status ?? ''}:${a.assigned_bunk ?? ''}`
      ),
    ] as const,

  // Lodging registry (Family Camp admin settings). Year-scoped since
  // migration 1500000141: a unit outlives any one season, but its ROW does
  // not — code is unique only per (code, year), so the cache key must carry
  // the year or a season switch would serve the previous season's rows out
  // of the same slot.
  lodgingAreas: (year: number) => ['lodging-areas', year] as const,
  lodgingUnits: (year: number) => ['lodging-units', year] as const,
  // Aliases are deliberately NOT year-scoped: `valid_from_year` /
  // `valid_to_year` express a rename history spanning seasons, not a
  // per-year row. See lodgingCrud.listLodgingAliases.
  lodgingAliases: () => ['lodging-aliases'] as const,
  /**
   * The ingest work queue is `lodging_ingest_issues`, NOT a separate
   * `lodging_unresolved_aliases` collection — the ingest is its sole producer
   * and carries `kind`, candidate sessions and a suggested session that a
   * narrower collection could not express.
   */
  lodgingIngestIssues: (year: number) => ['lodging-ingest-issues', year] as const,
  /**
   * OD-52: the cabin conflict list -- the same collection filtered to
   * `kind = "cabin_conflict"`, enriched with names. Its own slot so the two
   * subsets never share a cache entry, and under the `lodgingIngestIssues`
   * prefix so `invalidateLodgingRegistryQueries` refreshes it with the rest of
   * the queue.
   */
  lodgingCabinConflicts: (year: number) =>
    ['lodging-ingest-issues', year, 'cabin_conflict'] as const,
  /**
   * The cabin-weekend attribution queue (kindred#2648 UI half) — the same
   * `lodging_ingest_issues` collection as `lodgingIngestIssues` above,
   * filtered to `kind = "ambiguous_session"` instead of `"unresolved_alias"`.
   * A SEPARATE key, not a shared one: the two queries cache different
   * subsets of the same collection under the same `year`, and one cache slot
   * for both would serve one kind's rows to the other's reader.
   */
  sessionAttributionQueue: (year: number) => ['session-attribution-queue', year] as const,
  /** The cabins those rows name. Under the queue's prefix, so every cabin or alias save refetches both. */
  sessionAttributionCabinNames: (year: number) =>
    ['session-attribution-queue', year, 'cabin-names'] as const,
  sessionAttributionQueuePrefix: () => ['session-attribution-queue'] as const,
  /**
   * The admin audit log (Manage > Audit Log). Keyed by the whole screen state
   * (filters, page, rows per page), so each view caches on its own;
   * `auditLogPrefix` covers every page and the person list.
   */
  auditLogPrefix: () => ['audit-log'] as const,
  auditLog: (query: AuditQuery) => ['audit-log', 'page', query] as const,
  auditLogActors: () => ['audit-log', 'actors'] as const,
  /**
   * The Jotform admin (kindred#2759). Year-scoped like the registry keys.
   * `jotformPrefix` is what a completed pull (SYNC_DEPENDENT_PREFIXES) and
   * every admin write invalidate.
   */
  jotformForms: (year: number) => ['jotform', 'forms', year] as const,
  jotformQueue: (year: number) => ['jotform', 'queue', year] as const,
  /**
   * One adult weekend's queue, for its Requests tab (kindred#2828 ruling
   * 2026-09-25), read in the scenario being viewed (`''` = the live board):
   * write-in links resolve against that scenario's write-ins, so each
   * scenario is its own entry. Under `jotformPrefix`, which every Jotform
   * write and every write-in writer invalidates.
   */
  jotformWeekendQueue: (year: number, sessionCmId: number, scenario: string) =>
    ['jotform', 'weekend-queue', year, sessionCmId, scenario] as const,
  jotformPrefix: () => ['jotform'] as const,
  /**
   * The occupancy evidence annotating that queue (§12.8) — GET
   * /api/lodging/attribution/conflicts. Its own key rather than a widened
   * `sessionAttributionQueue`: the queue rows come from PocketBase and the
   * evidence from FastAPI, they have opposite freshness needs (see
   * `useSessionAttributionConflicts` for why this one is never cached), and
   * one slot for both would give the stricter of the two to the other.
   */
  sessionAttributionConflicts: (year: number) => ['session-attribution-conflicts', year] as const,
  sessionAttributionConflictsPrefix: () => ['session-attribution-conflicts'] as const,
  // Prefixes for invalidation, mirroring the weekend keys above: a registry
  // edit does not know which season's cache slot a stale reader is on, so
  // `invalidateLodgingRegistryQueries` invalidates every cached year at once
  // rather than threading `year` through every write-mutation call site.
  // The roll-forward preview is keyed on the PAIR of seasons it compares, not
  // on one year, because it answers "what would move from A to B" — two
  // different pairs are two different answers and must not share a slot.
  lodgingRollForwardPreview: (fromYear: number, toYear: number) =>
    ['lodging-roll-forward-preview', fromYear, toYear] as const,
  lodgingAreasPrefix: () => ['lodging-areas'] as const,
  lodgingUnitsPrefix: () => ['lodging-units'] as const,
  lodgingIngestIssuesPrefix: () => ['lodging-ingest-issues'] as const,
  lodgingRollForwardPreviewPrefix: () => ['lodging-roll-forward-preview'] as const,
  /**
   * The admin Sheets tab's workbook list. Not year-keyed: one query returns
   * every workbook and the tab groups them itself. Family Camp roster workbooks
   * are filtered out of it at the query — see `useSheetsWorkbooks`.
   */
  sheetsWorkbooks: () => ['sheets-workbooks'] as const,
  /**
   * The last roster export for one weekend (kindred#2433).
   *
   * A CACHE SLOT, not a fetch. The export is a POST that appends a tab to a
   * Google Sheet, so this key is never fetched and never invalidated — it is
   * written with `setQueryData` and read back through a disabled query.
   * Refetching it would mean exporting again, and every tab in that workbook is
   * hand-edited staff work.
   *
   * Keyed per weekend because each owns its own workbook: one weekend's link
   * shown on another's roster opens the wrong families' contact details.
   */
  rosterExport: (year: number, sessionCmId: number) =>
    ['roster-export', year, sessionCmId] as const,
  // Camperships (financial aid). Every read sits under 'financial-aid', so a sync completion
  // (SYNC_DEPENDENT_PREFIXES, useAidSyncInvalidation) or a money write can invalidate by
  // prefix (spec §10). Each slice adds its reads here, under the same root.
  aidPrefix: () => ['financial-aid'] as const,
  aidDefinitions: (surface: string) => ['financial-aid', 'definitions', surface] as const,
  aidJumpIndex: (year: number) => ['financial-aid', 'jump-index', year] as const,
  aidRemainingPrefix: () => ['financial-aid', 'remaining'] as const,
  aidRemaining: (year: number, asOf: string | null, axis: 'campminder' | 'recorded' | null) =>
    ['financial-aid', 'remaining', year, asOf ?? 'live', axis ?? 'campminder'] as const,
  aidBudgetPrefix: () => ['financial-aid', 'budget'] as const,
  aidBudget: (year: number, asOf: string | null, axis: 'campminder' | 'recorded' | null) =>
    ['financial-aid', 'budget', year, asOf ?? 'live', axis ?? 'campminder'] as const,
  aidGridPrefix: () => ['financial-aid', 'grid'] as const,
  aidGrid: (year: number, asOf: string | null, axis: 'campminder' | 'recorded' | null) =>
    ['financial-aid', 'grid', year, asOf ?? 'live', axis ?? 'campminder'] as const,
  aidTodayPrefix: () => ['financial-aid', 'today'] as const,
  aidToday: (year: number) => ['financial-aid', 'today', year] as const,
  aidTodayWeek: (year: number) => ['financial-aid', 'today', year, 'week'] as const,
  aidHouseholdPagePrefix: () => ['financial-aid', 'household-page'] as const,
  aidHouseholdPage: (year: number, householdCmId: number) =>
    ['financial-aid', 'household-page', year, householdCmId] as const,
  // The Past seasons tab (#3526): under the household page's prefix too, since a write moves this season's line.
  aidPastSeasons: (year: number, householdCmId: number) =>
    ['financial-aid', 'household-page', 'past-seasons', year, householdCmId] as const,
  // A money editor's preview of the amount it opens on (R2): under the household page's prefix, so
  // every write that refreshes the page (invalidateAidMoneyQueries) drops a preview it moved.
  aidPreview: (requestId: string, round: 2 | 3, amount: number) =>
    ['financial-aid', 'household-page', 'preview', requestId, round, amount] as const,
  // Award Type…'s line (CS-5): under the household page's prefix too, so the write that refreshes the page drops it.
  aidAwardTypePreview: (requestId: string, typeKey: string | null) =>
    ['financial-aid', 'household-page', 'award-type-preview', requestId, typeKey ?? ''] as const,
  aidApplicationPrefix: () => ['financial-aid', 'application'] as const,
  aidApplication: (year: number, householdCmId: number) =>
    ['financial-aid', 'application', year, householdCmId] as const,
  aidJumpIndexPrefix: () => ['financial-aid', 'jump-index'] as const,
  aidRulesPrefix: () => ['financial-aid', 'rules'] as const,
  aidRulesApproved: (year: number, version: number | null) =>
    ['financial-aid', 'rules', year, 'approved', version ?? 'pricing'] as const,
  aidRulesDraft: (year: number) => ['financial-aid', 'rules', year, 'draft'] as const,
  aidHistoryPrefix: () => ['financial-aid', 'history'] as const,
  aidHistoryPages: (year: number, query: Readonly<Record<string, string>>) =>
    ['financial-aid', 'history', year, 'pages', query] as const,
  aidHistoryOperation: (year: number, operationId: string) =>
    ['financial-aid', 'history', year, 'operation', operationId] as const,
  aidScenariosPrefix: () => ['financial-aid', 'scenarios'] as const,
  aidScenarios: (year: number) => ['financial-aid', 'scenarios', year, 'workspace'] as const,
  /** Typing a failed write left behind (useAidScenarioDraft): never fetched, so outside the scenarios prefix. */
  aidScenarioUnsavedPrefix: () => ['financial-aid', 'scenario-unsaved'] as const,
  aidScenarioUnsaved: (year: number) => ['financial-aid', 'scenario-unsaved', year] as const,
  aidScenarioSensitivity: (year: number, trailId: string, snapshotId: string) =>
    ['financial-aid', 'scenarios', year, 'sensitivity', trailId, snapshotId] as const,
  aidScenarioEvaluate: (year: number, snapshotId: string, requestSet: string, document: string) =>
    ['financial-aid', 'scenarios', year, 'evaluate', snapshotId, requestSet, document] as const,
  aidScenarioCompare: (year: number, query: string) =>
    ['financial-aid', 'scenarios', year, 'compare', query] as const,
  aidPromotionPreview: (year: number, code: string) =>
    ['financial-aid', 'scenarios', year, 'promotion', code] as const,
  aidToPlacePrefix: () => ['financial-aid', 'to-place'] as const,
  aidToPlace: (year: number, householdCmId: number | null) =>
    ['financial-aid', 'to-place', year, householdCmId ?? 'season'] as const,
  aidGrantsPrefix: () => ['financial-aid', 'grants'] as const,
  aidLedgerPrefix: () => ['financial-aid', 'ledger'] as const,
  aidSourcesPrefix: () => ['financial-aid', 'sources'] as const,
  aidGrantorsPrefix: () => ['financial-aid', 'grantors'] as const,
  // Money › Funders (who-pays spec §5): every fund with a season's terms. A `registry` refresh reaches it.
  aidFundsPrefix: () => ['financial-aid', 'funds'] as const,
  aidFunds: (year: number) => ['financial-aid', 'funds', year] as const,
  aidPlacePreview: (year: number, transactionCmId: number, parts: string) =>
    ['financial-aid', 'to-place', year, 'preview', transactionCmId, parts] as const,
  aidSources: (year: number) => ['financial-aid', 'sources', 'registry', year] as const,
  // part 2a: the grantor directory (retired or not; with a season's grants or not), Funding sources
  // (under the sources prefix, so a `registry` refresh reaches it) and the posted totals (under
  // the ledger prefix: placements and reclassifications move them).
  aidGrantors: (includeRetired: boolean, year: number | null) =>
    ['financial-aid', 'grantors', includeRetired ? 'all' : 'in-use', year ?? 'no-season'] as const,
  // Grants (slice 3 part 3a): the Register's priced read, and the stored-fields read (`offsets=false`)
  // an edit takes at a click. Apart, so the click's unpriced answer never replaces the Register's.
  aidGrants: (year: number) => ['financial-aid', 'grants', year, 'priced'] as const,
  aidGrantsStored: (year: number) => ['financial-aid', 'grants', year, 'stored'] as const,
  aidFundingSources: (year: number) => ['financial-aid', 'sources', 'funding', year] as const,
  aidSummary: (year: number, asOf: string | null) =>
    ['financial-aid', 'ledger', year, 'summary', asOf ?? 'live'] as const,
  // part 2b: the Ledger's family rows and the lines behind a total, keyed by the query they send
  // (filters and day), under the ledger prefix: every Camperships write refreshes them.
  aidMoneyLedger: (year: number, query: string) =>
    ['financial-aid', 'ledger', year, 'families', query] as const,
  aidLedgerLines: (year: number, total: string, query: string) =>
    ['financial-aid', 'ledger', year, 'lines', total, query] as const,
  // Read at the click only (staleTime 0), never a standing query: the March file (spec §8.3).
  aidMarchFile: (year: number) => ['financial-aid', 'march-file', year] as const,
  // Reports (slice 4): every report read sits under one prefix, so every money write refreshes them.
  aidReportsPrefix: () => ['financial-aid', 'reports'] as const,
  // Requests › Form intake (PR 3; spec 71 §2.4): every read under one prefix, so every aid write refreshes them (a
  // cancel, a settled session or an added request each move a row's Became).
  aidIntakePrefix: () => ['financial-aid', 'intake'] as const,
  aidIntakeForms: (year: number) => ['financial-aid', 'intake', year, 'forms'] as const,
  aidIntakeSummary: (year: number) => ['financial-aid', 'intake', year, 'summary'] as const,
  aidIntakeAidOnNoRequest: (year: number) =>
    ['financial-aid', 'intake', year, 'aid-on-no-request'] as const,
  aidIntakeUnlisted: (year: number, q: string) =>
    ['financial-aid', 'intake', year, 'unlisted', q] as const,
  /** Link…'s own read (the adult aid form): the response's candidates, or with `q` a search of the registrations. */
  aidIntakeLinkCandidates: (year: number, recordId: string, q: string) =>
    ['financial-aid', 'intake', year, 'form-responses', recordId, 'candidates', q] as const,
  /** One report read: its season, which report, and the exact query it sends (controls and as-of). */
  aidReport: (year: number, report: AidReportKey, params: Readonly<Record<string, string>>) =>
    ['financial-aid', 'reports', year, report, params] as const,
  /** The requests behind one Reports count, as the Requests grid reads them (D20; slice 4 J). */
  aidReportRequests: (
    year: number,
    report: 'statistics' | 'programs',
    params: Readonly<Record<string, string>>
  ) => ['financial-aid', 'reports', year, 'requests', report, params] as const,
  /** Every scope session's lineage, every season (GET /api/metrics/session-lineages). */
  sessionLineages: () => ['metrics', 'session-lineages'] as const,
  /** The session lineage explorer's read (GET /api/session-lineages/explorer). */
  lineageExplorer: () => ['lineage', 'explorer'] as const,
}

/** The Reports reads that are per season (slice 4). */
export type AidReportKey =
  'statistics' | 'programs' | 'committee' | 'prices' | 'development' | 'zip'

/**
 * Invalidate every React Query key consumed by request-derived UI
 * (alerts, badges, satisfaction marks, graph borders). Call from any
 * mutation handler that changes a `bunk_requests` row.
 *
 * The full inventory of keys is pinned by
 * `frontend/src/hooks/session/__tests__/alert-invalidation.test.ts`, except the
 * post-check and pre-check keys (#1607/#1608), which are pinned by its sibling
 * `post-check-invalidation.test.ts`. Adding a new key requires updating this
 * helper and the matching contract test.
 *
 * Pass `includeSourceLinks: true` from merge/split handlers, which
 * additionally rewrite source linkages between rows.
 */
export interface InvalidateRequestQueriesOptions {
  includeSourceLinks?: boolean
}

export function invalidateRequestQueries(
  queryClient: { invalidateQueries: (args: { queryKey: readonly unknown[] }) => unknown },
  options: InvalidateRequestQueriesOptions = {}
): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.bunkRequestsPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.allBunkRequestsPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.personBunkRequestsPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.personAllBunkRequestsPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.requestSatisfactionPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.cohortRequestRelationsPrefix() })
  // Issue #1040 — social-graph node borders reflect request satisfaction; invalidate
  // so approve/decline/merge/split re-read the graph's node colours. The API keeps its
  // own copy of a graph (`graph_cache`, api/dependencies.py), and each of these saves has
  // cleared it by the time it is answered.
  void queryClient.invalidateQueries({ queryKey: queryKeys.socialGraphPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.bunkSocialGraphPrefix() })
  // #1041 — satisfaction endpoint is authoritative; request mutations must refresh it.
  void queryClient.invalidateQueries({ queryKey: queryKeys.satisfactionPrefix() })
  // #1607 / #1608 — post-check report must refresh after any request disposition change.
  void queryClient.invalidateQueries({ queryKey: queryKeys.postCheckPrefix() })
  // Compare Scenarios' scores count the resolved requests.
  void queryClient.invalidateQueries({ queryKey: queryKeys.scenarioValidationPrefix() })
  // The pre-check report behind Check Bunking's impossible requests is made from the resolved requests.
  void queryClient.invalidateQueries({ queryKey: queryKeys.preCheckPrefix() })
  // The request summary in an expanded row, and the camper's all-requests window.
  void queryClient.invalidateQueries({ queryKey: queryKeys.camperRequestSummaryPrefix() })
  if (options.includeSourceLinks) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.sourceLinksPrefix() })
    void queryClient.invalidateQueries({ queryKey: queryKeys.expandedSourceLinksPrefix() })
    void queryClient.invalidateQueries({ queryKey: queryKeys.absorbedRequestsPrefix() })
  }
}

/** What a scenario refresh hands `invalidateQueries`: the prefix, minus each step's effect. */
interface ScenarioRefresh {
  readonly queryKey: readonly unknown[]
  readonly predicate?: (query: { readonly queryKey: readonly unknown[] }) => boolean
}

/**
 * Every scenario refresh skips the sensitivity read. The server prices the draft's document on the
 * frozen snapshot, keeping only the identity of the season's rules version (`price_document`), so
 * the answer is fixed by its key (year, trail row, snapshot): a changed draft or a re-freeze already
 * has a new key, and refetching the old one costs the server five season replays for a figure that
 * cannot move (lead ruling, review I1). One input is not in the key: the session prices, which the
 * server fills from today's season facts (#3048). So a price save (`useSetSessionPrices`) invalidates
 * the whole scenarios prefix, sensitivity included. A read that adds a request set must key what that set reads
 * too (the Round 1 deadline is the season fact, read through the approved rules), or let the writes that move it
 * refresh it.
 */
const SCENARIO_REFRESH: ScenarioRefresh = {
  queryKey: queryKeys.aidScenariosPrefix(),
  predicate: (query) => query.queryKey[3] !== 'sensitivity',
}

/**
 * Invalidate everything a lodging-registry edit can change — including the
 * weekend surfaces, which are NOT obvious.
 *
 * The registry is roster input. `_build_units`
 * (`api/services/lodging_roster_service.py:350-419`) projects `name`,
 * `area_name`, `sleeps`, `is_confirmed`, `is_active`, `inventory_class` and
 * `map_x`/`map_y` into the roster payload — every field these admin forms
 * edit. Weekend's own bar links straight to Setup › Units, so
 * edit-then-go-back is the designed round trip, not an edge case.
 *
 * This became load-bearing when the weekend queries moved from a 30 second
 * staleTime to the app default of 30 minutes. Previously the round trip
 * self-healed on remount; now nothing refreshes it, so confirming cabins and
 * returning would leave the "N of M cabins have unconfirmed amenities" banner
 * unchanged for half an hour on the screen whose whole purpose is confirmation.
 *
 * The weekend keys MUST be invalidated by prefix: the real keys are
 * `[key, year]` and `[key, year, sessionCmId]`, and an admin panel knows
 * neither, so an exact-key call would match nothing that is cached.
 */
/**
 * Every read of a season's registration config rows (`config`, categories registration, session_availability and
 * budget) that Manage › Registration holds: the registration dates, grades, threshold and goals, and Copy from
 * last year's own reads of the same rows. Every writer of those rows calls this, because the reads are cached
 * (`userDataOptions`) and Copy decides "already set" from its copy: a save the copy missed made it create the
 * row a second time. Copy's keys go by prefix: it reads each category under its own filter.
 */
export function invalidateRegistrationConfigQueries(
  queryClient: { invalidateQueries: (args: { queryKey: readonly unknown[] }) => Promise<unknown> },
  year: number
): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.registrationDatesConfig(year) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.gradeEligibilityConfig(year) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.gradeEligibilityThreshold(year) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.sessionBudgetConfig(year) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.populateConfigRoot() }),
  ])
}

export function invalidateLodgingRegistryQueries(
  queryClient: {
    invalidateQueries: (args: { queryKey: readonly unknown[] }) => unknown
  },
  // False only while a Requests tab action is in flight, which refetches the queue when it lands.
  { jotform = true }: { jotform?: boolean } = {}
): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.lodgingUnitsPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.lodgingAreasPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.lodgingAliases() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.lodgingIngestIssuesPrefix() })
  // Confirming a cabin-weekend attribution row (kindred#2648 UI half) writes
  // this same collection under the OTHER key above, and its own confirm
  // mutation calls this helper too — the admin queue's row and the board's
  // stats-bar chip must both drop the row the instant it resolves, not after
  // 30 minutes.
  void queryClient.invalidateQueries({ queryKey: queryKeys.sessionAttributionQueuePrefix() })
  // ...and the evidence annotating it. Confirming a row removes it from the
  // queue, and placing the party changes what the OTHER open rows' candidate
  // weekends hold — a household confirmed into FC1 is a conflict for the next
  // row naming the same cabin. The evidence query is uncached, so this is
  // belt-and-braces for an already-mounted observer rather than a TTL fix.
  void queryClient.invalidateQueries({ queryKey: queryKeys.sessionAttributionConflictsPrefix() })
  // Every registry write changes what a roll-forward would carry: creating a
  // unit in the target season is precisely what moves a code from
  // units_to_create to skipped_codes. Invalidating here rather than at the
  // one call site is what stops the next writer from missing it.
  void queryClient.invalidateQueries({ queryKey: queryKeys.lodgingRollForwardPreviewPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.weekendRosterPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.weekendSummaryPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.weekendSessionsPrefix() })
  // kindred#2332 put the household journey on this list. It used to carry the
  // staff-written `cabin_assignment` free text, which no registry edit could
  // move; it now carries the unit's PRESENT-DAY `lodging_units.name`, so a
  // rename in the admin panel changes it. `useHouseholdJourney` inherits the
  // 30 minute app default and has no other writer to invalidate against, so
  // without this line the history modal would keep showing the old name while
  // the board behind it shows the new one — the disagreement the issue exists
  // to remove, re-created by the fix for it.
  void queryClient.invalidateQueries({ queryKey: queryKeys.householdJourneyPrefix() })
  // The camper journey (kindred#2776) names every family, adult and TLI/SCIT
  // cabin by today's registry name, and resolves alias strings server-side —
  // a unit rename or an alias edit moves it. It used to re-run only because
  // the person-housing and household-journey reads' `dataUpdatedAt` were in
  // its key; it is one server call now, so it is invalidated here directly.
  void queryClient.invalidateQueries({ queryKey: queryKeys.camperJourneyPrefix() })
  // The board's "Push write-ins" badge reads the push preview (owner ruling
  // 2026-08-28: it counts what a push would actually write, which only the
  // server can know — inside a scenario the client never sees the live
  // board's write-ins). That observer stays mounted for as long as the board
  // is open and inherits the app's 30 minute staleTime, so without this line
  // the badge would sit on a number that every write-in edit, merge or unit
  // rename has already moved. `PushWriteInsModal` calls this helper after a
  // push and after an unpush for exactly that reason — it names the pushed
  // occupants from a snapshot taken at push time, not from this query, so
  // refetching under it is safe.
  void queryClient.invalidateQueries({ queryKey: queryKeys.pushPreviewPrefix() })
  // The weekend Requests tab (kindred#2828 ruling 2026-09-25) says "placed in
  // <unit>" from the registry's unit name, and a push or unpush -- which call
  // this helper -- moves the live board's write-ins and the link keys they
  // carry. Free where no Jotform query is mounted: Family Camp enables none.
  if (jotform) void queryClient.invalidateQueries({ queryKey: queryKeys.jotformPrefix() })
}

/**
 * What a Camperships write moves beyond the base reads (slice 3):
 * - `jumpIndex`: which households have aid activity (payer shares);
 * - `registry`: the sources registry and the grantor directory (a source's classification or
 *   grantor, a grantor's record).
 */
export interface AidRefresh {
  readonly jumpIndex?: boolean
  readonly registry?: boolean
}

/**
 * Every Camperships write calls this on settle (spec §10; #2924's invalidation table):
 * - the Remaining line and Rounds & budget (spec §10: every money write moves both);
 * - the Requests grid and Today;
 * - every household page (a split request sits on both homes' pages, and a rules or grants change
 *   re-prices them all);
 * - the application read;
 * - the rules reads: a Posted tick locks the sections its round read, in the same operation;
 * - Season › History: every write logs a row;
 * - the scenario reads but each step's effect: a Posted tick's lock changes the promotion preview's
 *   token.
 * - To place: a tick or a decided amount moves each candidate's "not yet in CampMinder" and what
 *   Confirm would tick (slice 3);
 * - Grants: a cancellation or a decided amount moves the Register's Cancelled, the round a grant
 *   offsets and Needs attention's waiting reasons (slice 3);
 * - the Ledger: its family rows, their lines and `/summary` read the dashboard's placements and the priced
 *   season, so a payer share, a tick, a To place write or a grant placement can each move them
 *   (D26, D151).
 * - Reports: Statistics, Programs, the committee's tables, Development, its ZIP codes and the
 *   requests behind a count read the priced season and the ledger (slice 4).
 * - Form intake (PR 3): its rows, the Requests band's count, Season's line opened and Find a Camper Not Listed….
 * - Manage › Registration's season read, every season's: whether Round 1 has locked it.
 * A write that changes which households have aid activity (payer shares) also passes `jumpIndex`.
 * A write to the sources registry or the grantor directory passes `registry`.
 * A rules approval re-prices the season: `invalidateAidRulesQueries({ priced: true })` calls this too.
 * Definitions are static and never invalidated.
 */
export function invalidateAidMoneyQueries(
  queryClient: {
    invalidateQueries: (args: ScenarioRefresh) => unknown
  },
  options: AidRefresh = {}
): Promise<void> {
  const keys: Array<readonly unknown[]> = [
    queryKeys.aidRemainingPrefix(),
    queryKeys.aidBudgetPrefix(),
    queryKeys.aidGridPrefix(),
    queryKeys.aidTodayPrefix(),
    queryKeys.aidHouseholdPagePrefix(),
    queryKeys.aidApplicationPrefix(),
    // A Posted tick locks the rules sections its round read (lock_writes): the Rules tab says so.
    queryKeys.aidRulesPrefix(),
    // Every write logs a row (spec §4.11): Season › History (D49).
    queryKeys.aidHistoryPrefix(),
  ]
  const filters: ScenarioRefresh[] = [
    ...keys.map((queryKey) => ({ queryKey })),
    SCENARIO_REFRESH,
    { queryKey: queryKeys.aidToPlacePrefix() },
    { queryKey: queryKeys.aidGrantsPrefix() },
    { queryKey: queryKeys.aidLedgerPrefix() },
    // Reports read the priced season and the ledger (slice 4): Statistics, Programs, the committee's
    // tables, Development, ZIP codes and the requests behind a count all sit under one prefix.
    { queryKey: queryKeys.aidReportsPrefix() },
    // Requests › Form intake, its band count and Season's line opened (PR 3): an aid write can move a row's Became.
    { queryKey: queryKeys.aidIntakePrefix() },
    { queryKey: queryKeys.seasonFactsPrefix() },
    ...(options.jumpIndex === true ? [{ queryKey: queryKeys.aidJumpIndexPrefix() }] : []),
    ...(options.registry === true
      ? [
          { queryKey: queryKeys.aidSourcesPrefix() },
          { queryKey: queryKeys.aidGrantorsPrefix() },
          { queryKey: queryKeys.aidFundsPrefix() },
        ]
      : []),
  ]
  // A Posted tick's lock changes the promotion preview's confirm token (it hashes the section's
  // status), and posted money feeds compare's last-season column. Each step's effect can't move
  // (its key is its inputs), so the shared filter skips it. The workspace doesn't move either; it
  // rides along, cheaply, with the reads that do.
  // Returned, so a mutation's onSettled can wait for the refetch (build ruling 1): TanStack v5
  // awaits a promise returned from onSettled before mutateAsync resolves.
  return Promise.all(filters.map((filter) => queryClient.invalidateQueries(filter))).then(
    () => undefined
  )
}

/**
 * Every rules write calls this on settle (spec §10; slice 2): the Rules tab's reads, and Today, whose
 * Finance line counts the sections awaiting approval. An approval (`priced`) re-prices every request
 * not yet posted (a posted amount is history and never moves), so it refreshes every money read too, and the
 * sources and funds (Money › Funders groups them by the approved rules).
 * A draft save or a new season's start prices nothing: no version prices the season until approved.
 * It logs a rules row though (D49), so History refreshes too: directly here, through the money helper
 * on an approval.
 * Returns a promise like `invalidateAidMoneyQueries`, so an onSettled can wait for the refetch.
 */
export function invalidateAidRulesQueries(
  queryClient: {
    invalidateQueries: (args: ScenarioRefresh) => unknown
  },
  options: { readonly priced?: boolean } = {}
): Promise<void> {
  // An approval's money refresh already covers the rules, Today and scenario reads, so it stands
  // alone: invalidating them twice would cancel and restart each active read's refetch.
  // `registry` too: Money › Funders' groups, and its line naming whose rules they follow, are the approved rules'.
  if (options.priced === true) return invalidateAidMoneyQueries(queryClient, { registry: true })
  // The scenario workspace names the rules draft's version and the version pricing the season.
  return Promise.all([
    ...[queryKeys.aidRulesPrefix(), queryKeys.aidTodayPrefix(), queryKeys.aidHistoryPrefix()].map(
      (queryKey) => queryClient.invalidateQueries({ queryKey })
    ),
    queryClient.invalidateQueries(SCENARIO_REFRESH),
  ]).then(() => undefined)
}

/**
 * A scenario write's refresh also skips every evaluate (#3047 scan DECIDE 2). An evaluate prices the document in its
 * key on the latest snapshot, under the approved rules (the Round 1 deadline, who is held) and the posted money; no
 * scenario write moves those. A release or a load changes the document, so its key; Update Applications mints a new
 * snapshot id (or, when nothing moved, keeps the same pile); a keep, rename or Make… touches no input. The rules and
 * money writers keep SCENARIO_REFRESH, which refreshes evaluate: an approval or a posted round can move it.
 */
const SCENARIO_WRITE_REFRESH: ScenarioRefresh = {
  queryKey: queryKeys.aidScenariosPrefix(),
  predicate: (query) => query.queryKey[3] !== 'sensitivity' && query.queryKey[3] !== 'evaluate',
}

/**
 * Every scenario write calls this on settle (spec §7.4, §10): a scenario never writes live awards, so
 * it moves the scenario reads only (the workspace, the compare, Make…'s preview), except each step's
 * effect and each evaluate, whose keys are their inputs.
 * Returns a promise like the other aid helpers, so an onSettled can wait for the refetch.
 */
export function invalidateAidScenarioQueries(queryClient: {
  invalidateQueries: (args: ScenarioRefresh) => unknown
}): Promise<void> {
  return Promise.resolve(queryClient.invalidateQueries(SCENARIO_WRITE_REFRESH)).then(
    () => undefined
  )
}

/**
 * 2-Tier Caching Model
 *
 * These two tiers are OPT-INS, not an exhaustive menu. Inheriting the client
 * defaults in `utils/queryClient.ts` is a third, legitimate choice and is what
 * the bunking board's primary read path (`hooks/session/useSessionData.ts`)
 * and the weekend lodging hooks do. Reach for a tier when its semantics fit,
 * not because the constant exists — and note that opting *down* to Tier 2 to
 * catch external edits is usually the wrong trade: invalidate on write instead.
 * See `frontend/CLAUDE.md` and `CLAUDE.md` §4.
 *
 * Tier 1: Sync data (read-only, long cache)
 * - Data synced from CampMinder that rarely changes during a session
 * - Safe to cache for extended periods
 * - Examples: sessions, campers, bunks, historical data
 *
 * Tier 2: User data (short cache, refetch on focus)
 * - Data that users actively edit or that changes frequently
 * - Must stay fresh to prevent stale reads
 * - Examples: bunk_requests, scenarios, locked_groups, sync_status
 */

/**
 * Tier 1: Sync data options - use for CampMinder-synced data
 *
 * Long cache because this data only changes via explicit sync operations.
 * No refetch on window focus to prevent unnecessary API calls.
 */
export const syncDataOptions = {
  staleTime: 60 * 60 * 1000, // 1 hour
  gcTime: 24 * 60 * 60 * 1000, // 24 hours
  refetchOnWindowFocus: false,
} as const

/**
 * Tier 2: User data options - use for user-editable data
 *
 * Short cache because users may edit in multiple tabs or
 * other systems may modify the data.
 * Refetch on window focus to catch external changes.
 */
export const userDataOptions = {
  staleTime: 30 * 1000, // 30 seconds
  gcTime: 5 * 60 * 1000, // 5 minutes
  refetchOnWindowFocus: true,
} as const

// Legacy aliases for backward compatibility
export const heavyQueryOptions = syncDataOptions
export const realtimeQueryOptions = userDataOptions

/**
 * Everything a Jotform match or link moves: the admin tab, the roster's
 * bunking-request marks (guests and linked write-ins), and the push deck's and
 * compare modal's write-in marks (kindred#2759 follow-up).
 */
export function invalidateJotformQueries(queryClient: {
  invalidateQueries: (args: { queryKey: readonly unknown[] }) => unknown
}): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.jotformPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.weekendRosterPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.pushPreviewPrefix() })
  void queryClient.invalidateQueries({ queryKey: queryKeys.scenarioComparePrefix() })
}
