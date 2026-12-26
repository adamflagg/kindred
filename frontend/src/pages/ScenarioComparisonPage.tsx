import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  GitCompare,
  ArrowLeftRight,
  Users,
  UserCheck,
  Home,
  LayoutGrid,
  Filter,
  AlertTriangle,
  CheckCircle2,
  Percent,
  Table2,
  type LucideIcon,
} from 'lucide-react'
import clsx from 'clsx'
import { PageTab, PAGE_TAB_BAR } from '../kit/PageTab'
import { CsvButton } from '../kit/CsvButton'
import { PopoverCard } from '../kit/PopoverCard'
import { SwitchButton } from '../kit/SwitchButton'
import { BackBand } from '../kit/PageBand'
import {
  ListPicker,
  ListPickerButton,
  ListPickerHeading,
  ListPickerOption,
  ListPickerOptions,
} from '../kit/ListPicker'
import { pb } from '../lib/pocketbase'
import type {
  SavedScenariosResponse,
  BunkAssignmentsDraftResponse,
  BunkAssignmentsResponse,
  PersonsResponse,
  BunksResponse,
  BunkPlansResponse,
  LockedGroupsResponse,
  LockedGroupMembersResponse,
  AttendeesResponse,
} from '../types/pocketbase-types'
import { useYear } from '../hooks/useCurrentYear'
import { useAuth } from '../contexts/AuthContext'
import { useApiWithAuth } from '../hooks/useApiWithAuth'
import { queryKeys, userDataOptions, syncDataOptions } from '../utils/queryKeys'
import { formatGradeOrdinal } from '../utils/gradeUtils'
import { needsBed } from '../utils/friendGroupRules'
import { filterToEnrolled } from '../utils/enrollment'
import { keepSeason } from '../utils/programUrls'
import { SUMMER_PAGE_ADDRESSES } from '../utils/sessionForSeason'
import { useSessionForSeason } from '../hooks/useSessionForSeason'
import { boardYearSessionsQuery, childPlanCountsQuery } from '../hooks/session/boardYearSessions'
import { getAgSessions } from '../hooks/session/useSessionHierarchy'
import { isMainOrEmbedded } from '../utils/sessionTypePredicates'
import { SessionMissing } from '../components/SessionMissing'
import {
  compareCamperByName,
  sortCampersByName,
  getAvailableBunkAreas,
  type BunkArea,
  type LockGroupSummary,
} from '../utils/scenarioComparisonUtils'
import { solverService } from '../services/solver'
import type { ValidationStatistics } from '../services/solver'
export type { ValidationStatistics } from '../services/solver'
import { QueryGuard } from '../kit/QueryGuard'
import { ScoreFigure, ScorePanel, StatTile } from '../kit/Tiles'
import { buildCsvContent, downloadCsv, slugify, todayIso } from '../utils/csvExport'
import {
  buildChangeRows,
  buildMovedRows,
  CHANGES_CSV_HEADERS,
  MOVED_CSV_HEADERS,
  type ChangeEntry,
} from '../utils/csvExportHelpers'
import { shownAge } from '../utils/displayAge'
import { EmptyPanel, SpinnerRing, StateLine } from '../kit/States'
import { TABLE_LOOK } from '../kit/tableLooks'
import { Chip } from '../kit/Chip'
import { Card, MovePill } from '../kit/CardSurface'
import { ToolbarRow, ToolbarText } from '../kit/ToolbarParts'

const LOOK = TABLE_LOOK.scenarioChanges

// Expanded member type for locked_group_members with attendee.person (double-expanded).
type ExpandedGroupMember = LockedGroupMembersResponse & {
  expand?: {
    attendee?: AttendeesResponse & {
      expand?: {
        person?: { id: string; cm_id: number }
      }
    }
  }
}

/**
 * Fetch locked groups and their members for a given scenario+session, then
 * return a Map of personCmId → LockGroupSummary.
 */
// Returns serializable entries (Array<[cmId, summary]>) — NOT a Map.
// React Query's default structural sharing strips the Map prototype on
// refetch, so we keep the cache value as a plain array and rebuild the
// Map at the hook boundary.
async function fetchGroupEntries(
  scenarioId: string,
  sessionPbId: string,
  year: number
): Promise<Array<[number, LockGroupSummary]>> {
  const groups = await pb.collection('locked_groups').getFullList<LockedGroupsResponse>({
    filter: pb.filter('scenario = {:scenario} && session = {:session} && year = {:year}', {
      scenario: scenarioId,
      session: sessionPbId,
      year,
    }),
    sort: 'created',
  })

  if (groups.length === 0) return []

  const groupIds = groups.map((g) => g.id)
  const filterParts = groupIds.map((_, i) => `group = {:g${i}}`)
  const filterParams = groupIds.reduce((acc, id, i) => ({ ...acc, [`g${i}`]: id }), {})
  const filter = pb.filter(filterParts.join(' || '), filterParams)

  const members = await pb.collection('locked_group_members').getFullList<ExpandedGroupMember>({
    filter,
    expand: 'attendee,attendee.person',
  })

  // Build group id → summary
  const summaryById = new Map<string, LockGroupSummary>()
  for (const g of groups) {
    summaryById.set(g.id, { id: g.id, name: g.name, color: g.color, memberCmIds: [] })
  }
  for (const m of members.filter(needsBed)) {
    // Use the double-expanded person.cm_id — the expand key is 'attendee,attendee.person',
    // so cm_id is guaranteed present on the typed expand (unlike person_id which is a
    // top-level field whose PocketBase serialization is version-specific).
    const personCmId = m.expand?.attendee?.expand?.person?.cm_id
    const groupSummary = summaryById.get(m.group)
    if (personCmId && groupSummary) {
      groupSummary.memberCmIds.push(personCmId)
    }
  }

  // Flatten to entries — one entry per (cm_id, group) pair.
  const entries: Array<[number, LockGroupSummary]> = []
  for (const summary of summaryById.values()) {
    for (const cmId of summary.memberCmIds) {
      entries.push([cmId, summary])
    }
  }
  return entries
}

// Types for comparison
export interface CamperAssignment {
  personId: string
  personCmId: number
  name: string
  firstName: string
  lastName: string
  age: number | null
  grade: number
  gender: string
  bunkId: string
  bunkName: string
  bunkPlanId: string
}

interface ComparisonResult {
  moved: Array<{
    camper: CamperAssignment
    fromBunk: { id: string; name: string }
    toBunk: { id: string; name: string }
  }>
  newlyAssigned: Array<{
    camper: CamperAssignment
    toBunk: { id: string; name: string }
  }>
  newlyUnassigned: Array<{
    camper: CamperAssignment
    fromBunk: { id: string; name: string }
  }>
  unchanged: CamperAssignment[]
  metrics: {
    totalCampers: { left: number; right: number }
    movedCount: number
    newlyAssignedCount: number
    newlyUnassignedCount: number
    unchangedCount: number
    changePercentage: number
  }
}

interface BunkComparison {
  bunkId: string
  bunkName: string
  leftCampers: CamperAssignment[]
  rightCampers: CamperAssignment[]
  movedIn: Array<{ camper: CamperAssignment; fromBunk: string }>
  movedOut: Array<{ camper: CamperAssignment; toBunk: string }>
}

