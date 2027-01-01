import { useLocation, useNavigate, useSearchParams, useParams } from 'react-router'
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  PostCheckContents,
  type ValidationResults,
} from '../../components/PostValidationResultsModal'
import { solverService } from '../../services/solver'
import { useApiWithAuth } from '../../hooks/useApiWithAuth'
import { useCurrentYear } from '../../hooks/useCurrentYear'
import { queryKeys } from '../../utils/queryKeys'
import type { PreCheckCacheValue } from '../../services/solver'
import { pb } from '../../lib/pocketbase'
import { SUMMER_PAGE_ADDRESSES } from '../../utils/sessionForSeason'
import { useSessionForSeason } from '../../hooks/useSessionForSeason'
import { noSessionLine } from '../../utils/noSessionLine'
import type { Session } from '../../types/app-types'
import { RequirePermission } from '../../components/RequirePermission'
import { Permission } from '../../constants/permissions'
import { FailedLine } from '../../kit/QueryGuard'
import { EmptyPanel, ErrorPanel, LoadingBlock } from '../../kit/States'
import { KIT_BTN } from '../../kit/tokens'
import { RUNNING_FILTER } from '../../utils/cancelled'

interface CampSessionsResponse {
  id: string
  cm_id: number
  name: string
  session_type: string
  start_date: string
  end_date: string
  year: number
  parent_id: string
  retired_at?: string
}

/**
 * /session/:sessionId/post-check
 *
 * A bare route that renders post-check results without the main app shell.
 * Designed to be opened via window.open() from the session header.
 *
 * Auth note: PocketBase JWT lives in localStorage which is shared across
 * same-origin windows, so auth carries automatically into the popout window.
 *
 * Design choice: Option B (pure-presentational) — PostCheckContents accepts
 * pre-fetched results as props, matching how ValidateBunkingButton drives
 * the modal. The popout fetches the same data independently via useQuery so
 * the result is cached and shareable.
 *
 * The :sessionId path segment is a friendly URL segment (e.g. "2", "3a")
 * resolved via useSessionForSeason. The ?scenario= query param is optional.
 *
 * OD-59 (owner 12-08, A): validating needs bunking.manage on the server, so only a manager gets past the gate, as only
 * a manager sees SessionHeader's Validate Bunking. Anyone else gets the access page, never a validate call and its 403.
 */
export default function PostCheckPopout() {
  return (
    <RequirePermission permission={Permission.BUNKING_MANAGE}>
      <PostCheckPopoutPage />
    </RequirePermission>
  )
}

