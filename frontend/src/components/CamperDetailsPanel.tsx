import { Fragment, useState, useCallback, useMemo } from 'react'
import { Link, useLocation } from 'react-router'
import { keepSeason } from '../utils/programUrls'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  X,
  Calendar,
  Heart,
  ChevronRight,
  MapPin,
  TreePine,
  Home,
  Users,
  MessageSquareQuote,
} from 'lucide-react'
import { ParentStaffDivider, AgePreferenceDivider } from './camper/RequestSectionDividers'
import FirstPickBadge from './camper/FirstPickBadge'
import { pb } from '../lib/pocketbase'
import { Chip } from '../kit/Chip'
import { StatusBadge } from './StatusBadge'
import { getGenderIdentityDisplay, formatGenderShort } from '../utils/genderUtils'
import { formatGradeName } from '../utils/gradeUtils'
import { formatAge } from '../utils/age'
import { getSessionShortName as getSessionShortNameUtil } from '../utils/sessionDisplay'
import { sessionName } from '../utils/sessionName'
import {
  buildSummerSessionTypeFilter,
  isFamilySessionType,
  isAdultSessionType,
  isAtCampSessionType,
  isQuestSessionType,
  isAgChildOf,
  isAgSession,
} from '../utils/sessionTypePredicates'
import { currentYearCabin } from '../hooks/camper/teenCabinLabel'
import type {
  PersonsResponse,
  AttendeesResponse,
  BunkRequestsResponse,
  BunksResponse,
  CampSessionsResponse,
} from '../types/pocketbase-types'
import { Collections } from '../types/pocketbase-types'
import { toAppCamper } from '../utils/transforms'
import { isConfirmedRequest } from '../utils/bunkRequest'
import { partitionRequestsBySource } from '../utils/partitionRequestsBySource'
import {
  resolveBadgeBucket,
  evaluateRequest,
  buildSatisfactionLookup,
  type BunkmateInfo,
} from '../utils/satisfactionLookup'
import type { RequestBucket, SatisfactionEntry } from '../types/satisfaction'
import type { EnhancedBunkRequest } from '../hooks/camper/useAllBunkRequests'
import { useOriginalBunkData } from '../hooks/camper/useOriginalBunkData'
import { fetchParentMainSessions } from '../hooks/camper/fetchCamperJourney'
import { useCamperJourney } from '../hooks/camper/useCamperJourney'
import { useCamperJourneyWithCurrentYear } from '../hooks/camper/useCamperJourneyWithCurrentYear'
import { useScenarioCabins } from '../hooks/camper/useScenarioCabins'
import { useSiblings } from '../hooks/camper/useSiblings'
import { EMPTY_JOURNEY_COUNTS, journeyCountLabel } from '../utils/journeyCountLabel'
import { collapseAgEnrollments, buildAgParentPairs } from '../hooks/camper/agCollapse'
import type { SiblingWithEnrollment } from '../hooks/camper/types'
import { InitialTile } from '../kit/Avatar'
import { PanelFact, PanelFacts, PanelFactStrip, PanelHeadFrame } from '../kit/PanelHead'
import { SlideOverFrame } from '../kit/SlideOverFrame'
import { DisclosureButton } from '../kit/Disclosure'
import { DISCLOSURE_TONE } from '../kit/kitStyles'
import { journeyRowsFromHistory } from './camper/journeyRowModel'
import {
  CampJourneySection,
  PersonPanelFooter,
  PersonPanelHead,
  PersonPanelName,
} from './camper/PersonPanelParts'
import { useOverlayEscape } from '../hooks/useOverlayEscape'
import { boardYearSessionsQuery } from '../hooks/session/boardYearSessions'
import { useYear } from '../hooks/useCurrentYear'
import { ageText, earliestSessionStart } from '../utils/displayAge'
import { getAvatarColor, getInitial } from '../utils/avatarUtils'
import { personLocation } from '../utils/addressUtils'
import { sortEnrolledFirst } from '../utils/enrollmentSort'
import { BunkRequestRow } from './BunkRequestRow'
import { CamperCohortsSection } from './CamperCohortsSection'
import {
  getStatusIndicator,
  filterEnrollmentsByStatus,
  toDisplayList,
} from '../utils/enrollmentFilter'
import { CamperAlertSection } from './CamperAlertSection'
import { AllCamperRequestsModal } from './AllCamperRequestsModal'
import { useLockGroupContext } from '../contexts/LockGroupContext'
import { buildCamperAlerts } from '../utils/camperAlertUtils'
import { useBunkRequestContext } from '../hooks'
import { queryKeys } from '../utils/queryKeys'
import { agParentCmId, scenarioIdForSession } from '../utils/sessionScenario'
import { KIT_GLYPH_BTN_ON_GREEN } from '../kit/tokens'
import { LoadError, FailedLine } from '../kit/QueryGuard'
import { useRetryFailedReads } from '../hooks/useRetryFailedReads'
import { EmptyPanel, LoadingBlock, StateLine } from '../kit/States'
import { RUNNING_FILTER } from '../utils/cancelled'
import { NOT_MERGED_AWAY } from '../utils/bunkRequestFilters'
import { calledFullName, calledName } from '../utils/nickname'

// Panel-augmented bunk request: extends the PB `BunkRequestsResponse` (the
// shape `BunkRequestRow` consumes) with the same `requestedPersonName`
// enrichment as the canonical `EnhancedBunkRequest`, plus `targetPerson` so
// the row can render the avatar/name without re-querying. The `pbToEnhanced`
// helper below converts between the PB shape and the app-types
// `EnhancedBunkRequest` shape that `evaluateRequest` accepts — fields the
// satisfaction code reads
// (`request_type`, `requestee_id`, `age_preference_target`, `id`, `status`)
// are identical between the two shapes, so the conversion is structural.
type PanelBunkRequest = BunkRequestsResponse & {
  requestedPersonName?: string | undefined
  targetPerson: PersonsResponse | null
}

function pbToEnhanced(req: PanelBunkRequest): EnhancedBunkRequest {
  return req as unknown as EnhancedBunkRequest
}

// Type for expanded records with relations
interface ExpandedSession {
  session_type?: string
  id?: string
  cm_id?: number
  name?: string
  parent_id?: number
  start_date?: string
}

interface ExpandedBunk {
  cm_id?: number
  name?: string
}

/** The read worked and there is no such person: "not found", where any other error is "failed to load". */
class PersonNotFound extends Error {
  constructor() {
    super('Person not found')
  }
}

// Animation state machine - replaces isOpen/isClosing booleans
type AnimationPhase = 'entering' | 'exiting'

interface CamperDetailsPanelProps {
  camperId: string
  onClose: () => void
  embedded?: boolean
  requestClose?: boolean // When true, triggers animated close
  /**
   * Roster of campers in the selected camper's currently-assigned bunk.
   * Required for accurate unsatisfied-requests alert parity with CamperCard.
   * Omit (or pass empty) when the panel is rendered outside a bunk-aware
   * context (graph modals, embedded right-panel) — alert will then mirror
   * the conservative "self-only" view.
   */
  bunkCampers?: BunkmateInfo[]
  /**
   * Scenario-aware bunk assignment from the parent (e.g. BunkingBoardByArea
   * holds active-scenario state in `selected.assigned_bunk_cm_id`). When
   * provided, it overrides the PB-fetched live assignment for alert
   * computation — so a kid placed in a scenario but unassigned in prod still
   * shows the unsatisfied-requests row that fires on the bunking board.
   * Omit where the caller does not know it (graph modals, Requests, Check
   * Bunking): the panel then reads the cabin in the scenario its marks are
   * judged on, or the live PB assignment without one.
   */
  assignedBunkCmId?: number | null
  /** That cabin's name, for the quick-stats bar; null for none. Goes with `assignedBunkCmId`. */
  assignedBunkName?: string | null
  /**
   * Active-view roster lookup. When provided alongside `assignedBunkCmId`,
   * the modal computes per-request satisfaction client-side from the active
   * view (live or scenario) instead of issuing the PB-backed
   * `useSatisfactionData` query. Callback returns the bunk cm_id for `cmId`
   * in the active view, or null if unassigned. Omit from session-agnostic
   * callers (graph modals, full-page camper view) to fall back to the live
   * PB query.
   */
  getBunkForPerson?: (cmId: number) => number | null
  /**
   * The CampMinder session id of the board the modal was opened from (owner
   * ruling 2026-09-23). A camper enrolled in more than one current summer
   * session shows every enrollment's chip in the quick-stats bar by
   * default, which wraps onto two lines — when the caller knows which board
   * session it opened from, the bar narrows to just that one. Omit from
   * callers with no single board session in view (the full-page camper
   * record, and any panel instance the owner didn't ask to change) to keep
   * today's full list.
   */
  openedFromSessionCmId?: number
  /**
   * The board-note section (board notes, 2026-09-25). Rendered FIRST in the
   * body, above Alerts; staying absent until a note exists is the section's
   * own job. Only the bunking board passes it.
   */
  notesSlot?: React.ReactNode
}