export interface ValidationResult {
  statistics: ValidationStatistics
  issues: Array<{ severity: string; type: string; message: string }>
}

type ViewMode = 'split' | 'changes'
type ChangeFilter = 'all' | 'moved' | 'newly-assigned' | 'newly-unassigned'

/** Live enrolled attendees of one session. A row the sync retired (NG-02) reads as deleted. */
export const ENROLLED_ATTENDEES_FILTER =
  'session.cm_id = {:sessionCmId} && year = {:year} && status = "enrolled" && retired_at = ""'

/**
 * #1703: staff land on the differences-only "Changes Table" view by default;
 * the all-bunks "Split View" is the secondary toggle. Both views are empty
 * until a comparison scenario is selected, so no empty-state handling differs
 * between them.
 */
export const DEFAULT_VIEW_MODE: ViewMode = 'changes'

/** View-mode tabs, ordered Changes Table first (the default), Split View second. */
// eslint-disable-next-line react-refresh/only-export-components -- exported for tests
export const VIEW_MODE_TABS: Array<{ mode: ViewMode; icon: LucideIcon; label: string }> = [
  { mode: 'changes', icon: Table2, label: 'Changes Table' },
  { mode: 'split', icon: LayoutGrid, label: 'Split View' },
]

/** Returns the export button label that matches the active change filter. */
// eslint-disable-next-line react-refresh/only-export-components -- pure utility, exported for tests
export function getExportButtonLabel(filter: 'moved' | 'all'): string {
  return filter === 'moved' ? 'Export Moved' : 'Export All'
}

/** Returns the export button tooltip that matches the active change filter. */
// eslint-disable-next-line react-refresh/only-export-components -- pure utility, exported for tests
export function getExportButtonTitle(filter: 'moved' | 'all'): string {
  return filter === 'moved' ? 'Export moved campers to CSV' : 'Export all campers to CSV'
}

/**
 * Drop staff from a scenario's campers by intersecting with the enrolled set.
 *
 * Staff hold `bunk_assignments` but no enrolled attendee row (#1791), and this
 * applies to BOTH production and draft assignments: "copy from production"
 * copies raw production `bunk_assignments` (staff included) into the draft table
 * and manual draft edits resolve a person without an enrollment gate, so the
 * solver-only "drafts are already staff-free" assumption doesn't hold.
 *
 * `enrolledReady` must be true only once the enrolled query has *successfully*
 * resolved a non-empty set. While it is loading, disabled, errored, or resolved
 * empty we return campers unchanged (fail-open) so a transient/failed fetch
 * degrades to unfiltered rather than blanking the side.
 */
// eslint-disable-next-line react-refresh/only-export-components -- pure utility, exported for tests
export function excludeStaffAssignments(
  campers: CamperAssignment[],
  enrolledPersonCmIds: ReadonlySet<number>,
  enrolledReady: boolean
): CamperAssignment[] {
  return enrolledReady
    ? filterToEnrolled(campers, (c) => c.personCmId, enrolledPersonCmIds)
    : campers
}

function useGroupMap(
  scenarioId: string,
  sessionPbId: string,
  currentYear: number,
  user: ReturnType<typeof useAuth>['user']
) {
  const { data: groupEntries = [] } = useQuery({
    queryKey: queryKeys.lockedGroupsByCamper(scenarioId, sessionPbId, currentYear),
    queryFn: () => fetchGroupEntries(scenarioId, sessionPbId, currentYear),
    ...userDataOptions,
    enabled: !!user && scenarioId !== 'production' && scenarioId !== '' && !!sessionPbId,
  })
  // Rebuild Map at hook boundary so the page can use `.get`. Entries are
  // serializable; the Map is a render-time derived value.
  return useMemo(() => new Map(groupEntries), [groupEntries])
}