function PostCheckPopoutPage() {
  const { sessionId: sessionIdSegment } = useParams<{ sessionId: string }>()
  const [params] = useSearchParams()
  const scenarioId = params.get('scenario') ?? undefined
  const { currentYear: year, setCurrentYear, availableYears } = useCurrentYear()

  // Fetch all sessions to resolve the friendly URL segment
  const {
    data: allSessions,
    isLoading: sessionsLoading,
    isLoadingError: sessionsError,
    error: sessionsErrorObj,
  } = useQuery({
    queryKey: queryKeys.sessions(year),
    queryFn: async () => {
      const result = await pb.collection('camp_sessions').getFullList<CampSessionsResponse>({
        filter: `year = ${year} && (session_type = "main" || session_type = "embedded") && ${RUNNING_FILTER}`,
        sort: 'name',
      })
      return result.map((s) => ({
        id: s.id,
        cm_id: s.cm_id,
        name: s.name,
        session_type: s.session_type,
        start_date: s.start_date,
        end_date: s.end_date,
        year: s.year,
        parent_id: s.parent_id,
        // Carried so a reader sharing this cache key (Process Requests' picker) can hide a retired session.
        retired_at: s.retired_at,
      })) as unknown as Session[]
    },
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  const { session, rewriteTo, missing } = useSessionForSeason({
    segment: sessionIdSegment,
    year,
    sessions: allSessions,
    book: SUMMER_PAGE_ADDRESSES,
  })
  const navigate = useNavigate()
  const { search } = useLocation()
  useEffect(() => {
    if (rewriteTo === null) return
    void navigate(`/session/${rewriteTo}/post-check${search}`, { replace: true })
  }, [rewriteTo, search, navigate])

  useEffect(() => {
    document.title = session ? `Post-Check · ${session.name}` : 'Post-Check'
  }, [session])

  if (!sessionIdSegment) {
    return (
      <EmptyPanel className="m-6" title="Session required" detail="No session segment in URL." />
    )
  }

  if (sessionsLoading || (!sessionsError && missing?.status === 'loading')) {
    return <LoadingBlock className="min-h-screen">Loading session…</LoadingBlock>
  }

  // A query failure must surface as an explicit error, not collapse into the
  // "Session not found" state below. frontend/CLAUDE.md: all 4 query states handled.
  if (sessionsError) {
    return (
      <ErrorPanel
        className="m-6"
        title="Failed to load sessions"
        detail={
          sessionsErrorObj instanceof Error
            ? sessionsErrorObj.message
            : 'An unexpected error occurred.'
        }
      />
    )
  }

  if (missing?.status === 'failed') {
    return (
      <ErrorPanel
        className="m-6"
        title="Failed to load sessions"
        detail={missing.error.message}
        action={
          <button type="button" className={KIT_BTN} onClick={missing.retry}>
            Try again
          </button>
        }
      />
    )
  }

  // No season picker and no session list here, so the way back is the whole offer.
  if (missing?.status === 'none') {
    const { from } = missing
    return (
      <EmptyPanel
        className="m-6"
        title={noSessionLine(from, year, 'summer')}
        action={
          availableYears.includes(from.year) && (
            <button
              type="button"
              className={KIT_BTN}
              onClick={() => {
                setCurrentYear(from.year)
              }}
            >
              Back to {from.year}
            </button>
          )
        }
      />
    )
  }

  if (!session) {
    return (
      <EmptyPanel
        className="m-6"
        title="Session not found"
        detail={
          <>
            Could not resolve <code>{sessionIdSegment}</code> to a session.
          </>
        }
      />
    )
  }

  return (
    <PostCheckPopoutContents
      sessionCmId={session.cm_id}
      sessionName={session.name}
      scenarioId={scenarioId}
      year={year}
    />
  )
}

/** Inner component that can safely call hooks after param validation. */
function PostCheckPopoutContents({
  sessionCmId,
  sessionName,
  scenarioId,
  year,
}: {
  sessionCmId: number
  sessionName: string
  scenarioId: string | undefined
  year: number
}) {
  const { fetchWithAuth } = useApiWithAuth()

  // Post-check validation — mirrors ValidateBunkingButton's imperative call but
  // expressed as a declarative query so results are cached and the window can
  // be refreshed without re-triggering a spinner.
  //
  // Note: BunkingValidationResult in solver.ts is an older type definition —
  // the actual API response matches ValidationResults. Cast as ValidateBunkingButton does.
  const postCheckQuery = useQuery<ValidationResults>({
    queryKey: queryKeys.postCheck(sessionCmId, year, scenarioId),
    queryFn: () =>
      solverService.validateBunking(
        String(sessionCmId),
        year,
        scenarioId,
        fetchWithAuth
      ) as unknown as Promise<ValidationResults>,
    staleTime: 5 * 60 * 1000, // 5 min — results don't change unless solver reruns
    refetchOnWindowFocus: false,
  })

  // Pre-check report — shares the same cache key as ValidateBunkingButton and
  // SolverDebugPage, so when this opens in their tab the data is already
  // available. In its own window it has its own cache and fetches as it opens.
  const preCheckQuery = useQuery<PreCheckCacheValue>({
    queryKey: queryKeys.preCheck(sessionCmId, year),
    queryFn: () => solverService.preValidateRequests(sessionCmId, year, fetchWithAuth),
    staleTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  if (postCheckQuery.isLoading) {
    return <LoadingBlock className="min-h-screen">Loading post-check results…</LoadingBlock>
  }

  if (!postCheckQuery.data) {
    return (
      <ErrorPanel
        className="m-6"
        title="Failed to load results"
        detail={
          postCheckQuery.error instanceof Error
            ? postCheckQuery.error.message
            : 'An unexpected error occurred.'
        }
      />
    )
  }

  return (
    <div className="bg-card min-h-screen">
      {postCheckQuery.isError && (
        <FailedLine className="px-6 pt-3" onRetry={() => void postCheckQuery.refetch()} />
      )}
      <PostCheckContents
        results={postCheckQuery.data}
        sessionCmId={sessionCmId}
        sessionName={sessionName}
        year={year}
        scenarioId={scenarioId}
        impossibilityReport={preCheckQuery.data?.impossibility_report}
        preCheckError={preCheckQuery.isError}
        onRecheck={() => void postCheckQuery.refetch()}
        hideCloseButton
      />
    </div>
  )
}