// Interface for current-year enrollment (one per attendee record)
interface CurrentEnrollment {
  sessionName: string
  sessionType: string
  sessionCmId: number
  parentId: number
  bunkName: string | null
  bunkCmId: number | null
  /** The session's `start_date` — a past year's age is read at it (ruling 2026-09-24). */
  startDate?: string
  /**
   * The as-typed string, when it disagrees with `bunkName` (Q9, owner ruling
   * 2026-09-22 late) — set only for a resolved TLI/SCIT, adult-program or
   * family-weekend row. Rendered as a hover tooltip, never inline.
   */
  bunkNameRecorded?: string
  attendeeStatus?: string
  /**
   * The Quest trip name (owner ruling 2026-09-23, Quest option A) — set only
   * for a Quest enrollment, from the raw bunk value `currentYearCabin`
   * itself always blanks (Quest never has a housing cabin). Read only by the
   * quick-stats bar, which shows it beside the chip with no Home icon;
   * journey rows keep reading `bunkName`/`bunkNameRecorded`, so they are
   * untouched by this field.
   */
  questTripName?: string
}

/**
 * True for a session type germane to BUNKING on the board's Siblings line 2
 * (owner ruling 2026-09-22, second visual pass): main, embedded, ag, quest,
 * tli, scit — everything except family and adult. Family weekends are "not
 * germane for bunking" and stay visible only on the full camper record
 * (`components/camper/SiblingsPanel.tsx`, which does NOT filter this way —
 * its line 2 lists every program).
 */
function isBoardGermaneSessionType(sessionType: string | null | undefined): boolean {
  return !isFamilySessionType(sessionType) && !isAdultSessionType(sessionType)
}

/** One program entry on a sibling row's line 2, after the board's germane filter. */
interface SiblingLine2Entry {
  key: string
  name: string
  sessionType: string
  bunkName?: string | null | undefined
}

/**
 * The programs a sibling row's line 2 may show, filtered to
 * `isBoardGermaneSessionType`. Returns `[]` for a sibling whose only
 * program(s) are family/adult (a family-camp-only preschooler, or a parent)
 * — the caller omits line 2 entirely rather than rendering an empty one.
 * The primary session's cabin (`sibling.bunkName`) travels with it only when
 * the primary itself is germane; `useSiblings` never looks up a cabin for a
 * family/adult primary session at all (kindred#2466), nor for a TLI/SCIT or
 * Quest one, whose "bunk" is a program group or a trip name (Q9).
 */
function siblingLine2Entries(sibling: SiblingWithEnrollment): SiblingLine2Entry[] {
  const entries: SiblingLine2Entry[] = []
  if (sibling.session && isBoardGermaneSessionType(sibling.session.session_type)) {
    entries.push({
      key: 'primary',
      name: sibling.session.name,
      sessionType: sibling.session.session_type,
      bunkName: sibling.bunkName,
    })
  }
  sibling.additionalSessions?.forEach((s, idx) => {
    if (isBoardGermaneSessionType(s.session_type)) {
      entries.push({ key: `additional-${String(idx)}`, name: s.name, sessionType: s.session_type })
    }
  })
  return entries
}

