/**
 * CamperDetail - Container component for camper detail page
 *
 * This component orchestrates data fetching through hooks and
 * delegates rendering to extracted UI components.
 */
import { useEffect, useMemo } from 'react'
import { useLocation, useParams, useSearchParams } from 'react-router'
import { keepSeason } from '../utils/programUrls'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Calendar } from 'lucide-react'
import { pb } from '../lib/pocketbase'
import { useYear } from '../hooks/useCurrentYear'
import { usePermissions } from '../hooks/usePermissions'
import { Permission } from '../constants/permissions'
import { personLocation } from '../utils/addressUtils'
import { firstFilled } from '../utils/firstFilled'
import { getSessionShortName } from '../utils/sessionDisplay'
import { agParentCmId } from '../utils/sessionScenario'
import { earliestSessionStart } from '../utils/displayAge'
import { isSummerCampSession, isAdultOnlySessionType } from '../utils/sessionTypePredicates'
import { useSessionSatisfaction } from '../hooks/useSessionSatisfaction'
import type { PersonsResponse } from '../types/pocketbase-types'

// Import extracted hooks
import {
  useCamperEnrollment,
  useCamperHistory,
  useSiblings,
  useOriginalBunkData,
  useAllBunkRequests,
} from '../hooks/camper'
import type { EnhancedBunkRequest } from '../hooks/camper/useAllBunkRequests'
import { emptyCamperSatisfaction, type SatisfactionEntry } from '../types/satisfaction'
import { buildSatisfactionLookup } from '../utils/satisfactionLookup'
import { queryKeys } from '../utils/queryKeys'
import { calledName } from '../utils/nickname'
import { isRetired } from '../utils/retired'
import { RecordCardHead } from '../kit/RecordHero'
import { RetiredMark } from '../kit/RetiredMark'

// Import extracted UI components
import {
  HeroHeader,
  IdentityPanel,
  BunkingStatusPanel,
  ParsedRequestsPanel,
  RawDataPanel,
  CampJourneyTimeline,
  SiblingsPanel,
} from './camper'
import type { Camper } from '../types/app-types'
import type {
  HistoricalRecord,
  JourneyCounts,
  OriginalBunkData,
  SiblingWithEnrollment,
} from '../hooks/camper/types'
import { ErrorPanel, LoadingBlock } from '../kit/States'
import { FailedLine } from '../kit/QueryGuard'
import { useRetryFailedReads } from '../hooks/useRetryFailedReads'
import { KIT_BTN } from '../kit/tokens'
import { Card } from '../kit/CardSurface'

/**
 * Format pronouns display - use actual pronouns fields from V2 schema
 */
function formatPronouns(camper: {
  gender_pronoun_write_in?: string
  gender_pronoun_name?: string
}): string {
  // Written-in first, then picked; "No Preference" instead of falling back to assumed pronouns
  return firstFilled(camper.gender_pronoun_write_in, camper.gender_pronoun_name) ?? 'No Preference'
}

interface CamperDetailBodyProps {
  camper: Camper
  enrolledCampers: Camper[]
  currentYear: number
  /**
   * The app's real global year (`useYear()`), independent of `currentYear`
   * above — which, since kindred#2329, can instead be an explicit
   * `?year=` from a journey-year link. Only the historical-data banner
   * needs this: it must fire whenever a requested year differs from what
   * the app currently considers "now", even though `camper`'s own fetched
   * `session.year` always equals `currentYear` by construction (that's the
   * exact-match filter every enrollment query uses).
   */
  appCurrentYear: number
  person: PersonsResponse | null | undefined
  allBunkRequests: EnhancedBunkRequest[]
  onlyForCancelled: boolean
  requestsLoading: boolean
  /** The read failed and there are no rows to show in its place. */
  requestsFailed: boolean
  /** Asks again for every read on the page that failed. */
  onRetryFailedReads: () => void
  originalBunkData: OriginalBunkData | null | undefined
  /** The read failed and there is nothing to show in its place. */
  originalBunkDataFailed: boolean
  siblings: SiblingWithEnrollment[]
  siblingsLoading: boolean
  siblingsError: Error | null
  onRetrySiblings: () => void
  camperHistory: HistoricalRecord[]
  journeyCounts: JourneyCounts
  journeyLoading: boolean
  journeyError: Error | null
  canManageBunking: boolean
  isAdmin: boolean
  /** True when every current-year enrollment is an adult program — the camper-only parts do not apply */
  isAdultProgram: boolean
}

