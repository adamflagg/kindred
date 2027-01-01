import { useCallback, useMemo, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { useAuth } from '../contexts/AuthContext'
import { useYear } from '../hooks/useCurrentYear'
import { useScenario } from '../hooks/useScenario'
import { useSessionSatisfaction } from '../hooks/useSessionSatisfaction'
import {
  BOARD_BUNK_REQUEST_FIELDS,
  BunkRequestContext,
  type BoardBunkRequest,
} from '../contexts/BunkRequestContext'
import { type CamperSatisfaction, emptyCamperSatisfaction } from '../types/satisfaction'
import { queryKeys } from '../utils/queryKeys'
import { NOT_MERGED_AWAY } from '../utils/bunkRequestFilters'
import { readFailure } from '../utils/failedReads'
import { scenarioIdForSession } from '../utils/sessionScenario'

interface BunkRequestProviderProps {
  sessionCmId: number
  /**
   * The scenario to judge the marks on, null for CampMinder. Leave it out to follow the one open on this session's
   * board; a window of its own has no board and names it.
   */
  scenarioId?: string | null
  children: ReactNode
}

export function BunkRequestProvider({
  sessionCmId,
  scenarioId: named,
  children,
}: BunkRequestProviderProps) {
  const currentYear = useYear()
  const { currentScenario } = useScenario()
  const scenarioId =
    named === undefined ? scenarioIdForSession(currentScenario, sessionCmId) : named
  const { user, isLoading: isAuthLoading } = useAuth()

  // Fetch every live bunk request of the session, but only the columns the board
  // reads (BOARD_BUNK_REQUEST_FIELDS): hasRequests needs nothing else.
  const {
    data: allRequests = [],
    isLoading: requestsLoading,
    error: requestsError,
  } = useQuery<BoardBunkRequest[]>({
    queryKey: queryKeys.allBunkRequests(sessionCmId, currentYear),
    queryFn: async () => {
      const filter = `session_id = ${sessionCmId} && year = ${currentYear} && ${NOT_MERGED_AWAY}`
      return await pb.collection<BoardBunkRequest>('bunk_requests').getFullList({
        filter,
        fields: BOARD_BUNK_REQUEST_FIELDS.join(','),
        sort: '-is_first_requested,requester_id',
        requestKey: `bunk-requests-${sessionCmId}-${currentYear}`,
      })
    },
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    enabled: !!user && !isAuthLoading && sessionCmId > 0,
  })

  // Satisfaction state from /api/satisfaction — single source of truth for
  // "is request X satisfied?". Shared with the full camper page.
  const {
    data: satisfaction,
    isLoading: satisfactionLoading,
    isFetching: satisfactionFetching,
    isFetched: satisfactionFetched,
    error: satisfactionError,
    refetch: refetchSatisfaction,
  } = useSessionSatisfaction(sessionCmId, { scenarioId })

  const satisfactionBehind = satisfactionFetching || satisfactionError !== null
  const marksFailed = readFailure({
    data: satisfaction,
    error: satisfactionError,
    isFetched: satisfactionFetched,
  })
  const retryMarks = useCallback(() => void refetchSatisfaction(), [refetchSatisfaction])

  // Pre-compute request lookups for hasRequests / getRequestsForCamper
  const requestsByPerson = useMemo(() => {
    const map = new Map<number, BoardBunkRequest[]>()
    allRequests.forEach((request) => {
      const list = map.get(request.requester_id)
      if (list) list.push(request)
      else map.set(request.requester_id, [request])
    })
    return map
  }, [allRequests])

  const hasRequests = useCallback(
    (personCmId: number) => requestsByPerson.has(personCmId),
    [requestsByPerson]
  )
  const getRequestsForCamper = useCallback(
    (personCmId: number) => requestsByPerson.get(personCmId) ?? [],
    [requestsByPerson]
  )
  const getSatisfiedRequestInfo = useCallback(
    (personCmId: number): CamperSatisfaction =>
      satisfaction?.campers[String(personCmId)] ?? emptyCamperSatisfaction(personCmId),
    [satisfaction]
  )

  const value = useMemo(
    () => ({
      sessionCmId,
      scenarioId,
      allRequests,
      hasRequests,
      getRequestsForCamper,
      getSatisfiedRequestInfo,
      satisfactionBehind,
      marksFailed,
      retryMarks,
      isLoading: requestsLoading || satisfactionLoading,
      error: requestsError ?? satisfactionError,
    }),
    [
      sessionCmId,
      scenarioId,
      allRequests,
      hasRequests,
      getRequestsForCamper,
      getSatisfiedRequestInfo,
      satisfactionBehind,
      marksFailed,
      retryMarks,
      requestsLoading,
      satisfactionLoading,
      requestsError,
      satisfactionError,
    ]
  )

  return <BunkRequestContext value={value}>{children}</BunkRequestContext>
}