export default function ScenarioComparisonPage() {
  const { sessionId: sessionUrlSegment } = useParams<{ sessionId: string }>()
  const { search } = useLocation()
  const currentYear = useYear()
  const { user, isLoading: authLoading } = useAuth()
  const { fetchWithAuth } = useApiWithAuth()

  // State for scenario selection
  const [leftScenarioId, setLeftScenarioId] = useState<string>('production')
  const [rightScenarioId, setRightScenarioId] = useState<string>('')
  const [viewMode, setViewMode] = useState<ViewMode>(DEFAULT_VIEW_MODE)
  const [changeFilter, setChangeFilter] = useState<ChangeFilter>('all')
  const [selectedBunkArea, setSelectedBunkArea] = useState<BunkArea>('all')
  // A scenario belongs to one season: compared against another, every camper would read as moved.
  const [pickedIn, setPickedIn] = useState(currentYear)
  if (pickedIn !== currentYear) {
    setPickedIn(currentYear)
    setLeftScenarioId('production')
    setRightScenarioId('')
  }

  // The board's own read of the year's sessions: the address resolves among the main and embedded ones, and the
  // all-gender ones are what the campers below are also read from.
  const {
    data: yearSessions,
    error: sessionsError,
    refetch: refetchSessions,
  } = useQuery({ ...boardYearSessionsQuery(currentYear), enabled: !!user })
  const allSessions = useMemo(() => yearSessions?.filter(isMainOrEmbedded), [yearSessions])

  // Resolve session from URL segment: this season's own, else through the session lineage
  const {
    session: opened,
    rewriteTo,
    missing,
  } = useSessionForSeason({
    segment: sessionUrlSegment,
    year: currentYear,
    sessions: allSessions,
    book: SUMMER_PAGE_ADDRESSES,
    listFailed: sessionsError && { error: sessionsError, retry: () => void refetchSessions() },
  })
  const session = (opened && allSessions?.find((s) => s.cm_id === opened.cm_id)) ?? null
  const navigate = useNavigate()
  useEffect(() => {
    if (rewriteTo === null) return
    void navigate(`/summer/session/${rewriteTo}/compare${search}`, { replace: true })
  }, [rewriteTo, search, navigate])

  // Get session CM ID for queries
  const sessionCmId = session?.cm_id ?? 0

  // The session and its all-gender part, found as the board finds it: every camper below is of one of these. The
  // reads wait for it. When the planned cabins cannot be read, the all-gender sessions stay in, as on the board.
  const { data: childPlanCounts, isPending: isScopePending } = useQuery({
    ...childPlanCountsQuery(currentYear, session, yearSessions ?? []),
    enabled: !!session,
  })
  const coveredCmIds =
    session && !isScopePending
      ? [
          session,
          ...getAgSessions(
            session,
            yearSessions ?? [],
            childPlanCounts ?? {},
            childPlanCounts !== undefined
          ),
        ].map((s) => s.cm_id)
      : []

  // Fetch saved scenarios for this session
  const { data: scenarios = [] } = useQuery({
    queryKey: queryKeys.savedScenarios(sessionCmId, currentYear),
    queryFn: async () => {
      const result = await pb.collection('saved_scenarios').getFullList<SavedScenariosResponse>({
        filter: `session.cm_id = ${sessionCmId} && year = ${currentYear}`,
        sort: '-created',
        expand: 'session',
      })
      return result
    },
    ...userDataOptions,
    enabled: !!user && sessionCmId > 0,
  })

  // Fetch production assignments (bunk_assignments)
  const productionRead = useQuery({
    queryKey: queryKeys.productionAssignments(coveredCmIds, currentYear),
    queryFn: async () => {
      const results = await Promise.all(
        coveredCmIds.map((cmId) =>
          pb.collection('bunk_assignments').getFullList<
            BunkAssignmentsResponse<{
              person: PersonsResponse
              bunk: BunksResponse
              bunk_plan: BunkPlansResponse
            }>
          >({
            filter: pb.filter('session.cm_id = {:sessionCmId} && year = {:year}', {
              sessionCmId: cmId,
              year: currentYear,
            }),
            expand: 'person,bunk,bunk_plan',
          })
        )
      )
      return results.flat()
    },
    ...syncDataOptions,
    enabled: !!user && coveredCmIds.length > 0,
  })

  // Enrolled attendee cm_ids for this session and its all-gender part. Staff hold bunk_assignments but
  // aren't enrolled attendees, so comparison metrics built from raw assignments
  // over-count them (#1791). This set is intersected against BOTH production and
  // draft assignments (see excludeStaffAssignments) — "copy from production"
  // seeds staff into draft rows too, so drafts aren't guaranteed staff-free.
  const enrolledRead = useQuery({
    queryKey: queryKeys.enrolledAttendeeCmIds(coveredCmIds, currentYear),
    queryFn: async () => {
      const attendees = await Promise.all(
        coveredCmIds.map((cmId) =>
          pb.collection<AttendeesResponse>('attendees').getFullList({
            filter: pb.filter(ENROLLED_ATTENDEES_FILTER, { sessionCmId: cmId, year: currentYear }),
          })
        )
      )
      return new Set(attendees.flat().map((a) => a.person_id))
    },
    ...syncDataOptions,
    enabled: !!user && coveredCmIds.length > 0,
  })

  // Fetch draft assignments for selected scenario
  const leftDraftRead = useQuery({
    queryKey: ['draft-assignments', leftScenarioId, sessionCmId, currentYear],
    queryFn: async () => {
      if (leftScenarioId === 'production') return []
      const result = await pb.collection('bunk_assignments_draft').getFullList<
        BunkAssignmentsDraftResponse<{
          person: PersonsResponse
          bunk: BunksResponse
          bunk_plan: BunkPlansResponse
        }>
      >({
        filter: pb.filter('scenario = {:scenario} && year = {:year}', {
          scenario: leftScenarioId,
          year: currentYear,
        }),
        expand: 'person,bunk,bunk_plan',
      })
      return result
    },
    ...userDataOptions,
    enabled: !!user && leftScenarioId !== 'production' && leftScenarioId !== '',
  })

  const rightDraftRead = useQuery({
    queryKey: ['draft-assignments', rightScenarioId, sessionCmId, currentYear],
    queryFn: async () => {
      if (rightScenarioId === 'production') return []
      const result = await pb.collection('bunk_assignments_draft').getFullList<
        BunkAssignmentsDraftResponse<{
          person: PersonsResponse
          bunk: BunksResponse
          bunk_plan: BunkPlansResponse
        }>
      >({
        filter: pb.filter('scenario = {:scenario} && year = {:year}', {
          scenario: rightScenarioId,
          year: currentYear,
        }),
        expand: 'person,bunk,bunk_plan',
      })
      return result
    },
    ...userDataOptions,
    enabled: !!user && rightScenarioId !== 'production' && rightScenarioId !== '',
  })

  const { data: productionAssignments = [] } = productionRead
  const { data: enrolledPersonCmIds = new Set<number>() } = enrolledRead
  const { data: leftDraftAssignments = [] } = leftDraftRead
  const { data: rightDraftAssignments = [] } = rightDraftRead

  // Nothing is compared until both sides and the enrolled list are read: a side not read is empty above, so everyone
  // would show as New or Gone, and staff would be counted without the list. A read that is in stays in when only a
  // later refresh fails, so what was compared stays on screen.
  const comparedReads = [
    { what: 'cabin', read: leftScenarioId === 'production' ? productionRead : leftDraftRead },
    { what: 'cabin', read: rightScenarioId === 'production' ? productionRead : rightDraftRead },
    { what: 'enrollment', read: enrolledRead },
  ]
  const failedRead = comparedReads.find(({ read }) => read.isLoadingError)
  const retryFailedReads = () => {
    for (const { read } of comparedReads) if (read.isLoadingError) void read.refetch()
  }

  // PocketBase session ID (needed for locked-group queries)
  const sessionPbId = session?.id ?? ''

  // Fetch locked-group → member maps for each scenario.
  // Production has no locked groups (they are scenario-specific draft data).
  const leftGroupMap = useGroupMap(leftScenarioId, sessionPbId, currentYear, user)
  const rightGroupMap = useGroupMap(rightScenarioId, sessionPbId, currentYear, user)

  // Fetch validation scores for both scenarios
  const isReady =
    Boolean(leftScenarioId) && Boolean(rightScenarioId) && leftScenarioId !== rightScenarioId

  const {
    data: leftValidation,
    isLoading: isLeftValidationLoading,
    error: leftValidationError,
  } = useQuery<ValidationResult>({
    queryKey: queryKeys.scenarioValidation(leftScenarioId, sessionCmId, currentYear),
    queryFn: async (): Promise<ValidationResult> => {
      const scenarioId = leftScenarioId === 'production' ? undefined : leftScenarioId
      const result = await solverService.validateBunking(
        sessionCmId.toString(),
        currentYear,
        scenarioId,
        fetchWithAuth
      )
      return result as unknown as ValidationResult
    },
    ...userDataOptions,
    enabled: Boolean(user) && sessionCmId > 0 && isReady,
  })

  const {
    data: rightValidation,
    isLoading: isRightValidationLoading,
    error: rightValidationError,
  } = useQuery<ValidationResult>({
    queryKey: queryKeys.scenarioValidation(rightScenarioId, sessionCmId, currentYear),
    queryFn: async (): Promise<ValidationResult> => {
      const scenarioId = rightScenarioId === 'production' ? undefined : rightScenarioId
      const result = await solverService.validateBunking(
        sessionCmId.toString(),
        currentYear,
        scenarioId,
        fetchWithAuth
      )
      return result as unknown as ValidationResult
    },
    ...userDataOptions,
    enabled: Boolean(user) && sessionCmId > 0 && isReady,
  })

  const isValidationLoading = isLeftValidationLoading || isRightValidationLoading
  const validationError = leftValidationError ?? rightValidationError ?? null

  // Type for expanded assignment
  interface ExpandedAssignment {
    expand?: {
      person?: PersonsResponse
      bunk?: BunksResponse
      bunk_plan?: BunkPlansResponse
    }
    bunk_plan?: string
  }

  // Transform assignments to unified format
  const sessionStart = session?.start_date
  const normalizeAssignments = useCallback(
    (assignments: ExpandedAssignment[]): CamperAssignment[] => {
      return assignments
        .filter((a) => a.expand?.person && a.expand.bunk)
        .map((a) => {
          const person = a.expand?.person
          const bunk = a.expand?.bunk
          if (!person || !bunk) {
            // This should never happen due to the filter above, but TypeScript needs the guard
            throw new Error('Missing expand data')
          }
          const firstName = person.preferred_name || person.first_name
          return {
            personId: person.id,
            personCmId: person.cm_id,
            name: `${firstName} ${person.last_name}`,
            firstName,
            lastName: person.last_name,
            // Never the stored snapshot (utils/displayAge.ts); only the moved-campers CSV reads it.
            age: shownAge(person, currentYear, sessionStart),
            grade: person.grade ?? 0,
            gender: person.gender ?? '',
            bunkId: bunk.id,
            bunkName: bunk.name,
            bunkPlanId: a.bunk_plan ?? '',
          }
        })
    },
    [currentYear, sessionStart]
  )

  // Get left and right assignments.
  // Both production and draft assignments can include staff (they hold
  // bunk_assignments but no enrolled attendee row); drop them by intersecting
  // with the enrolled set. An empty set filters nothing rather than blanking a
  // side (#1791); a set still loading or failed shows no comparison at all
  // (see comparedReads).
  const enrolledReady = enrolledPersonCmIds.size > 0
  const excludeStaff = useCallback(
    (campers: CamperAssignment[]) =>
      excludeStaffAssignments(campers, enrolledPersonCmIds, enrolledReady),
    [enrolledPersonCmIds, enrolledReady]
  )

  const leftAssignments = useMemo(() => {
    const raw =
      leftScenarioId === 'production'
        ? normalizeAssignments(productionAssignments)
        : normalizeAssignments(leftDraftAssignments)
    return excludeStaff(raw)
  }, [
    leftScenarioId,
    productionAssignments,
    leftDraftAssignments,
    normalizeAssignments,
    excludeStaff,
  ])

  const rightAssignments = useMemo(() => {
    const raw =
      rightScenarioId === 'production'
        ? normalizeAssignments(productionAssignments)
        : normalizeAssignments(rightDraftAssignments)
    return excludeStaff(raw)
  }, [
    rightScenarioId,
    productionAssignments,
    rightDraftAssignments,
    normalizeAssignments,
    excludeStaff,
  ])

  // Lookup Maps used by both `comparison` below and by FriendGroupPopover
  // to resolve friend-group members. Keyed by personCmId.
  const leftByPerson = useMemo(
    () => new Map(leftAssignments.map((a) => [a.personCmId, a])),
    [leftAssignments]
  )
  const rightByPerson = useMemo(
    () => new Map(rightAssignments.map((a) => [a.personCmId, a])),
    [rightAssignments]
  )

  // Compute comparison result
  const comparison = useMemo((): ComparisonResult => {
    const moved: ComparisonResult['moved'] = []
    const newlyAssigned: ComparisonResult['newlyAssigned'] = []
    const newlyUnassigned: ComparisonResult['newlyUnassigned'] = []
    const unchanged: CamperAssignment[] = []

    // Check all campers in left scenario
    for (const [personCmId, leftCamper] of leftByPerson) {
      const rightCamper = rightByPerson.get(personCmId)

      if (!rightCamper) {
        // Camper was assigned in left but not in right (became unassigned)
        newlyUnassigned.push({
          camper: leftCamper,
          fromBunk: { id: leftCamper.bunkId, name: leftCamper.bunkName },
        })
      } else if (leftCamper.bunkId !== rightCamper.bunkId) {
        // Camper moved to different bunk
        moved.push({
          camper: rightCamper,
          fromBunk: { id: leftCamper.bunkId, name: leftCamper.bunkName },
          toBunk: { id: rightCamper.bunkId, name: rightCamper.bunkName },
        })
      } else {
        // Camper unchanged
        unchanged.push(leftCamper)
      }
    }

    // Check for newly assigned campers in right scenario
    for (const [personCmId, rightCamper] of rightByPerson) {
      if (!leftByPerson.has(personCmId)) {
        newlyAssigned.push({
          camper: rightCamper,
          toBunk: { id: rightCamper.bunkId, name: rightCamper.bunkName },
        })
      }
    }

    const totalChanges = moved.length + newlyAssigned.length + newlyUnassigned.length
    const totalInvolved = Math.max(leftByPerson.size, rightByPerson.size)

    // Sort change lists alphabetically by camper name (last, then first) so both
    // sides of the comparison present a stable, scannable order.
    const sortByCamper = <T extends { camper: CamperAssignment }>(arr: T[]): T[] =>
      arr.toSorted((a, b) => compareCamperByName(a.camper, b.camper))

    return {
      moved: sortByCamper(moved),
      newlyAssigned: sortByCamper(newlyAssigned),
      newlyUnassigned: sortByCamper(newlyUnassigned),
      unchanged: sortCampersByName(unchanged),
      metrics: {
        totalCampers: {
          left: leftByPerson.size,
          right: rightByPerson.size,
        },
        movedCount: moved.length,
        newlyAssignedCount: newlyAssigned.length,
        newlyUnassignedCount: newlyUnassigned.length,
        unchangedCount: unchanged.length,
        changePercentage: totalInvolved > 0 ? Math.round((totalChanges / totalInvolved) * 100) : 0,
      },
    }
  }, [leftByPerson, rightByPerson])

  // Get all unique bunks for split view
  const allBunks = useMemo(() => {
    const bunkMap = new Map<string, { id: string; name: string; gender: string }>()

    ;[...leftAssignments, ...rightAssignments].forEach((a) => {
      if (!bunkMap.has(a.bunkId)) {
        const gender = a.bunkName.startsWith('B-')
          ? 'M'
          : a.bunkName.startsWith('G-')
            ? 'F'
            : a.bunkName.startsWith('AG-')
              ? 'Mixed'
              : 'Unknown'
        bunkMap.set(a.bunkId, { id: a.bunkId, name: a.bunkName, gender })
      }
    })

    return Array.from(bunkMap.values()).sort((a, b) => a.name.localeCompare(b.name))
  }, [leftAssignments, rightAssignments])

  // Determine which area-filter buttons are meaningful given the bunks in scope.
  // Hides "ag" entirely when no AG (Mixed-gender) cabins are present (#24).
  const availableBunkAreas = useMemo(() => getAvailableBunkAreas(allBunks), [allBunks])

  // If the persisted selection is no longer valid (e.g. a data refresh removed
  // all AG bunks while "ag" was active), treat it as "all" for this render.
  // Computing during render avoids the setState-in-effect anti-pattern.
  const effectiveBunkArea: BunkArea = availableBunkAreas.includes(selectedBunkArea)
    ? selectedBunkArea
    : 'all'

  // Filter bunks by selected area
  const filteredBunks = useMemo(() => {
    return allBunks.filter((bunk) => {
      if (effectiveBunkArea === 'all') return true
      if (effectiveBunkArea === 'boys') return bunk.gender === 'M'
      if (effectiveBunkArea === 'girls') return bunk.gender === 'F'
      return bunk.gender === 'Mixed'
    })
  }, [allBunks, effectiveBunkArea])

  // Create bunk comparison data with movement tracking
  const bunkComparisons = useMemo((): BunkComparison[] => {
    return filteredBunks.map((bunk) => {
      const leftCampers = Array.from(leftByPerson.values()).filter((a) => a.bunkId === bunk.id)
      const rightCampers = Array.from(rightByPerson.values()).filter((a) => a.bunkId === bunk.id)

      const leftPersonIds = new Set(leftCampers.map((c) => c.personCmId))
      const rightPersonIds = new Set(rightCampers.map((c) => c.personCmId))

      // Track moved in with their origin
      const movedIn = rightCampers
        .filter((c) => !leftPersonIds.has(c.personCmId))
        .map((c) => {
          const prevAssignment = leftByPerson.get(c.personCmId)
          return {
            camper: c,
            fromBunk: prevAssignment?.bunkName ?? '(Unassigned)',
          }
        })

      // Track moved out with their destination
      const movedOut = leftCampers
        .filter((c) => !rightPersonIds.has(c.personCmId))
        .map((c) => {
          const nextAssignment = rightByPerson.get(c.personCmId)
          return {
            camper: c,
            toBunk: nextAssignment?.bunkName ?? '(Unassigned)',
          }
        })

      return {
        bunkId: bunk.id,
        bunkName: bunk.name,
        leftCampers: sortCampersByName(leftCampers),
        rightCampers: sortCampersByName(rightCampers),
        movedIn,
        movedOut,
      }
    })
  }, [filteredBunks, leftByPerson, rightByPerson])

  // Filter changes based on selected filter
  const filteredChanges = useMemo(() => {
    switch (changeFilter) {
      case 'moved':
        return {
          moved: comparison.moved,
          newlyAssigned: [],
          newlyUnassigned: [],
        }
      case 'newly-assigned':
        return {
          moved: [],
          newlyAssigned: comparison.newlyAssigned,
          newlyUnassigned: [],
        }
      case 'newly-unassigned':
        return {
          moved: [],
          newlyAssigned: [],
          newlyUnassigned: comparison.newlyUnassigned,
        }
      default:
        return {
          moved: comparison.moved,
          newlyAssigned: comparison.newlyAssigned,
          newlyUnassigned: comparison.newlyUnassigned,
        }
    }
  }, [comparison, changeFilter])

  // The changes on screen as file rows. A New camper has no prior cabin, a Gone one no cabin now.
  const listedChanges = useMemo((): ChangeEntry[] => {
    const entry = (
      change: ChangeEntry['change'],
      camper: CamperAssignment,
      priorBunkName: string,
      bunkName: string
    ): ChangeEntry => ({
      personCmId: camper.personCmId,
      firstName: camper.firstName,
      lastName: camper.lastName,
      bunkName,
      sessionName: session?.name ?? '',
      age: camper.age,
      grade: camper.grade,
      priorBunkName,
      change,
    })
    return [
      ...filteredChanges.moved.map((c) => entry('Moved', c.camper, c.fromBunk.name, c.toBunk.name)),
      ...filteredChanges.newlyAssigned.map((c) => entry('New', c.camper, '', c.toBunk.name)),
      ...filteredChanges.newlyUnassigned.map((c) => entry('Gone', c.camper, c.fromBunk.name, '')),
    ]
  }, [filteredChanges, session?.name])

  const leftScenarioName =
    leftScenarioId === 'production'
      ? 'CampMinder (Production)'
      : (scenarios.find((s) => s.id === leftScenarioId)?.name ?? 'Select scenario')

  const rightScenarioName =
    rightScenarioId === 'production'
      ? 'CampMinder (Production)'
      : (scenarios.find((s) => s.id === rightScenarioId)?.name ?? 'Select scenario')

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <SpinnerRing variant="lodge" size="8" />
      </div>
    )
  }

  // The list is here but the address needs the lineage map: still say so, as the board does.
  if (missing && (missing.status !== 'loading' || allSessions !== undefined)) {
    return (
      <div className="space-y-4">
        <BackBand
          backTo={keepSeason(`/summer/session/${sessionUrlSegment}/bunks`, search)}
          icon={GitCompare}
          title="Scenario Comparison"
          subtitle="Compare bunk assignments between scenarios"
        />
        <SessionMissing missing={missing} program="summer" />
      </div>
    )
  }

  return (
    <div className="bg-background min-h-screen">
      {/* Header - matches card-lodge style with rounded corners, dark mode aware */}
      <BackBand
        backTo={keepSeason(`/summer/session/${sessionUrlSegment}/bunks`, search)}
        icon={GitCompare}
        title="Scenario Comparison"
        subtitle="Compare bunk assignments between scenarios"
        right={
          <>
            {/* View mode toggle — Changes Table first (default), then Split View (#1703) */}
            <div className={PAGE_TAB_BAR['on-band-well']}>
              {VIEW_MODE_TABS.map(({ mode, icon: Icon, label }) => (
                <PageTab
                  key={mode}
                  look="on-band-icon"
                  active={viewMode === mode}
                  onClick={() => setViewMode(mode)}
                  icon={Icon}
                  title={label}
                >
                  {label}
                </PageTab>
              ))}
            </div>
          </>
        }
      />

      {/* Scenario Selectors */}
      <div className="bg-background border-border sticky top-0 z-10 mt-4 border-b">
        <div className="container mx-auto px-4 py-3">
          <div className="flex flex-col items-center gap-4 lg:flex-row lg:gap-8">
            {/* Left Scenario */}
            <div className="w-full flex-1">
              <ListPicker
                value={leftScenarioId}
                onChange={setLeftScenarioId}
                caption="Compare From (Before)"
              >
                <ListPickerButton face="compare">
                  {leftScenarioId === 'production'
                    ? 'CampMinder (Production)'
                    : (scenarios.find((s) => s.id === leftScenarioId)?.name ?? 'Select...')}
                </ListPickerButton>
                <ListPickerOptions className="w-full">
                  <ListPickerOption value="production" look="draft">
                    ⬩ CampMinder (Production)
                  </ListPickerOption>
                  {scenarios.length > 0 && <ListPickerHeading>Draft Scenarios</ListPickerHeading>}
                  {scenarios.map((s) => (
                    <ListPickerOption
                      key={s.id}
                      value={s.id}
                      disabled={s.id === rightScenarioId}
                      look="roomy"
                    >
                      {s.name}
                    </ListPickerOption>
                  ))}
                </ListPickerOptions>
              </ListPicker>
            </div>

            {/* Arrow indicator */}
            <div className="flex items-center justify-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/30">
                <ArrowRight className="h-6 w-6 text-amber-600" />
              </div>
            </div>

            {/* Right Scenario */}
            <div className="w-full flex-1">
              <ListPicker
                value={rightScenarioId}
                onChange={setRightScenarioId}
                caption="Compare To (After)"
              >
                <ListPickerButton face="compare" muted={!rightScenarioId}>
                  {!rightScenarioId
                    ? 'Select a scenario...'
                    : rightScenarioId === 'production'
                      ? 'CampMinder (Production)'
                      : (scenarios.find((s) => s.id === rightScenarioId)?.name ?? 'Select...')}
                </ListPickerButton>
                <ListPickerOptions className="w-full">
                  <ListPickerOption
                    value="production"
                    look="draft"
                    disabled={leftScenarioId === 'production'}
                  >
                    ⬩ CampMinder (Production)
                  </ListPickerOption>
                  {scenarios.length > 0 && <ListPickerHeading>Draft Scenarios</ListPickerHeading>}
                  {scenarios.map((s) => (
                    <ListPickerOption
                      key={s.id}
                      value={s.id}
                      disabled={s.id === leftScenarioId}
                      look="roomy"
                    >
                      {s.name}
                    </ListPickerOption>
                  ))}
                </ListPickerOptions>
              </ListPicker>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-6">
        {!isReady ? (
          /* Empty state */
          <EmptyPanel
            variant="compare"
            icon={GitCompare}
            title="Select Two Scenarios to Compare"
            detail={
              <>
                Choose a "before" and "after" scenario above to see what changed. You can compare
                production data with any draft scenario.
              </>
            }
          />
        ) : (
          <>
            {/* Validation Score Comparison - Detailed breakdown */}
            <ValidationSection
              isLoading={isValidationLoading}
              error={validationError}
              leftValidation={leftValidation}
              rightValidation={rightValidation}
              leftScenarioName={leftScenarioName}
              rightScenarioName={rightScenarioName}
              leftScenarioId={leftScenarioId}
              rightScenarioId={rightScenarioId}
            />

            <QueryGuard
              isLoading={!failedRead && comparedReads.some(({ read }) => read.isPending)}
              error={failedRead?.read.error ?? null}
              data={comparison}
              label={failedRead?.what ?? 'cabin'}
              onRetry={retryFailedReads}
            >
              {() => (
                <>
                  {/* Metrics Summary */}
                  <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
                    <StatTile
                      variant="metric"
                      label="Total Campers"
                      value={comparison.metrics.totalCampers.right}
                      subtitle={`${comparison.metrics.totalCampers.left} before`}
                      icon={Users}
                    />
                    <StatTile
                      variant="metric"
                      label="Moved"
                      value={comparison.metrics.movedCount}
                      icon={ArrowLeftRight}
                    />
                    <StatTile
                      variant="metric"
                      label="Change Rate"
                      value={`${comparison.metrics.changePercentage}%`}
                      subtitle={`${comparison.metrics.unchangedCount} unchanged`}
                      icon={UserCheck}
                    />
                    <StatTile
                      variant="metric"
                      label="New Assignments"
                      value={comparison.metrics.newlyAssignedCount}
                      subtitle={
                        comparison.metrics.newlyUnassignedCount > 0
                          ? `${comparison.metrics.newlyUnassignedCount} unassigned`
                          : undefined
                      }
                      icon={Percent}
                    />
                  </div>

                  {/* Area Filter (for split view) */}
                  {viewMode === 'split' && (
                    <ToolbarRow variant="scenarioFilter">
                      <Filter className="text-muted-foreground h-4 w-4" />
                      <ToolbarText variant="filterLabelSm">Area:</ToolbarText>
                      {availableBunkAreas.map((area) => (
                        <SwitchButton
                          key={area}
                          look="loose"
                          on={effectiveBunkArea === area}
                          onClick={() => setSelectedBunkArea(area)}
                        >
                          {area === 'all'
                            ? 'All'
                            : area === 'boys'
                              ? 'Boys'
                              : area === 'girls'
                                ? 'Girls'
                                : 'AG'}
                        </SwitchButton>
                      ))}
                    </ToolbarRow>
                  )}

                  {/* Change Filter (for changes view) */}
                  {viewMode === 'changes' && (
                    <ToolbarRow variant="scenarioFilterWrap">
                      <Filter className="text-muted-foreground h-4 w-4" />
                      <ToolbarText variant="filterLabelSm">Show:</ToolbarText>
                      {[
                        { id: 'all' as ChangeFilter, label: 'All Changes' },
                        {
                          id: 'moved' as ChangeFilter,
                          label: `Moved (${comparison.metrics.movedCount})`,
                        },
                        {
                          id: 'newly-assigned' as ChangeFilter,
                          label: `New (${comparison.metrics.newlyAssignedCount})`,
                        },
                        {
                          id: 'newly-unassigned' as ChangeFilter,
                          label: `Gone (${comparison.metrics.newlyUnassignedCount})`,
                        },
                      ].map((filter) => (
                        <SwitchButton
                          key={filter.id}
                          look="loose"
                          on={changeFilter === filter.id}
                          onClick={() => setChangeFilter(filter.id)}
                        >
                          {filter.label}
                        </SwitchButton>
                      ))}
                      {/* The file follows the filter: every kind of change on All Changes, the moved campers on Moved */}
                      {(changeFilter === 'moved' || changeFilter === 'all') &&
                        listedChanges.length > 0 && (
                          <CsvButton
                            className="ml-auto"
                            label={getExportButtonLabel(changeFilter)}
                            title={getExportButtonTitle(changeFilter)}
                            onDownload={() => {
                              const [kind, csv] =
                                changeFilter === 'all'
                                  ? ([
                                      'changes',
                                      buildCsvContent(
                                        [...CHANGES_CSV_HEADERS],
                                        buildChangeRows(listedChanges)
                                      ),
                                    ] as const)
                                  : ([
                                      'moved',
                                      buildCsvContent(
                                        [...MOVED_CSV_HEADERS],
                                        buildMovedRows(listedChanges)
                                      ),
                                    ] as const)
                              const sessionPart = session?.name ? `-${slugify(session.name)}` : ''
                              downloadCsv(
                                csv,
                                `scenario-${kind}-${slugify(leftScenarioName)}-vs-${slugify(rightScenarioName)}${sessionPart}-${todayIso()}.csv`
                              )
                            }}
                          />
                        )}
                    </ToolbarRow>
                  )}

                  {/* Split View */}
                  {viewMode === 'split' && (
                    <div className="space-y-4">
                      {bunkComparisons.map((bunkComp) => (
                        <BunkComparisonCard
                          key={bunkComp.bunkId}
                          comparison={bunkComp}
                          leftLabel={leftScenarioName}
                          rightLabel={rightScenarioName}
                          leftGroupMap={leftGroupMap}
                          rightGroupMap={rightGroupMap}
                          leftCamperById={leftByPerson}
                          rightCamperById={rightByPerson}
                        />
                      ))}
                    </div>
                  )}

                  {/* Changes Table View */}
                  {viewMode === 'changes' && (
                    <Card className="overflow-hidden">
                      <table className={LOOK.table}>
                        <thead className={LOOK.thead}>
                          <tr>
                            <th className={LOOK.th}>Camper</th>
                            <th className={LOOK.th}>Grade</th>
                            <th className={LOOK.th}>Change</th>
                            <th className={LOOK.th}>From</th>
                            <th className={LOOK.th}>To</th>
                          </tr>
                        </thead>
                        <tbody className={LOOK.tbody}>
                          {filteredChanges.moved.map((change) => (
                            <tr key={`moved-${change.camper.personCmId}`} className={LOOK.row}>
                              <td className={LOOK.tdLabel}>{change.camper.name}</td>
                              <td className={LOOK.tdMuted}>
                                {formatGradeOrdinal(change.camper.grade)}
                              </td>
                              <td className={LOOK.td}>
                                <Chip
                                  shape="lg-2x1-xs-m+f+gap-1.5"
                                  tone="amber-100.amber-700.d-amber-900_30.amber-400"
                                >
                                  <ArrowLeftRight className="h-3 w-3" />
                                  Moved
                                </Chip>
                              </td>
                              <td className={LOOK.tdText}>{change.fromBunk.name}</td>
                              <td className={LOOK.tdText}>{change.toBunk.name}</td>
                            </tr>
                          ))}
                          {filteredChanges.newlyAssigned.map((change) => (
                            <tr key={`assigned-${change.camper.personCmId}`} className={LOOK.row}>
                              <td className={LOOK.tdLabel}>{change.camper.name}</td>
                              <td className={LOOK.tdMuted}>
                                {formatGradeOrdinal(change.camper.grade)}
                              </td>
                              <td className={LOOK.td}>
                                <Chip
                                  shape="lg-2x1-xs-m+f+gap-1.5"
                                  tone="forest-100.forest-700.d-forest-900_30.forest-400"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  Assigned
                                </Chip>
                              </td>
                              <td className={LOOK.tdMuted}>—</td>
                              <td className={LOOK.tdText}>{change.toBunk.name}</td>
                            </tr>
                          ))}
                          {filteredChanges.newlyUnassigned.map((change) => (
                            <tr key={`unassigned-${change.camper.personCmId}`} className={LOOK.row}>
                              <td className={LOOK.tdLabel}>{change.camper.name}</td>
                              <td className={LOOK.tdMuted}>
                                {formatGradeOrdinal(change.camper.grade)}
                              </td>
                              <td className={LOOK.td}>
                                <Chip
                                  shape="lg-2x1-xs-m+f+gap-1.5"
                                  tone="bark-100.bark-700.d-bark-800_30.bark-400"
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  Unassigned
                                </Chip>
                              </td>
                              <td className={LOOK.tdText}>{change.fromBunk.name}</td>
                              <td className={LOOK.tdMuted}>—</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {filteredChanges.moved.length === 0 &&
                        filteredChanges.newlyAssigned.length === 0 &&
                        filteredChanges.newlyUnassigned.length === 0 && (
                          <StateLine tone="muted" as="div" className="p-8 text-center">
                            No changes to display
                          </StateLine>
                        )}
                    </Card>
                  )}
                </>
              )}
            </QueryGuard>
          </>
        )}
      </main>
    </div>
  )
}

// ValidationSection — QueryGuard boundary for validation score comparison.
// Handles loading / error / empty / success states so that ValidationScoreCard
// only needs to render the success case.

export interface ValidationSectionProps {
  isLoading: boolean
  error: Error | null
  leftValidation: ValidationResult | null | undefined
  rightValidation: ValidationResult | null | undefined
  leftScenarioName: string
  rightScenarioName: string
  leftScenarioId?: string
  rightScenarioId?: string
}

export function ValidationSection({
  isLoading,
  error,
  leftValidation,
  rightValidation,
  leftScenarioName,
  rightScenarioName,
  leftScenarioId,
  rightScenarioId,
}: ValidationSectionProps) {
  return (
    <QueryGuard
      isLoading={isLoading}
      error={error}
      data={leftValidation ?? rightValidation}
      label="validation"
      emptyMessage="No validation data available"
    >
      {() => (
        <Card className="mb-6 overflow-hidden">
          {/* Tinted header band — matches SolverProgressModal pattern */}
          <div className="border-border bg-forest-50 dark:bg-forest-900/20 flex items-center gap-2 border-b px-4 py-3">
            <CheckCircle2 className="text-forest-600 dark:text-forest-400 h-5 w-5" />
            <h3 className="text-forest-900 dark:text-forest-100 font-semibold">
              Validation Details
            </h3>
          </div>
          <div className="bg-muted/20 grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
            {/* Left Scenario Score */}
            <ValidationScoreCard
              label={leftScenarioName}
              validation={leftValidation}
              side="left"
              isProduction={leftScenarioId === 'production'}
            />
            {/* Right Scenario Score */}
            <ValidationScoreCard
              label={rightScenarioName}
              validation={rightValidation}
              side="right"
              isProduction={rightScenarioId === 'production'}
            />
          </div>
        </Card>
      )}
    </QueryGuard>
  )
}

// Validation Score Card Component - detailed validation stats
export interface ValidationScoreCardProps {
  label: string
  validation: ValidationResult | null | undefined
  side: 'left' | 'right'
  /** When true, applies a dashed-amber border to signal this is the live CampMinder snapshot. */
  isProduction?: boolean
}

export function ValidationScoreCard({
  label,
  validation,
  side,
  isProduction = false,
}: ValidationScoreCardProps) {
  // Note: loading / error / empty states are handled by the parent ValidationSection
  // (QueryGuard boundary). This component only renders in the success path.
  // null/undefined validation means the individual side has no data yet — render
  // a neutral placeholder within the already-visible success card.
  if (!validation) {
    return (
      <ScorePanel title={label} tone="missing">
        Not available
      </ScorePanel>
    )
  }

  const stats = validation.statistics

  // Camper-level two-tier MP coverage (TG-6).
  const mpTotal = stats.mp_campers_total ?? 0
  const atLeastOnePct =
    mpTotal > 0
      ? Math.round(((stats.mp_campers_with_at_least_one_satisfied ?? 0) / mpTotal) * 100)
      : 0
  const allMpPct =
    mpTotal > 0 ? Math.round(((stats.mp_campers_with_all_satisfied ?? 0) / mpTotal) * 100) : 0

  const staffPct = Math.round((stats.staff_request_satisfaction_rate ?? 0) * 100)

  return (
    <ScorePanel
      title={label}
      tone={isProduction ? 'production' : side === 'left' ? 'bark' : 'forest'}
    >
      {/* Two-tier camper-level MP coverage — hero tiles */}
      <ScoreFigure
        label="At least one request"
        value={`${atLeastOnePct}%`}
        ink={pctInk(atLeastOnePct)}
        aside={`${stats.mp_campers_with_at_least_one_satisfied ?? 0} / ${mpTotal} campers`}
      />
      <ScoreFigure
        label="All requests"
        value={`${allMpPct}%`}
        ink={pctInk(allMpPct)}
        aside={`${stats.mp_campers_with_all_satisfied ?? 0} / ${mpTotal} campers`}
      />
      {/* Staff requests */}
      <ScoreFigure
        label="Staff requests"
        value={`${staffPct}%`}
        ink={pctInk(staffPct)}
        aside={
          <>
            ({stats.satisfied_staff_requests ?? 0}/{stats.staff_requests ?? 0})
          </>
        }
      />
      {/* Families to call (negative request violations) */}
      <ScoreFigure
        label="Families to call"
        value={stats.negative_request_violations ?? 0}
        ink={(stats.negative_request_violations ?? 0) > 0 ? 'bad' : 'good'}
      />
      {/* Isolated campers */}
      <ScoreFigure
        label="Isolated campers"
        value={stats.isolation_risks ?? 0}
        ink={(stats.isolation_risks ?? 0) > 0 ? 'warn' : 'good'}
      />
    </ScorePanel>
  )
}

// Threshold -> ink for a satisfaction percentage.
function pctInk(pct: number): 'good' | 'warn' | 'bad' {
  if (pct >= 80) return 'good'
  if (pct >= 60) return 'warn'
  return 'bad'
}

// Bunk Comparison Card (Split View)
interface BunkComparisonCardProps {
  comparison: BunkComparison
  leftLabel: string
  rightLabel: string
  leftGroupMap: Map<number, LockGroupSummary>
  rightGroupMap: Map<number, LockGroupSummary>
  leftCamperById: Map<number, CamperAssignment>
  rightCamperById: Map<number, CamperAssignment>
}

function BunkComparisonCard({
  comparison,
  leftLabel,
  rightLabel,
  leftGroupMap,
  rightGroupMap,
  leftCamperById,
  rightCamperById,
}: BunkComparisonCardProps) {
  const hasChanges = comparison.movedIn.length > 0 || comparison.movedOut.length > 0
  const movedInIds = new Set(comparison.movedIn.map((c) => c.camper.personCmId))
  const movedOutIds = new Set(comparison.movedOut.map((c) => c.camper.personCmId))

  // Build lookup for movement destinations
  const movedOutDestinations = new Map(
    comparison.movedOut.map((c) => [c.camper.personCmId, c.toBunk])
  )
  const movedInOrigins = new Map(comparison.movedIn.map((c) => [c.camper.personCmId, c.fromBunk]))

  return (
    <Card
      className={clsx('overflow-hidden transition-all', hasChanges && 'ring-2 ring-amber-400/50')}
    >
      {/* Bunk Header */}
      <div
        className={clsx(
          'border-border flex items-center justify-between border-b px-4 py-3',
          hasChanges ? 'bg-amber-50 dark:bg-amber-900/20' : 'bg-muted/50'
        )}
      >
        <div className="flex items-center gap-3">
          <Home className="text-muted-foreground h-5 w-5" />
          <h3 className="text-lg font-semibold">{comparison.bunkName}</h3>
          {hasChanges && (
            <Chip shape="full-2x0.5-xs-m" tone="amber-200.amber-800.d-amber-800.amber-200">
              Changed
            </Chip>
          )}
        </div>
        <div className="text-muted-foreground text-sm">
          {comparison.leftCampers.length} → {comparison.rightCampers.length} campers
        </div>
      </div>

      {/* Split Content */}
      <div className="divide-border grid grid-cols-2 divide-x">
        {/* Left Side (Before) */}
        <div className="p-4">
          <div className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
            {leftLabel}
          </div>
          <div className="space-y-1.5">
            {comparison.leftCampers.length === 0 ? (
              <StateLine tone="mutedSmItalic" as="div" className="py-2">
                Empty
              </StateLine>
            ) : (
              comparison.leftCampers.map((camper) => (
                <CamperPill
                  key={camper.personCmId}
                  camper={camper}
                  status={movedOutIds.has(camper.personCmId) ? 'moved-out' : 'unchanged'}
                  destination={movedOutDestinations.get(camper.personCmId)}
                  group={leftGroupMap.get(camper.personCmId)}
                  camperById={leftCamperById}
                />
              ))
            )}
          </div>
        </div>

        {/* Right Side (After) */}
        <div className="p-4">
          <div className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
            {rightLabel}
          </div>
          <div className="space-y-1.5">
            {comparison.rightCampers.length === 0 ? (
              <StateLine tone="mutedSmItalic" as="div" className="py-2">
                Empty
              </StateLine>
            ) : (
              comparison.rightCampers.map((camper) => (
                <CamperPill
                  key={camper.personCmId}
                  camper={camper}
                  status={movedInIds.has(camper.personCmId) ? 'moved-in' : 'unchanged'}
                  origin={movedInOrigins.get(camper.personCmId)}
                  group={rightGroupMap.get(camper.personCmId)}
                  camperById={rightCamperById}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </Card>
  )
}

// FriendGroupPopover — same-side member list shown on CamperPill hover.
// Rendered via createPortal to document.body so it isn't clipped by the bunk
// card's overflow-hidden wrapper when the pill is near the bottom of the list.
export interface FriendGroupPopoverProps {
  group: LockGroupSummary
  camperById: Map<number, CamperAssignment>
  anchorRect: { top: number; left: number; bottom: number } | null
}

export function FriendGroupPopover({ group, camperById, anchorRect }: FriendGroupPopoverProps) {
  const rows = group.memberCmIds
    .map((cmId) => ({ cmId, camper: camperById.get(cmId) }))
    .sort((a, b) => {
      const an = a.camper?.name ?? '￿'
      const bn = b.camper?.name ?? '￿'
      return an.localeCompare(bn)
    })

  const style: React.CSSProperties = anchorRect
    ? { top: `${anchorRect.bottom + 4}px`, left: `${anchorRect.left}px` }
    : {}

  return createPortal(
    <PopoverCard
      variant="friend-group"
      data-testid="friend-group-popover"
      role="tooltip"
      aria-label={`Friend group: ${group.name}`}
      style={style}
    >
      <div className="border-border/40 mb-2 flex items-center gap-2 border-b pb-2">
        <span
          className="inline-block h-2.5 w-2.5 flex-shrink-0 rounded-full"
          style={{ backgroundColor: group.color }}
          aria-hidden
        />
        <span className="text-sm font-semibold">{group.name}</span>
      </div>
      <ul className="space-y-1">
        {rows.map(({ cmId, camper }) => (
          <li
            key={cmId}
            data-testid="friend-group-member"
            className={clsx('text-sm', !camper && 'text-muted-foreground italic')}
          >
            {camper?.name ?? '<unknown camper>'}
          </li>
        ))}
      </ul>
    </PopoverCard>,
    document.body
  )
}

// Camper Pill Component with origin/destination info and optional friend-group dot
export interface CamperPillProps {
  camper: CamperAssignment
  status: 'unchanged' | 'moved-in' | 'moved-out'
  origin?: string | undefined // Where they came from (for moved-in)
  destination?: string | undefined // Where they went (for moved-out)
  group?: LockGroupSummary | undefined
  camperById: Map<number, CamperAssignment>
}

export function CamperPill({
  camper,
  status,
  origin,
  destination,
  group,
  camperById,
}: CamperPillProps) {
  const pillRef = useRef<HTMLDivElement | null>(null)
  const [anchorRect, setAnchorRect] = useState<{
    top: number
    left: number
    bottom: number
  } | null>(null)
  const showPopover = anchorRect !== null && group !== undefined

  const handleMouseEnter = () => {
    const rect = pillRef.current?.getBoundingClientRect()
    if (rect) {
      setAnchorRect({ top: rect.top, left: rect.left, bottom: rect.bottom })
    } else {
      setAnchorRect({ top: 0, left: 0, bottom: 0 })
    }
  }

  return (
    <MovePill
      tone={status}
      ref={pillRef}
      testId="camper-pill"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={() => setAnchorRect(null)}
      mark={
        group?.color && (
          <span
            className="inline-block h-2.5 w-2.5 flex-shrink-0 rounded-full"
            style={{ backgroundColor: group.color }}
            aria-label={group.name ? `Friend group: ${group.name}` : 'Friend group'}
          />
        )
      }
      name={camper.name}
      grade={formatGradeOrdinal(camper.grade)}
      direction={status === 'moved-in' ? origin : status === 'moved-out' ? destination : undefined}
    >
      {showPopover && (
        <FriendGroupPopover group={group} camperById={camperById} anchorRect={anchorRect} />
      )}
    </MovePill>
  )
}