/**
 * Renders the full camper detail UI.
 */
function CamperDetailBody({
  camper,
  enrolledCampers,
  currentYear,
  appCurrentYear,
  person,
  allBunkRequests,
  onlyForCancelled,
  requestsLoading,
  requestsFailed,
  onRetryFailedReads,
  originalBunkData,
  originalBunkDataFailed,
  siblings,
  siblingsLoading,
  siblingsError,
  onRetrySiblings,
  camperHistory,
  journeyCounts,
  journeyLoading,
  journeyError,
  canManageBunking,
  isAdmin,
  isAdultProgram,
}: CamperDetailBodyProps) {
  // Teens aren't bunked and never enter request processing, and family camp
  // never enters the summer cabin-assignment workflow either (#2149) —
  // assigned_bunk_cm_id is intentionally left undefined for family attendees
  // (see useCamperEnrollment.ts), and there is no bunk-request pipeline or
  // cohort-matching concept for a family weekend. The bunking panels and
  // cohort context below are summer-only UI (spec §6.6 for teens); gate on
  // isSummerCampSession so both teen and family sessions are excluded.
  const showBunkingUI = camper.expand?.session ? isSummerCampSession(camper.expand.session) : false

  // "X/Y met" and the per-request pills: this camper's entry in the session's
  // /api/satisfaction response — the same query (and cache entry) the board's
  // BunkRequestProvider uses. The page does not mount that provider: it would
  // also fetch the session's entire bunk_requests list, which nothing here
  // reads (useAllBunkRequests fetches this camper's own rows). Only fetched
  // when the bunking panels that show it render, and for the page's year
  // (a ?year= link included). Camp is single-session-per-camper;
  // session_cm_id ?? 0 disables the query for an unassigned camper.
  const { data: satisfaction } = useSessionSatisfaction(camper.session_cm_id ?? 0, {
    enabled: camper.attendee_status === 'enrolled' && showBunkingUI,
    year: currentYear,
    agParentCmId: agParentCmId(camper.expand?.session),
  })
  const camperSatisfaction = useMemo(
    () =>
      satisfaction?.campers[String(camper.person_cm_id)] ??
      emptyCamperSatisfaction(camper.person_cm_id),
    [satisfaction, camper.person_cm_id]
  )

  // Per-row satisfaction pills. Surfaces backend rows even when the camper is
  // unassigned (the API returns `(satisfied=false, detail="Requester not
  // assigned")` for those rows — honest rendering, matches the rest of the
  // consolidated flow).
  const getRequestSatisfaction = useMemo<(id: string) => SatisfactionEntry>(
    () => buildSatisfactionLookup(camperSatisfaction.per_request),
    [camperSatisfaction.per_request]
  )

  // Computed values - use discrete columns instead of JSON parsing
  const location = person ? personLocation(person) : null
  const congregation = person?.normalized_congregation ?? null
  const pronouns = formatPronouns(camper)
  const sessionShortName = getSessionShortName(camper.expand?.session ?? undefined) ?? 'Unknown'
  const allSessionNames =
    enrolledCampers.length > 1
      ? enrolledCampers.map((c) => getSessionShortName(c.expand?.session ?? undefined) ?? 'Unknown')
      : undefined
  // BunkingStatusPanel surfaces only resolved rows. The admin
  // ParsedRequestsPanel below still consumes the unfiltered allBunkRequests
  // for debug.
  const agePreferenceRequests = allBunkRequests.filter(
    (r) => r.request_type === 'age_preference' && r.status === 'resolved'
  )

  return (
    <div className="space-y-6">
      {/* Historical Data Notice. Compares against the app's actual global
          year, NOT `currentYear` — `currentYear` here can itself be the
          requested historical year (kindred#2329), which the fetched
          `camper.expand.session.year` will always equal by construction. */}
      {camper.expand?.session?.year && camper.expand.session.year !== appCurrentYear && (
        <div className="rounded-2xl border-2 border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-900/20">
          <div className="flex items-center gap-2">
            <Calendar className="h-5 w-5 text-amber-600 dark:text-amber-400" />
            <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
              You are viewing historical data from {camper.expand.session.year}. This camper may
              have different information for the current year.
            </p>
          </div>
        </div>
      )}

      {/* Hero Header */}
      <HeroHeader
        camper={camper}
        enrolledCampers={enrolledCampers}
        currentYear={currentYear}
        location={location}
        sessionShortName={sessionShortName}
        pronouns={pronouns}
        allSessionNames={allSessionNames}
        journeyCounts={journeyCounts}
        isAdultProgram={isAdultProgram}
        retiredAt={person?.retired_at}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Main Content */}
        <div className="space-y-6 lg:col-span-2">
          {/* Identity & Details */}
          <IdentityPanel
            camper={camper}
            location={location}
            congregation={congregation}
            pronouns={pronouns}
            defaultExpanded={true}
            hideSchool={isAdultProgram}
            viewingYear={currentYear}
            ageSessionStart={earliestSessionStart(enrolledCampers.map((c) => c.expand?.session))}
            cohortContext={
              camper.attendee_status === 'enrolled' &&
              showBunkingUI &&
              camper.expand?.session?.year === currentYear &&
              camper.person_cm_id &&
              camper.session_cm_id > 0
                ? {
                    personCmId: camper.person_cm_id,
                    sessionCmId: camper.session_cm_id,
                    agParentCmId: agParentCmId(camper.expand.session),
                    year: currentYear,
                    selfDisplayName: calledName(camper) || 'this camper',
                  }
                : undefined
            }
          />

          {/* Bunking panels - only shown for enrolled, summer-camp campers
              (excludes teen programs and family camp, neither of which use
              the cabin-assignment workflow these panels represent) */}
          {camper.attendee_status === 'enrolled' && showBunkingUI && (
            <>
              {/* Bunking Status */}
              <BunkingStatusPanel
                camper={camper}
                enrolledCampers={enrolledCampers}
                sessionShortName={sessionShortName}
                allBunkRequests={allBunkRequests}
                onlyForCancelled={onlyForCancelled}
                requestsLoading={requestsLoading}
                requestsFailed={requestsFailed}
                onRetryRequests={onRetryFailedReads}
                agePreferenceRequests={agePreferenceRequests}
                getRequestSatisfaction={getRequestSatisfaction}
                camperSatisfaction={camperSatisfaction}
              />

              {/* Raw Bunking Data (admin only) */}
              {canManageBunking && originalBunkData && (
                <RawDataPanel data={originalBunkData} year={currentYear} defaultExpanded={false} />
              )}

              {canManageBunking && originalBunkDataFailed && (
                <FailedLine onRetry={onRetryFailedReads} className="px-3 py-2">
                  Couldn&apos;t load parent input.
                </FailedLine>
              )}

              {/* Parsed Bunk Requests (admin only) */}
              {isAdmin && !requestsFailed && !requestsLoading && (
                <ParsedRequestsPanel requests={allBunkRequests} />
              )}
            </>
          )}
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Camp Journey Timeline */}
          <CampJourneyTimeline
            history={camperHistory}
            counts={journeyCounts}
            currentYear={currentYear}
            isLoading={journeyLoading}
            error={journeyError}
          />

          {/* Siblings */}
          <SiblingsPanel
            siblings={siblings}
            isLoading={siblingsLoading}
            error={siblingsError}
            onRetry={onRetrySiblings}
            title={isAdultProgram ? 'Household' : 'Siblings'}
            viewingYear={currentYear}
          />
        </div>
      </div>
    </div>
  )
}