export default function CamperDetailsPanel({
  camperId,
  onClose,
  embedded = false,
  requestClose = false,
  bunkCampers,
  assignedBunkCmId,
  assignedBunkName,
  getBunkForPerson,
  openedFromSessionCmId,
  notesSlot,
}: CamperDetailsPanelProps) {
  const { search } = useLocation()
  // Internal close state enables slide-out animation before unmount.
  // handleClose sets this to true, which triggers the exit animation.
  // When the animation finishes, handleAnimationEnd calls the real onClose() to unmount.
  const [isClosing, setIsClosing] = useState(false)
  const animationPhase: AnimationPhase = requestClose || isClosing ? 'exiting' : 'entering'
  const currentYear = useYear()
  const queryClient = useQueryClient()

  // Collapsible section states
  const [expandedSections, setExpandedSections] = useState({
    requests: true,
    history: true,
    siblings: true,
    bunkRequestForm: true,
    doNotShareBunkWith: true,
    staffNotes: true,
  })

  const toggleSection = (section: keyof typeof expandedSections) => {
    setExpandedSections((prev) => ({ ...prev, [section]: !prev[section] }))
  }

  // Handle animation completion - call onClose when exit animation finishes
  const handleAnimationEnd = useCallback(
    (e: React.AnimationEvent) => {
      // Only respond to exit animations completing on the panel itself.
      // Check both animationPhase and animationName for safety,
      // but allow animationName to be empty (JSDOM/test environments).
      if (animationPhase === 'exiting') {
        const name = e.animationName || ''
        if (!name || name.includes('Out')) {
          onClose()
        }
      }
    },
    [animationPhase, onClose]
  )

  // Fetch camper details + all current-year enrollments
  const {
    data: camperData,
    isLoading: camperLoading,
    error: camperError,
    isLoadingError: camperFailed,
    isRefetchError: camperStale,
    refetch: refetchCamper,
  } = useQuery({
    queryKey: queryKeys.camperDetails(camperId, currentYear),
    queryFn: async () => {
      const personId = parseInt(camperId)
      const persons = await pb.collection('persons').getFullList({
        filter: `cm_id = ${personId} && year = ${currentYear}`,
      })

      if (persons.length === 0) throw new PersonNotFound()
      const person = persons[0] as PersonsResponse

      const sessionTypeFilter = buildSummerSessionTypeFilter()
      const attendees = await pb.collection('attendees').getFullList<AttendeesResponse>({
        filter: `person_id = ${personId} && year = ${currentYear} && retired_at = "" && (${sessionTypeFilter}) && session.${RUNNING_FILTER}`,
        expand: 'session',
      })

      const dummyAttendee = {
        id: '',
        person: person.id,
        person_id: personId,
        session: '',
        enrollment_date: new Date().toISOString(),
        status: 'none' as const,
        status_id: 1,
        year: currentYear,
        collectionId: '',
        collectionName: Collections.Attendees,
        created: new Date().toISOString(),
        updated: new Date().toISOString(),
      } as unknown as AttendeesResponse

      if (attendees.length === 0) {
        return {
          camper: toAppCamper(person, dummyAttendee),
          enrollments: [] as CurrentEnrollment[],
          attended: [] as CurrentEnrollment[],
          retiredAt: person.retired_at,
        }
      }

      // Sort enrolled first, then by session type priority
      attendees.sort((a, b) => {
        const aSession = (a.expand as { session?: ExpandedSession } | undefined)?.session
        const bSession = (b.expand as { session?: ExpandedSession } | undefined)?.session
        return sortEnrolledFirst(a.status, aSession?.session_type, b.status, bSession?.session_type)
      })

      // Build enrollments list from ALL attendee records
      const enrollments: CurrentEnrollment[] = []
      const primaryAttendee = attendees[0]
      let primarySession: ExpandedSession | null = null
      let primaryAssignment = null
      let primaryBunk: ExpandedBunk | null = null

      for (const att of attendees) {
        const expAtt = att.expand as { session?: ExpandedSession } | undefined
        const sess = expAtt?.session ?? null

        let bunkName: string | null = null
        let bunkCmId: number | null = null
        let assignment = null
        if (att.session) {
          const assignments = await pb.collection('bunk_assignments').getFullList({
            filter: `person = "${person.id}" && session = "${att.session}" && year = ${currentYear}`,
            expand: 'bunk',
          })
          assignment = assignments.length > 0 ? assignments[0] : null
          const expAssign = assignment?.expand as { bunk?: ExpandedBunk } | undefined
          bunkName = expAssign?.bunk?.name ?? null
          bunkCmId = expAssign?.bunk?.cm_id ?? null
        }

        enrollments.push({
          sessionName: sess?.name ?? 'Unknown',
          sessionType: sess?.session_type ?? '',
          sessionCmId: sess?.cm_id ?? 0,
          parentId: sess?.parent_id ?? 0,
          bunkName,
          bunkCmId,
          ...(sess?.start_date && { startDate: sess.start_date }),
          attendeeStatus: att.status,
        })

        // First attendee is primary (used for the main camper card)
        if (att === primaryAttendee) {
          primarySession = sess
          primaryAssignment = assignment
          const expAssign = primaryAssignment?.expand as { bunk?: ExpandedBunk } | undefined
          primaryBunk = expAssign?.bunk ?? null
        }
      }

      const camper = toAppCamper(
        person,
        primaryAttendee ?? dummyAttendee,
        primaryAssignment,
        primaryBunk as BunksResponse | null,
        primarySession as CampSessionsResponse | null
      )

      // AG is never shown as its own session — collapse Main+AG and relabel any
      // surviving AG enrollment to its parent main (spec §6.3).
      const collapsed = collapseAgEnrollments(enrollments)
      const agPairs = buildAgParentPairs(collapsed, currentYear)
      const parentByKey = await fetchParentMainSessions(agPairs)
      // One whose parent is not found stays AG, so its own name still shortens ("AG 2 (7-9)").
      const visibleEnrollments: CurrentEnrollment[] = collapsed.map((e) => {
        const parentName =
          e.sessionType === 'ag' ? parentByKey.get(`${currentYear}:${e.parentId}`)?.name : undefined
        return parentName ? { ...e, sessionName: parentName, sessionType: 'main' } : e
      })

      // PERSON-RETIRE (OD-08): the footer's CampMinder link becomes a label for a person CampMinder no longer returns.
      return {
        camper,
        enrollments: visibleEnrollments,
        attended: enrollments,
        retiredAt: person.retired_at,
      }
    },
  })

  const camper = camperData?.camper
  const retiredAt = camperData?.retiredAt

  // The one shared journey feed — the same rows and counts as the camper
  // record. Read here (ahead of its old position) so its registry-resolved
  // teen-cabin map is available to the current-year correction below.
  const journeyPersonCmId = camperId ? parseInt(camperId, 10) : null
  const {
    rows: historicalData,
    counts: journeyCounts,
    teenCabinsByWeekend,
    adultCabinsByWeekend,
    familyCabinsByWeekend,
  } = useCamperJourney(journeyPersonCmId, currentYear)
  // The Camp Journey section's rows — the camper record's own build, current
  // year included (kindred#2812). See `journeyRows` below.
  const {
    history: journeyHistory,
    isLoading: journeyLoading,
    error: journeyError,
    refreshFailed: journeyStale,
  } = useCamperJourneyWithCurrentYear(journeyPersonCmId, currentYear)

  // Q9 for CURRENT-year rows (owner ruling 2026-09-22, late): a TLI/SCIT
  // enrollment's cabin comes ONLY from the registry-resolved teen-cabin map —
  // never the raw CampMinder bunk (usually a program group, "SCIT A"/"TLI").
  // An adult-program row's cabin comes the same way from the attributed adult
  // map (kindred#2812), and a family weekend's from the household's cabin for
  // it (#2814). Quest never shows a cabin at all; its "bunk" is a trip name.
  // Applied here, over the raw fetch's `enrollments`, rather than baked into the queryFn
  // above — that query's key does not include `teenCabinsByWeekend`, so a
  // teen-cabin read that settles AFTER this query has already cached would
  // otherwise never get picked up.
  const allEnrollments: CurrentEnrollment[] = useMemo(() => {
    const raw = camperData?.enrollments ?? []
    return raw.map((e) => {
      const cabin = currentYearCabin(e.sessionType, currentYear, e.sessionCmId, e.bunkName, {
        teen: teenCabinsByWeekend,
        adult: adultCabinsByWeekend,
        family: familyCabinsByWeekend,
      })
      return {
        ...e,
        bunkName: cabin.bunkName ?? null,
        ...(cabin.bunkNameRecorded !== undefined
          ? { bunkNameRecorded: cabin.bunkNameRecorded }
          : {}),
        // Quest option A (owner ruling 2026-09-23): `e.bunkName` here is
        // still the RAW pre-correction value (the trip name, from the same
        // attendee/assignment fetch as `cabin` above) — `currentYearCabin`
        // always blanks it for Quest, so this is the only place the trip
        // name survives for the quick-stats bar to read.
        ...(isQuestSessionType(e.sessionType) && e.bunkName ? { questTripName: e.bunkName } : {}),
      }
    })
  }, [
    camperData?.enrollments,
    currentYear,
    teenCabinsByWeekend,
    adultCabinsByWeekend,
    familyCabinsByWeekend,
  ])
  // ── The cabin on screen ──────────────────────────────────────────────────
  // The marks are judged on one session's cabins, in a scenario or in CampMinder, and the cabin named above them has
  // to be from the same place. The board passes it; for any other caller it is read from the scenario, or is that
  // session's own in CampMinder.
  const {
    getSatisfiedRequestInfo,
    satisfactionBehind,
    sessionCmId: marksSessionCmId,
    scenarioId: marksScenarioId,
  } = useBunkRequestContext()
  // An all-gender enrollment is relabelled to its main session above, but keeps its own id beside its parent's. An
  // embedded session has a parent too, and its own board. A Quest or teen row never shows a cabin.
  const isOnBoard = (e: CurrentEnrollment): boolean =>
    isAtCampSessionType(e.sessionType) &&
    (e.sessionCmId === marksSessionCmId ||
      (e.sessionType !== 'embedded' && e.parentId === marksSessionCmId))
  // The camper's own rows for it, from before an all-gender one was folded into its main session: a cancelled main session has no
  // cabin, and the all-gender one they moved to has.
  const boardEnrollments = toDisplayList(
    filterEnrollmentsByStatus(
      (camperData?.attended ?? []).filter(isOnBoard),
      (e) => e.attendeeStatus
    )
  )
  const scenarioToRead = assignedBunkCmId === undefined ? (marksScenarioId ?? null) : null
  const scenarioCabins = useScenarioCabins(journeyPersonCmId, currentYear, scenarioToRead)
  // A camper of another session, opened from a request or the friend graph, is not in this scenario at all.
  const readsScenario = scenarioToRead !== null && boardEnrollments.length > 0
  // Also while Try again is asking: the line stays up, and the panel with it.
  const cabinUnread =
    readsScenario && scenarioCabins.data === undefined && scenarioCabins.errorUpdateCount > 0
  const readCabin = (
    readsScenario
      ? boardEnrollments.map((e) =>
          scenarioCabins.data?.find((cabin) => cabin.sessionCmId === e.sessionCmId)
        )
      : boardEnrollments
  ).find((cabin) => cabin?.bunkCmId != null)
  const cabinOnScreen = readsScenario ? (readCabin?.bunkName ?? null) : assignedBunkName
  // Show enrolled sessions only; if none enrolled, show best non-enrolled as fallback
  const currentEnrollments = toDisplayList(
    filterEnrollmentsByStatus(allEnrollments, (e) => e.attendeeStatus)
  ).map((e) =>
    cabinOnScreen !== undefined && isOnBoard(e) ? { ...e, bunkName: cabinOnScreen } : e
  )

  // Board modal ONLY (owner ruling 2026-09-23): a multi-summer-session
  // camper's quick-stats bar shows only the enrollment for the session the
  // modal was opened from — otherwise the chip row wraps onto two lines.
  // Falls back to the full list when the panel doesn't know which session
  // opened it, or when that session isn't among the camper's current
  // enrollments (both defensive — real data always matches). Used ONLY by
  // the quick-stats bar below; the cohort/section context still reads the
  // full `currentEnrollments`, and the journey rows read neither
  // (`useCamperJourneyWithCurrentYear`, kindred#2812).
  const openedEnrollments = currentEnrollments.filter(
    (e) => e.sessionCmId === openedFromSessionCmId
  )
  const quickStatsEnrollments =
    openedFromSessionCmId !== undefined && openedEnrollments.length > 0
      ? openedEnrollments
      : currentEnrollments

  // Owner ruling 2026-09-24: a past year's age is read at the board session
  // the modal was opened from; with none, at the earliest enrolled SUMMER
  // session start that year (utils/displayAge.ts). Ignored for the
  // current year and a coming one. An AG enrollment keeps the AG session's cm_id while the board it is
  // opened from is its parent main, so the age also matches on `parentId`
  // (owner decision on the PR #2818 review; the quick-stats filter above is
  // deliberately left as it is).
  const ageSessionStart =
    currentEnrollments.find(
      (e) =>
        openedFromSessionCmId !== undefined &&
        (e.sessionCmId === openedFromSessionCmId || e.parentId === openedFromSessionCmId)
    )?.startDate ??
    earliestSessionStart(
      filterEnrollmentsByStatus(allEnrollments, (e) => e.attendeeStatus).enrolled.map((e) => ({
        start_date: e.startDate,
        session_type: e.sessionType,
      }))
    )

  // Fetch person data for siblings query
  const {
    data: person,
    isLoadingError: personFailed,
    isRefetchError: personStale,
    refetch: refetchPerson,
  } = useQuery({
    queryKey: queryKeys.personForSiblings(camperId, currentYear),
    queryFn: async () => {
      const personId = parseInt(camperId)
      const persons = await pb.collection<PersonsResponse>('persons').getList(1, 1, {
        filter: `cm_id = ${personId} && year = ${currentYear}`,
      })
      return persons.items[0] ?? null
    },
    enabled: !!camperId,
  })

  // Fetch bunk requests
  const {
    data: bunkRequests = [],
    isLoadingError: requestsFailed,
    isRefetchError: requestsStale,
  } = useQuery<PanelBunkRequest[]>({
    queryKey: queryKeys.personBunkRequests(camper?.person_cm_id, currentYear),
    queryFn: async (): Promise<PanelBunkRequest[]> => {
      if (!camper?.person_cm_id) throw new Error('No camper person ID')

      // Panel surfaces only resolved rows. Pending (e.g. SAME_AGE
      // staff-review) and declined rows are shown via RequestReviewPanel.
      const filter = `requester_id = ${camper.person_cm_id} && year = ${currentYear} && status = "resolved" && ${NOT_MERGED_AWAY}`
      const requests = await pb.collection('bunk_requests').getFullList<BunkRequestsResponse>({
        filter,
        sort: '-is_first_requested,request_type',
      })

      const requestedPersonCmIds = new Set<number>()
      requests.forEach((req) => {
        if (req.requestee_id && req.requestee_id > 0) {
          requestedPersonCmIds.add(req.requestee_id)
        }
      })

      const personMap = new Map<number, PersonsResponse>()
      if (requestedPersonCmIds.size > 0) {
        const personFilter = Array.from(requestedPersonCmIds)
          .map((id) => `cm_id = ${id}`)
          .join(' || ')
        const persons = await pb.collection('persons').getFullList<PersonsResponse>({
          filter: `(${personFilter}) && year = ${currentYear}`,
        })
        persons.forEach((p) => personMap.set(p.cm_id, p))
      }

      return requests.map((req): PanelBunkRequest => {
        const person =
          req.requestee_id && req.requestee_id > 0 ? personMap.get(req.requestee_id) : undefined
        return {
          ...req,
          requestedPersonName: person
            ? `${person.first_name} ${person.last_name}`
            : // Use requested_person_name for unmatched requests (negative IDs or no match)
              req.requested_person_name
              ? `${req.requested_person_name} (unresolved)`
              : undefined,
          targetPerson: person ?? null,
          metadata: req.metadata ?? {},
        }
      })
    },
    enabled: !!camper?.person_cm_id,
  })

  // Siblings by the camper record's rule (owner ruling 2026-09-22): enrolled
  // only, every kid program including family camp and TLI/SCIT, no grade
  // filter, and no family-camp day group shown as a cabin.
  const {
    siblings,
    error: siblingsError,
    refreshFailed: siblingsStale,
    refetch: refetchSiblings,
  } = useSiblings(
    person?.household_id,
    camperId ? parseInt(camperId, 10) : null,
    currentYear,
    'child'
  )

  // Original parent-sourced bunk-request form text (CSV import, normalized
  // per-field). Re-uses the same hook the full-page camper detail does so the
  // sidebar reads the same source of truth via `requester.cm_id`.
  const {
    originalBunkData,
    isLoading: isLoadingOriginalBunkData,
    error: errorOriginalBunkData,
    refreshFailed: originalStale,
  } = useOriginalBunkData(camper?.person_cm_id, currentYear)

  const refreshFailed =
    camperStale ||
    personStale ||
    requestsStale ||
    siblingsStale ||
    originalStale ||
    journeyStale ||
    (readsScenario && scenarioCabins.isRefetchError)
  const retryFailedReads = useRetryFailedReads()

  // Trigger close - for embedded mode, call directly; for slide panel, start exit animation
  const handleClose = useCallback(() => {
    if (embedded) {
      onClose()
    } else {
      setIsClosing(true)
    }
  }, [embedded, onClose])

  // Dismiss overlay with Escape key (non-embedded mode only).
  //
  // NEEDS AN OVERLAY TOKEN (kindred#2237), and this was the worst of the
  // twelve. It used to install a capture-phase `document` listener that called
  // `stopPropagation()` UNCONDITIONALLY. That beat the one outer listener it
  // was written against, but a capture-phase stop at `document` halts the
  // event before the bubble phase begins -- so it also beat every overlay
  // stacked ABOVE it, all of which (`ui/Modal`, `ConfirmActionPopover`) listen
  // in the bubble phase and gate on `isTopOverlay` without stopping anything.
  // `AllCamperRequestsModal`, a `ui/Modal` THIS PANEL ITSELF OPENS, was the
  // concrete casualty: one Escape closed the panel out from under the dialog
  // and left the dialog open. Not an extra close -- the wrong one.
  //
  // `useOverlayEscape` keeps the capture phase (it must, to stay ahead of the
  // still-unconverted bubble-phase listeners beneath) but makes the stop
  // CONDITIONAL on being topmost, so an overlay above this panel now receives
  // the key it owns.
  useOverlayEscape(!embedded && !isClosing, handleClose)

  // Helper: get location from person's discrete address columns
  const location = person ? personLocation(person) : null

  /**
   * Short display name for an enrollment's session. Never `camper.expand.session`, which still has an
   * all-gender cabin's own name: an enrollment is named by its parent session.
   */
  const getEnrollmentShortName = (enrollment: CurrentEnrollment): string => {
    return (
      getSessionShortNameUtil({
        session_type: enrollment.sessionType,
        name: enrollment.sessionName,
        year: currentYear,
      }) ?? 'Unknown'
    )
  }

  /**
   * The Camp Journey section's rows: the camper record's OWN rows, current
   * year and prior years alike (owner rulings 2026-09-24, kindred#2812 —
   * "always show current year enrollment data across family/adult/camper
   * sidebars and full page"). This modal used to build this year from the
   * board's enrollment read above, which is summer-only by design (it feeds
   * the quick-stats bar), so a family weekend or a TLI/SCIT program this year
   * never reached the grid. `useCamperJourneyWithCurrentYear` runs the camper
   * record's build instead — every program, the same cabin rules, the same
   * status letters, "Unassigned" and "Now" — so the two can no longer differ.
   */
  const journeyRows = journeyRowsFromHistory(journeyHistory, currentYear)

  // Lock group context — used to compute friend-group alert and layout
  const { getCamperLockState, getCamperLockGroup, getGroupMembers, isActionBarVisible } =
    useLockGroupContext()
  const actionBarBottom = isActionBarVisible ? 'bottom-20' : 'bottom-0'

  // State for the manage-all-requests modal (opened from alert row click)
  const [isAllRequestsModalOpen, setIsAllRequestsModalOpen] = useState(false)

  // ── Satisfaction data ────────────────────────────────────────────────────
  // Two paths:
  //   1. Scenario-aware caller (BunkingBoardByArea) passes `getBunkForPerson`
  //      and `assignedBunkCmId` — we compute synchronously from the active
  //      view (live or draft), and /api/satisfaction decides where it answered.
  //   2. Session-agnostic callers (graph modals, full-page view) — read from
  //      BunkRequestProvider's /api/satisfaction response (no extra fetch).
  // Defined ABOVE the early-return paths to keep hook order stable.
  const hasClientView = getBunkForPerson != null

  // Derived request partitions — declared here so renderContent() (defined below)
  // and the embedded early-return both see them. Previously these were declared
  // after the embedded-mode return, causing a TDZ ReferenceError in that path.
  // Partition the PanelBunkRequest objects directly (they satisfy PartitionableRequest
  // and are what BunkRequestRow expects). pbToEnhanced is only used for the
  // satisfaction-computation hooks which accept EnhancedBunkRequest.
  const {
    parent: parentRows,
    staff: staffRows,
    age: ageRows,
  } = useMemo(() => partitionRequestsBySource(bunkRequests), [bunkRequests])

  // ── Build alert catalog from the SAME source CamperCard uses ───────────────
  // Placed before early returns so useMemo is called unconditionally (Rules of Hooks).
  // We pull `getSatisfiedRequestInfo` from BunkRequestProvider — the same fn
  // CamperCard calls — so the orange-triangle trigger on the board and the
  // yellow row in this sidebar are computed by one shared code path. Do NOT
  // reintroduce a parallel calculation here.
  const lockState = getCamperLockState(camper?.person_cm_id ?? 0)
  const lockGroup = getCamperLockGroup(camper?.person_cm_id ?? 0)
  const lockGroupSize = lockGroup ? getGroupMembers(lockGroup.id).length : 0
  // Default to self-only when caller doesn't pass a roster (graph modals,
  // embedded right-panel) — matches CamperCard's same fallback.
  const effectiveBunkCampers: BunkmateInfo[] =
    bunkCampers && bunkCampers.length > 0
      ? bunkCampers
      : camper
        ? [{ cmId: camper.person_cm_id, grade: camper.grade }]
        : []
  const bunkCampersKey = effectiveBunkCampers.map((c) => `${c.cmId}:${c.grade ?? ''}`).join(',')

  // Path 2 — read directly from BunkRequestProvider, no PB fetch.
  // Replaces the deleted useSatisfactionData call entirely. Backend rows
  // surface even when the camper is unassigned (`detail="Requester not
  // assigned"` for every row); honest rendering matches the API contract.
  const pbLookup = useMemo<(id: string) => SatisfactionEntry>(() => {
    if (!camper) return () => ({ satisfied: null, detail: null })
    const info = getSatisfiedRequestInfo(camper.person_cm_id)
    return buildSatisfactionLookup(info.per_request)
  }, [camper, getSatisfiedRequestInfo])

  // Path 1 — draft drag preview, synchronous from in-memory state.
  // Uses the TS predicate (evaluateRequest), guarded against drift from the
  // Python counterpart by the shared-fixture parity tests. A placed camper's row
  // takes the server's answer once it is in, so the pill, the alert above it and
  // the board's red mark are one answer; the client's stands in until then, and
  // again after a move, while the server's is still the old cabin's.
  //
  // We deliberately do NOT early-return when `assignedBunkCmId == null`. The
  // unassigned-requester case is handled inside `evaluateRequest` (returns
  // `status='unknown'` → no pill), which matches the drag-preview UX intent.
  // Falling through to `pbLookup` here would render persisted red "Requester
  // not assigned" pills during an active drag — see `evaluateRequest`'s
  // JSDoc on the 4-state SatisfactionStatus.
  //
  // A request filed for the camper's other session gets no mark: this board does not hold that session's cabins, and
  // the server answers only for its own. Its all-gender sessions are on it, and an all-gender one without a stored main
  // session (the board finds those by name) is judged here. A session the read does not have was cancelled: no mark.
  const { data: yearSessions } = useQuery({
    ...boardYearSessionsQuery(currentYear),
    enabled: hasClientView && bunkRequests.some((r) => r.session_id !== openedFromSessionCmId),
  })
  const clientLookup = useMemo<((id: string) => SatisfactionEntry) | null>(() => {
    if (!hasClientView || !camper) return null
    const requesterBunkmates = effectiveBunkCampers.filter((c) => c.cmId !== camper.person_cm_id)
    const adapted = new Map<string, SatisfactionEntry>()
    for (const req of bunkRequests) {
      const its = yearSessions?.find((s) => s.cm_id === req.session_id)
      const board = { cm_id: openedFromSessionCmId ?? req.session_id }
      if (yearSessions && !its && req.session_id !== board.cm_id) continue
      const noParent = its && isAgSession(its) && agParentCmId(its) === undefined
      if (its && its.cm_id !== board.cm_id && !isAgChildOf(its, board) && !noParent) continue
      const targetBunkCmId =
        req.requestee_id && req.requestee_id > 0
          ? (getBunkForPerson?.(req.requestee_id) ?? null)
          : null
      const result = evaluateRequest({
        request: pbToEnhanced(req),
        requesterBunkCmId: assignedBunkCmId ?? null,
        requesterBunkmates,
        targetBunkCmId,
        requesterGrade: camper.grade,
      })
      // Adapt SatisfactionStatus → {satisfied, detail}.
      let satisfied: boolean | null
      if (result.status === 'satisfied') satisfied = true
      else if (result.status === 'not_satisfied') satisfied = false
      else satisfied = null // 'unknown' / 'checking'
      const served = pbLookup(req.id)
      const serverDiffers =
        !satisfactionBehind &&
        assignedBunkCmId != null &&
        served.satisfied != null &&
        served.satisfied !== satisfied
      adapted.set(req.id, serverDiffers ? served : { satisfied, detail: result.detail ?? null })
    }
    return (id: string) => adapted.get(id) ?? { satisfied: null, detail: null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasClientView,
    assignedBunkCmId,
    bunkCampersKey,
    bunkRequests,
    camper?.person_cm_id,
    camper?.grade,
    getBunkForPerson,
    pbLookup,
    satisfactionBehind,
    yearSessions,
    openedFromSessionCmId,
  ])

  const getRequestSatisfaction = clientLookup ?? pbLookup

  // Prefer scenario-aware assignment from the parent (e.g. BunkingBoardByArea
  // passes the active scenario's bunk), where null means unassigned in that
  // scenario, then the one read for the session the marks are of. A camper of
  // another session gets their live PB assignment.
  const readBunkCmId =
    boardEnrollments.length > 0
      ? (readCabin?.bunkCmId ?? null)
      : (camper?.assigned_bunk_cm_id ?? null)
  const effectiveAssignedBunkCmId = assignedBunkCmId === undefined ? readBunkCmId : assignedBunkCmId

  // Compute satisfaction info once — both bucketByRequestId and camperAlerts consume it.
  const satInfo = useMemo(
    () => getSatisfiedRequestInfo(camper?.person_cm_id ?? 0),
    [camper?.person_cm_id, getSatisfiedRequestInfo]
  )

  // Per-row bucket lookup so age-pref P/S badges read the centralized
  // classification (CamperSatisfaction.per_request[i].bucket) instead of
  // re-deriving from raw source_field/source — same pattern as
  // BunkingStatusPanel (#1159).
  const bucketByRequestId = useMemo(
    () => new Map<string, RequestBucket>(satInfo.per_request.map((p) => [p.request_id, p.bucket])),
    [satInfo]
  )

  const camperAlerts = useMemo(
    () =>
      buildCamperAlerts({
        assignedBunkCmId: effectiveAssignedBunkCmId,
        requestInfo: satInfo,
        lockState,
        lockGroupSize,
      }),
    [effectiveAssignedBunkCmId, satInfo, lockState, lockGroupSize]
  )

  // Loading state
  if (camperLoading || (readsScenario && scenarioCabins.isLoading && !cabinUnread)) {
    return embedded ? (
      <LoadingBlock />
    ) : (
      <SlideOverFrame
        layout="center"
        entering={animationPhase === 'entering'}
        bottomClassName={actionBarBottom}
        onClose={handleClose}
        onAnimationEnd={handleAnimationEnd}
      >
        <LoadingBlock />
      </SlideOverFrame>
    )
  }

  // The reads behind the panel usually fail together, so one press brings all of them back.
  const retryPanel = () => {
    void refetchCamper()
    if (personFailed) void refetchPerson()
    if (siblingsError) void refetchSiblings()
    if (journeyError) {
      const personCmId = journeyPersonCmId ?? 0
      void queryClient.refetchQueries({
        queryKey: queryKeys.camperJourney(personCmId, currentYear),
      })
      void queryClient.refetchQueries({
        queryKey: queryKeys.enrolledCampers(personCmId, currentYear),
      })
    }
  }

  // Not found, or not read
  if (!camper) {
    const note =
      camperFailed && !(camperError instanceof PersonNotFound) ? (
        <LoadError frame={embedded} label="camper" error={camperError} onRetry={retryPanel} />
      ) : (
        <EmptyPanel frame={embedded} title="Camper not found" />
      )
    return embedded ? (
      <div className="m-4">{note}</div>
    ) : (
      <SlideOverFrame
        layout="padded"
        entering={animationPhase === 'entering'}
        bottomClassName={actionBarBottom}
        onClose={handleClose}
        onAnimationEnd={handleAnimationEnd}
      >
        {note}
      </SlideOverFrame>
    )
  }

  // Status indicator for single-enrollment display (computed once, used in JSX)
  const singleEnrollment = currentEnrollments.length === 1 ? currentEnrollments[0] : undefined
  const singleIndicator = singleEnrollment
    ? getStatusIndicator(singleEnrollment.attendeeStatus)
    : null

  // Q9 (owner, 2026-09-22 late): the single-enrollment quick-stat reads the
  // SAME corrected bunkName every other surface does — never `camper`'s raw
  // `expand.assigned_bunk` directly, which bypasses the teen/quest rule
  // (`camper` is built from the same attendee/assignment fetch as
  // `allEnrollments`, but is not itself run through the correction).
  const quickStatsBunkName = singleEnrollment
    ? singleEnrollment.bunkName
    : camper.expand?.assigned_bunk?.name

  // Q11 (owner, 2026-09-22 late): the board's quick-stats line shows the
  // SUMMERS part only ("5 summers"), and nothing when summers is 0 — the
  // whole line wrapped in this narrow bar, and family/adult weekends are not
  // germane to bunking. The full camper record keeps every part. Same
  // builder, weekends zeroed, so the pluralisation lives in one place.
  const summersLabel = journeyCountLabel({
    ...EMPTY_JOURNEY_COUNTS,
    summers: journeyCounts.summers,
  })

  // With no city, no summers and no session this year there is no strip, and the sections keep
  // themselves off the head.
  const hasQuickStats = Boolean(location) || summersLabel !== '' || currentEnrollments.length > 0

  // Render the panel content
  const renderContent = () => (
    <div className={embedded ? 'space-y-3' : 'flex-1 space-y-4 overflow-auto'}>
      {refreshFailed && <FailedLine onRetry={retryFailedReads} className="px-4 pt-3" />}
      {cabinUnread && (
        <FailedLine onRetry={retryFailedReads} className="px-4 pt-3">
          Couldn&apos;t load the scenario&apos;s cabin.
        </FailedLine>
      )}
      {/* Quick Stats Bar */}
      {hasQuickStats && (
        <PanelFactStrip testId="quick-stats-bar">
          {location && <PanelFact icon={MapPin}>{location}</PanelFact>}
          {summersLabel.length > 0 && <PanelFact icon={TreePine}>{summersLabel}</PanelFact>}
          {currentEnrollments.length > 1 ? (
            quickStatsEnrollments.map((enrollment) => {
              const indicator = getStatusIndicator(enrollment.attendeeStatus)
              return (
                <PanelFact key={enrollment.sessionCmId} icon={Calendar}>
                  {getEnrollmentShortName(enrollment)}
                  {indicator ? (
                    <Chip shape="mark" tone={indicator.tone} className="ml-1.5">
                      {indicator.letter}
                    </Chip>
                  ) : enrollment.bunkName ? (
                    <>
                      {' '}
                      <Home className="text-forest-300 inline h-3 w-3" /> {enrollment.bunkName}
                    </>
                  ) : isQuestSessionType(enrollment.sessionType) && enrollment.questTripName ? (
                    // Quest option A (owner ruling 2026-09-23): the trip
                    // name reads as the Quest's group, not a cabin — no
                    // Home icon, own <span> so it never merges with the
                    // session-name text node above.
                    <span> · {enrollment.questTripName}</span>
                  ) : isAtCampSessionType(enrollment.sessionType) &&
                    !(cabinUnread && isOnBoard(enrollment)) ? (
                    // I1 (review, kindred#2753): "(unassigned)" is a
                    // bunkable (main/embedded/ag) fallback only, the same
                    // rule `currentYearRows` applies above — a Quest
                    // enrollment's bunkName is blanked by design (Q9), not
                    // unplaced, so it shows nothing here instead of a false
                    // amber "(unassigned)".
                    <span className="text-amber-300"> (unassigned)</span>
                  ) : null}
                </PanelFact>
              )
            })
          ) : singleEnrollment && singleIndicator ? (
            <PanelFact icon={Calendar}>
              {getEnrollmentShortName(singleEnrollment)}
              <Chip shape="mark" tone={singleIndicator.tone} className="ml-1.5">
                {singleIndicator.letter}
              </Chip>
            </PanelFact>
          ) : (
            <>
              {quickStatsBunkName && <PanelFact icon={Home}>{quickStatsBunkName}</PanelFact>}
              {singleEnrollment && (
                <PanelFact icon={Calendar}>
                  {getEnrollmentShortName(singleEnrollment)}
                  {/* Quest option A (owner ruling 2026-09-23): a camper with
                    a SINGLE current enrollment that is a Quest trip reads
                    its trip name here, beside the session chip, no Home
                    icon — the single-enrollment mirror of the
                    multi-enrollment branch above. */}
                  {isQuestSessionType(singleEnrollment.sessionType) &&
                    singleEnrollment.questTripName && (
                      <span> · {singleEnrollment.questTripName}</span>
                    )}
                </PanelFact>
              )}
            </>
          )}
        </PanelFactStrip>
      )}

      <div className={hasQuickStats ? 'space-y-3 px-4' : 'space-y-3 px-4 pt-4'}>
        {notesSlot}

        {/* ── Alerts (mirrored from bunking-board camper card) ────────────── */}
        {camperAlerts.length > 0 && (
          <CamperAlertSection
            alerts={camperAlerts}
            onRequestAlertClick={() => setIsAllRequestsModalOpen(true)}
          />
        )}

        {/* AllCamperRequestsModal — opened from request-related alert rows */}
        <AllCamperRequestsModal
          isOpen={isAllRequestsModalOpen}
          onClose={() => setIsAllRequestsModalOpen(false)}
          requesterCmId={camper.person_cm_id}
          requesterName={camper.name}
          year={currentYear}
          currentRequestId={null}
        />

        {/* Cohort Rows: "Also from [X]: N campers" — school/congregation/city */}
        {camper.person_cm_id && camper.session_cm_id > 0 && (
          <CamperCohortsSection
            personCmId={camper.person_cm_id}
            sessionCmId={camper.session_cm_id}
            year={currentYear}
            selfDisplayName={calledName(camper) || 'this camper'}
            hasMultipleEnrollments={currentEnrollments.length > 1}
            scenarioId={scenarioIdForSession(
              marksScenarioId ? { id: marksScenarioId, session_cm_id: marksSessionCmId } : null,
              camper.session_cm_id,
              agParentCmId(camper.expand?.session)
            )}
          />
        )}

        {requestsFailed && (
          <FailedLine onRetry={retryFailedReads} className="px-3 py-2">
            Couldn&apos;t load bunk requests.
          </FailedLine>
        )}

        {/* Bunking Preferences - Compact view (R3: Parent → Staff → Age partition) */}
        {bunkRequests.length > 0 && (
          <section>
            <DisclosureButton
              variant="accent"
              open={expandedSections.requests}
              onToggle={() => toggleSection('requests')}
              title="Bunking Preferences"
              icon={Heart}
              note={bunkRequests.length}
              toneClass={DISCLOSURE_TONE.forest}
            />
            {expandedSections.requests &&
              (parentRows.length > 0 || staffRows.length > 0 || ageRows.length > 0) && (
                <div className="mt-2 space-y-1">
                  {/* Parent ↑ │ ⬇ Staff divider between the two peer groups, plus a
                      quieter "Age preference" divider above the age tail section. */}
                  {parentRows.map((req) => {
                    const sat = getRequestSatisfaction(req.id)
                    return (
                      <BunkRequestRow
                        key={req.id}
                        request={req}
                        targetPerson={req.targetPerson ?? null}
                        showSatisfaction={isConfirmedRequest(req)}
                        satisfied={sat.satisfied}
                        detail={sat.detail}
                        badge={
                          <FirstPickBadge isFirstRequested={req.is_first_requested ?? false} />
                        }
                      />
                    )
                  })}

                  {parentRows.length > 0 && staffRows.length > 0 && <ParentStaffDivider />}
                  {staffRows.map((req) => {
                    const sat = getRequestSatisfaction(req.id)
                    return (
                      <BunkRequestRow
                        key={req.id}
                        request={req}
                        targetPerson={req.targetPerson ?? null}
                        showSatisfaction={isConfirmedRequest(req)}
                        satisfied={sat.satisfied}
                        detail={sat.detail}
                      />
                    )
                  })}

                  {ageRows.length > 0 && (parentRows.length > 0 || staffRows.length > 0) && (
                    <AgePreferenceDivider />
                  )}
                  {ageRows.map((req) => {
                    const sat = getRequestSatisfaction(req.id)
                    const { isMaterialAgePref, isStaffBadge } = resolveBadgeBucket(
                      bucketByRequestId.get(req.id),
                      req
                    )
                    return (
                      <BunkRequestRow
                        key={req.id}
                        request={req}
                        showSatisfaction={true}
                        satisfied={sat.satisfied}
                        detail={sat.detail}
                        isMaterialAgePreference={isMaterialAgePref}
                        staffAgeBadge={isStaffBadge}
                      />
                    )
                  })}
                </div>
              )}
          </section>
        )}

        {/* Camp Journey Timeline - Compact */}
        <CampJourneySection
          rows={journeyRows}
          isLoading={journeyLoading}
          error={journeyError}
          note={camper.years_at_camp ?? historicalData.length + 1}
          open={expandedSections.history}
          onToggle={() => toggleSection('history')}
        />

        {/* Siblings, found through the household on the person's own record */}
        {(siblingsError !== null || personFailed) && (
          <FailedLine onRetry={retryFailedReads} className="px-3 py-2">
            Couldn&apos;t load siblings.
          </FailedLine>
        )}
        {siblings.length > 0 && (
          <section>
            <DisclosureButton
              variant="accent"
              open={expandedSections.siblings}
              onToggle={() => toggleSection('siblings')}
              title="Siblings"
              icon={Users}
              note={siblings.length}
              toneClass={DISCLOSURE_TONE.pink}
            />
            {expandedSections.siblings && (
              <div className="mt-2 space-y-2">
                {siblings.map((sibling) => (
                  <Link
                    key={sibling.id}
                    to={keepSeason(`/camper/${sibling.cm_id}`, search)}
                    onClick={handleClose}
                    className="bg-muted/30 hover:bg-muted/50 hover:border-border group flex items-center gap-2.5 rounded-xl border border-transparent p-2.5 transition-all"
                  >
                    <InitialTile size="siblingSm" toneClass={getAvatarColor(sibling.gender)}>
                      {getInitial(sibling.first_name)}
                    </InitialTile>
                    <div className="min-w-0 flex-1">
                      <div className="text-foreground group-hover:text-forest-700 dark:group-hover:text-forest-300 flex items-center gap-1.5 truncate text-sm font-medium">
                        <span>{calledFullName(sibling)}</span>
                        <StatusBadge status={sibling.attendeeStatus} />
                      </div>
                      <div className="text-muted-foreground mt-0.5 flex items-center gap-2 text-[10px]">
                        <span>
                          {ageText(sibling, currentYear, sibling.earliestSessionStart, formatAge)}
                        </span>
                        {/* The grade in the short style, as in the camper
                            record's sibling rows; none without a grade name
                            (kindred#2779). */}
                        {formatGradeName(sibling.grade_name, 'short') && (
                          <>
                            <span>•</span>
                            <span>{formatGradeName(sibling.grade_name, 'short')}</span>
                          </>
                        )}
                      </div>
                      {/* Owner ruling 2026-09-22 (mockup option "D", refined
                          in the second visual pass): every SUMMER OR TEEN
                          program the sibling is in, each session's cabin
                          right after it — mirrors the camper record's
                          SiblingsPanel line 2 (`camper/SiblingsPanel.tsx`) at
                          the board's smaller sizes. Family and adult
                          programs are filtered out here (they are "not
                          germane for bunking") and stay visible only on the
                          full camper record, which does not filter. A
                          sibling with no summer/teen program at all omits
                          line 2 entirely rather than rendering an empty one. */}
                      {/* `min-w-0 truncate` on every text segment (M4,
                          review): `text-overflow` does nothing on this row
                          itself since it's `display:flex` — an overlong line
                          needs the actual text-bearing elements to be able to
                          shrink and ellipsize. Icons and the `|` separators
                          stay `flex-shrink-0` — only names should ever give
                          up their space. */}
                      {(() => {
                        const entries = siblingLine2Entries(sibling)
                        if (entries.length === 0) return null
                        return (
                          <div className="text-muted-foreground mt-0.5 flex min-w-0 items-center gap-1 overflow-hidden text-[10px] whitespace-nowrap">
                            {entries.map((entry, idx) => (
                              <Fragment key={entry.key}>
                                {/* Owner ruling 2026-09-22 ("P3"): a
                                    transition between two DIFFERENT programs
                                    gets a vertical bar, never a dot -- a dot
                                    left a cabin's owning program ambiguous
                                    once a row could carry more than one. */}
                                {idx > 0 && (
                                  <span className="text-border mx-1 flex-shrink-0">|</span>
                                )}
                                <Calendar className="h-2.5 w-2.5 flex-shrink-0" />
                                <span className="min-w-0 truncate">
                                  {sessionName(entry.name, 'short', currentYear)}
                                </span>
                                {entry.bunkName && (
                                  <>
                                    {/* No separator here: the cabin belongs
                                        to THIS session, not a new program. */}
                                    <Home className="h-2.5 w-2.5 flex-shrink-0" />
                                    <span className="min-w-0 truncate">{entry.bunkName}</span>
                                  </>
                                )}
                              </Fragment>
                            ))}
                          </div>
                        )
                      })()}
                    </div>
                    <ChevronRight className="text-muted-foreground group-hover:text-forest-600 h-4 w-4 flex-shrink-0 transition-colors" />
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Parent-input loading / error status row — gates the three blocks
            below so users can tell "still fetching" / "fetch failed" apart
            from "no parent input on file" (which silently shows nothing). */}
        {isLoadingOriginalBunkData && (
          <StateLine loading as="div" className="px-3 py-2" testId="original-bunk-data-loading">
            Loading parent input…
          </StateLine>
        )}
        {errorOriginalBunkData && !isLoadingOriginalBunkData && (
          <div role="alert" data-testid="original-bunk-data-error">
            <FailedLine onRetry={retryFailedReads} className="px-3 py-2">
              Couldn&apos;t load parent input.
            </FailedLine>
          </div>
        )}

        {/* Bunk Request Form — parent-sourced form input, expanded by default (quick-ref).
            Shows the share_bunk_with field only; full 5-field CSV is
            available on the manage-requests modal, the requests row expansion,
            and the full-page bunk-csv view. */}
        {originalBunkData?.share_bunk_with?.trim() && (
          <section>
            <DisclosureButton
              variant="accent"
              open={expandedSections.bunkRequestForm}
              onToggle={() => toggleSection('bunkRequestForm')}
              title="Bunk Request Form"
              icon={MessageSquareQuote}
              toneClass={DISCLOSURE_TONE.amber}
            />
            {expandedSections.bunkRequestForm && (
              <div className="mt-2 pl-1">
                <blockquote className="text-foreground rounded-r-lg border-l-2 border-amber-300 bg-amber-50/60 px-3 py-2 text-sm whitespace-pre-wrap italic dark:border-amber-500/60 dark:bg-amber-900/20">
                  {originalBunkData.share_bunk_with}
                </blockquote>
              </div>
            )}
          </section>
        )}

        {/* Do NOT Share Bunk With — parent-sourced negative preference, expanded by default. */}
        {originalBunkData?.do_not_share_bunk_with?.trim() && (
          <section>
            <DisclosureButton
              variant="accent"
              open={expandedSections.doNotShareBunkWith}
              onToggle={() => toggleSection('doNotShareBunkWith')}
              title="Do NOT Share Bunk With"
              icon={MessageSquareQuote}
              toneClass={DISCLOSURE_TONE.amber}
            />
            {expandedSections.doNotShareBunkWith && (
              <div className="mt-2 pl-1">
                <blockquote className="text-foreground rounded-r-lg border-l-2 border-amber-300 bg-amber-50/60 px-3 py-2 text-sm whitespace-pre-wrap italic dark:border-amber-500/60 dark:bg-amber-900/20">
                  {originalBunkData.do_not_share_bunk_with}
                </blockquote>
              </div>
            )}
          </section>
        )}

        {/* Staff Notes — combines internal_bunk_notes + bunking_notes_notes,
            expanded by default. Each present text renders as its own stacked
            blockquote inside the same section. */}
        {(() => {
          const hasInternalNotes = (originalBunkData?.internal_bunk_notes?.trim() ?? '') !== ''
          const hasBunkingNotes = (originalBunkData?.bunking_notes_notes?.trim() ?? '') !== ''
          if (!hasInternalNotes && !hasBunkingNotes) return null
          return (
            <section>
              <DisclosureButton
                variant="accent"
                open={expandedSections.staffNotes}
                onToggle={() => toggleSection('staffNotes')}
                title="Staff Notes"
                icon={MessageSquareQuote}
                toneClass={DISCLOSURE_TONE.amber}
              />
              {expandedSections.staffNotes && (
                <div className="mt-2 space-y-2 pl-1">
                  {hasInternalNotes && (
                    <blockquote className="text-foreground rounded-r-lg border-l-2 border-amber-300 bg-amber-50/60 px-3 py-2 text-sm whitespace-pre-wrap italic dark:border-amber-500/60 dark:bg-amber-900/20">
                      {originalBunkData?.internal_bunk_notes}
                    </blockquote>
                  )}
                  {hasBunkingNotes && (
                    <blockquote className="text-foreground rounded-r-lg border-l-2 border-amber-300 bg-amber-50/60 px-3 py-2 text-sm whitespace-pre-wrap italic dark:border-amber-500/60 dark:bg-amber-900/20">
                      {originalBunkData?.bunking_notes_notes}
                    </blockquote>
                  )}
                </div>
              )}
            </section>
          )
        })()}
      </div>
    </div>
  )

  // Render footer
  const renderFooter = () => (
    <PersonPanelFooter
      recordUrl={keepSeason(`/camper/${camper.person_cm_id}`, search)}
      personCmId={camper.person_cm_id}
      year={currentYear}
      retiredAt={retiredAt}
      embedded={embedded}
      onClose={handleClose}
    />
  )

  // Both headers' "5th @ school" line (kindred#2779): the SHORT style — owner
  // ruling 2026-09-23, so a long school name has room — and the school alone
  // when there is no grade.
  const gradeAndSchool = [formatGradeName(camper.grade_name, 'short'), camper.school]
    .filter(Boolean)
    .join(' @ ')

  // Embedded mode
  if (embedded) {
    return (
      <div className="bg-card shadow-lodge-lg flex h-full flex-col overflow-hidden rounded-2xl">
        {/* Compact Header */}
        <PanelHeadFrame variant="embedded">
          <div className="flex items-start gap-3">
            <InitialTile size="panelHead" toneClass={getAvatarColor(camper.gender)}>
              {getInitial(camper.first_name)}
            </InitialTile>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-lg font-bold">
                    <PersonPanelName
                      first={camper.first_name}
                      preferred={camper.preferred_name}
                      last={camper.last_name}
                    />
                  </h2>
                  <StatusBadge status={camper.attendee_status} />
                </div>
                <button
                  onClick={handleClose}
                  aria-label="Close panel"
                  className={`${KIT_GLYPH_BTN_ON_GREEN} -mr-1`}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="text-forest-100 mt-1 flex items-center gap-2 text-xs">
                <PanelFacts
                  facts={[
                    formatGenderShort(camper.gender),
                    camper.pronouns ?? '',
                    ageText(camper, currentYear, ageSessionStart, formatAge),
                  ]}
                />
                <Chip
                  shape="pill"
                  tone={
                    camper.gender === 'M'
                      ? 'sky-on-dark'
                      : camper.gender === 'F'
                        ? 'pink-on-dark'
                        : 'purple-on-dark'
                  }
                  className="ml-1"
                >
                  {getGenderIdentityDisplay(camper)}
                </Chip>
              </div>
              <div className="text-forest-100 mt-0.5 flex items-center gap-2 text-xs">
                <span>{gradeAndSchool}</span>
              </div>
            </div>
          </div>
        </PanelHeadFrame>

        <div className="flex-1 overflow-y-auto">{renderContent()}</div>
        {renderFooter()}
      </div>
    )
  }

  // Slide-in panel with semi-transparent backdrop for click-outside close
  // Uses CSS animations instead of transitions for React Compiler compatibility
  return (
    <SlideOverFrame
      layout="content"
      entering={animationPhase === 'entering'}
      bottomClassName={actionBarBottom}
      onClose={handleClose}
      onAnimationEnd={handleAnimationEnd}
    >
      <div className="flex h-full flex-col">
        <PersonPanelHead
          first={camper.first_name}
          preferred={camper.preferred_name}
          last={camper.last_name}
          gender={camper.gender}
          badge={<StatusBadge status={camper.attendee_status} />}
          facts={[
            camper.gender === 'M' ? 'Male' : camper.gender === 'F' ? 'Female' : 'Non-Binary',
            camper.pronouns ?? '',
            ageText(camper, currentYear, ageSessionStart, formatAge),
          ]}
          genderIdentity={getGenderIdentityDisplay(camper)}
          onClose={handleClose}
        >
          <div className="text-forest-100 mt-0.5 flex items-center gap-2 text-sm">
            <span>{gradeAndSchool}</span>
          </div>
        </PersonPanelHead>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto">{renderContent()}</div>

        {/* Footer */}
        {renderFooter()}
      </div>
    </SlideOverFrame>
  )
}