export default function CamperDetail() {
  const { camperId } = useParams<{ camperId: string }>()
  const appCurrentYear = useYear()
  const [searchParams] = useSearchParams()
  // A journey-year link needs the record as it stood THAT year, not as the
  // app's global year currently sees it (kindred#2329) — `?year=` wins over
  // the global context when present and a valid positive integer; every
  // existing caller (no param, or a malformed one) falls straight back to
  // the global year, same as before this param existed.
  const yearParam = searchParams.get('year')
  const parsedYearParam = yearParam !== null ? Number(yearParam) : NaN
  const currentYear =
    Number.isInteger(parsedYearParam) && parsedYearParam > 0 ? parsedYearParam : appCurrentYear
  const { search } = useLocation()
  const { hasPermission, isAdmin } = usePermissions()
  const canManageBunking = hasPermission(Permission.BUNKING_MANAGE)

  const queryClient = useQueryClient()

  // Parse and validate the person CampMinder ID
  const personCmId = camperId ? parseInt(camperId, 10) : null
  const isValidPersonId = !!personCmId && !isNaN(personCmId)

  // Fetch enrolled campers using extracted hook
  const {
    enrolledCampers,
    allAttendees,
    isLoading: camperLoading,
    error: camperError,
    refreshFailed: camperStale,
    refetch: refetchCamper,
  } = useCamperEnrollment(personCmId, currentYear)

  // Get the person data separately for displaying even if no enrollments
  const {
    data: person,
    isLoading: personLoading,
    error: personError,
    isLoadingError: personFailed,
    isRefetchError: personStale,
    refetch: refetchPerson,
  } = useQuery({
    queryKey: ['person', personCmId, currentYear],
    queryFn: async () => {
      if (!personCmId) throw new Error('Invalid person ID')
      const persons = await pb.collection<PersonsResponse>('persons').getList(1, 1, {
        filter: `cm_id = ${personCmId} && year = ${currentYear}`,
      })

      // No such person is an answer, not a failed read
      return persons.items[0] ?? null
    },
    enabled: isValidPersonId,
    staleTime: 0,
  })

  useEffect(() => {
    if (personError) {
      console.error('Error fetching person:', personError)
    }
  }, [personError])

  // Select primary camper: prefer enrolled, fall back to first attendee
  const camper = enrolledCampers[0] ?? allAttendees[0] ?? null

  // Adult branch: every current-year enrollment is an adult program or an
  // Adult Reg session (kindred#3213), so the camper-only parts do not apply.
  // Derived here — before useSiblings and the loading guards below — because
  // Task 13's Household/Siblings branch needs it at the same point.
  const currentEnrollments = enrolledCampers.length > 0 ? enrolledCampers : allAttendees
  const isAdultProgram =
    currentEnrollments.length > 0 &&
    currentEnrollments.every((c) => isAdultOnlySessionType(c.expand?.session?.session_type))

  // Fetch camper's history using extracted hook (pass all attendees for status-aware filtering)
  const {
    camperHistory,
    counts: journeyCounts,
    isLoading: journeyLoading,
    error: journeyError,
    refreshFailed: journeyStale,
  } = useCamperHistory(personCmId, currentYear, camper, allAttendees)

  // Fetch original CSV data using extracted hook
  const {
    originalBunkData,
    error: originalBunkDataError,
    refreshFailed: originalBunkDataStale,
  } = useOriginalBunkData(camper?.person_cm_id, currentYear)

  // Fetch all bunk requests using extracted hook
  const {
    allBunkRequests,
    onlyForCancelled,
    isLoading: requestsLoading,
    unread: requestsUnread,
    refreshFailed: requestsStale,
  } = useAllBunkRequests(camper?.person_cm_id, currentYear)

  // Fetch siblings using extracted hook
  const {
    siblings,
    isLoading: siblingsLoading,
    error: siblingsError,
    refreshFailed: siblingsStale,
    refetch: refetchSiblings,
  } = useSiblings(person?.household_id, personCmId, currentYear, isAdultProgram ? 'adult' : 'child')

  const refreshFailed =
    camperStale ||
    personStale ||
    originalBunkDataStale ||
    requestsStale ||
    siblingsStale ||
    journeyStale
  const retryFailedReads = useRetryFailedReads()

  const retrySiblings = () => void (personFailed ? refetchPerson() : refetchSiblings())
  // The reads behind the page usually fail together, so one press brings all of them back.
  const retryPage = () => {
    void refetchCamper()
    if (personFailed || siblingsError) retrySiblings()
    if (journeyError) {
      void queryClient.refetchQueries({
        queryKey: queryKeys.camperJourney(personCmId ?? 0, currentYear),
      })
    }
  }

  // Loading state. With no enrollments the person is all there is to show, so the page waits for it and fails with it.
  if (camperLoading || (!camper && !camperError && personLoading)) {
    return <LoadingBlock />
  }

  // Error state
  const pageError = camperError ?? (!camper && personFailed ? personError : null)
  if (pageError) {
    return (
      <ErrorPanel
        title="Error loading person details"
        detail={pageError.message || 'Unable to load person information.'}
        action={
          <button type="button" className={KIT_BTN} onClick={retryPage}>
            Try again
          </button>
        }
      />
    )
  }

  // Show person info even if no current enrollments
  if ((person || allAttendees.length === 0) && !camper) {
    const displayPerson =
      person ??
      (allAttendees.length === 0 && personCmId
        ? {
            first_name: 'Person',
            last_name: `#${personCmId}`,
            cm_id: personCmId,
          }
        : null)

    if (displayPerson) {
      return (
        <div className="space-y-6">
          {refreshFailed && <FailedLine onRetry={retryFailedReads} className="" />}
          <RecordCardHead
            back={{ to: keepSeason('/campers', search), label: '← Back to All Campers' }}
            title={
              <>
                {displayPerson.first_name} {displayPerson.last_name}
              </>
            }
            subtitle={<>Person ID: {displayPerson.cm_id}</>}
          >
            {/* PERSON-RETIRE (OD-08): a person CampMinder no longer returns is marked here too. */}
            {person && isRetired(person.retired_at) && (
              <div className="mt-2">
                <RetiredMark retiredAt={person.retired_at} />
              </div>
            )}
          </RecordCardHead>

          <Card surface="panel" pad="6">
            <p className="text-muted-foreground">
              This person has no active enrollments for {currentYear}.
            </p>
          </Card>
        </div>
      )
    }
  }

  if (!camper) {
    return <ErrorPanel title="Unable to load camper details" />
  }

  // camper is guaranteed non-null past this point.
  return (
    <>
      {refreshFailed && <FailedLine onRetry={retryFailedReads} />}
      <CamperDetailBody
        camper={camper}
        enrolledCampers={enrolledCampers}
        currentYear={currentYear}
        appCurrentYear={appCurrentYear}
        person={person}
        allBunkRequests={allBunkRequests}
        onlyForCancelled={onlyForCancelled}
        requestsLoading={requestsLoading}
        requestsFailed={requestsUnread}
        onRetryFailedReads={retryFailedReads}
        originalBunkData={originalBunkData}
        originalBunkDataFailed={originalBunkDataError !== null}
        siblings={siblings}
        // The household comes from the person, so siblings wait for that read and fail with it.
        siblingsLoading={siblingsLoading || personLoading}
        siblingsError={siblingsError ?? (personFailed ? personError : null)}
        onRetrySiblings={retrySiblings}
        camperHistory={camperHistory}
        journeyCounts={journeyCounts}
        journeyLoading={journeyLoading}
        journeyError={journeyError}
        canManageBunking={canManageBunking}
        isAdmin={isAdmin}
        isAdultProgram={isAdultProgram}
      />
    </>
  )
}
