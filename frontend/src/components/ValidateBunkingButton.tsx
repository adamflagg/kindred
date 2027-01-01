import { useState } from 'react'
import { CircleCheckBig } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useScenario } from '../hooks/useScenario'
import { useApiWithAuth } from '../hooks/useApiWithAuth'
import { solverService, type PreCheckCacheValue } from '../services/solver'
import { checkFailureWords } from '../utils/checkFailure'
import { queryKeys } from '../utils/queryKeys'
import PostValidationResultsModal from './PostValidationResultsModal'
import { Step, StepButton } from '../kit/StepStrip'

interface ValidationResults {
  statistics: {
    total_campers: number
    assigned_campers: number
    unassigned_campers: number
    total_requests: number
    satisfied_requests: number
    request_satisfaction_rate: number
    bunks_at_capacity: number
    bunks_under_capacity: number
    bunks_over_capacity: number

    field_stats: Record<
      string,
      {
        total: number
        satisfied: number
        satisfaction_rate: number
      }
    >
  }
  issues: Array<{
    type: string
    severity: string
    message: string
    details?: Record<string, unknown>
  }>
  validated_at: string
}

interface ValidateBunkingButtonProps {
  sessionCmId: number
  year: number
  sessionName?: string
  /** Why the last check failed, in words for staff; null when a new one starts. */
  onFailed: (words: string | null) => void
}

export default function ValidateBunkingButton({
  sessionCmId,
  year,
  sessionName,
  onFailed,
}: ValidateBunkingButtonProps) {
  const { currentScenario } = useScenario()
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  const [isValidating, setIsValidating] = useState(false)
  const [showResults, setShowResults] = useState(false)

  const scenarioId = currentScenario?.id

  // Post-check validation results — stored in the React Query cache so that
  // mutations (drag-drop, approve/decline) can invalidate and trigger a
  // refetch while the modal is open. #1607 / #1608.
  //
  // enabled: only fetch reactively (after invalidation) while the modal is
  // visible; the initial data is seeded imperatively in handleValidate below
  // via setQueryData so the modal opens immediately without a second round-trip.
  const postCheckQuery = useQuery<ValidationResults>({
    queryKey: queryKeys.postCheck(sessionCmId, year, scenarioId),
    queryFn: () =>
      solverService.validateBunking(
        sessionCmId.toString(),
        year,
        scenarioId,
        fetchWithAuth
      ) as unknown as Promise<ValidationResults>,
    enabled: showResults,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  // The validation results displayed in the modal: prefer live query data
  // (which refreshes on invalidation), fall back to the last fetched value.
  const validationResults = postCheckQuery.data ?? null

  // Pre-check report drives the "campers with impossible requests" section in
  // the post-check modal (#1442 part 2). Shared query key with the session-
  // header pre-check + SolverDebugPage — so if either has populated cache, we
  // serve instantly; otherwise we fetch on demand. Impossibility is an input-
  // feasibility property, so no solver run or board move changes the report,
  // and it is kept for an hour. What does change it (a request edited, declined
  // or created, Refresh Bunking, a sync) invalidates `preCheckPrefix()`.
  const preCheckQuery = useQuery<PreCheckCacheValue>({
    queryKey: queryKeys.preCheck(sessionCmId, year),
    queryFn: () => solverService.preValidateRequests(sessionCmId, year, fetchWithAuth),
    enabled: showResults,
    staleTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  const handleValidate = async () => {
    setIsValidating(true)
    onFailed(null)

    try {
      const results = await solverService.validateBunking(
        sessionCmId.toString(),
        year,
        scenarioId,
        fetchWithAuth
      )
      // Seed the React Query cache immediately so the modal shows data without
      // waiting for a second fetch. Subsequent invalidations (drag-drop,
      // approve/decline) will trigger a background refetch via the useQuery
      // above while the modal stays open. #1607 / #1608.
      queryClient.setQueryData<ValidationResults>(
        queryKeys.postCheck(sessionCmId, year, scenarioId),
        results as unknown as ValidationResults
      )
      setShowResults(true)
    } catch (err) {
      console.error('Validation failed:', err)
      onFailed(checkFailureWords('Check Bunking', year, err))
    } finally {
      setIsValidating(false)
    }
  }

  return (
    <>
      <Step tone="sky" busy={isValidating}>
        <StepButton
          onClick={handleValidate}
          disabled={isValidating}
          icon={<CircleCheckBig className="h-[15px] w-[15px]" />}
        >
          {isValidating ? 'Checking...' : 'Check Bunking'}
        </StepButton>
      </Step>

      {showResults && validationResults && (
        <PostValidationResultsModal
          isOpen={showResults}
          onClose={() => setShowResults(false)}
          results={validationResults}
          sessionCmId={sessionCmId}
          scenarioId={currentScenario?.id}
          impossibilityReport={preCheckQuery.data?.impossibility_report}
          preCheckError={preCheckQuery.isError}
          sessionName={sessionName}
          year={year}
          isRefreshing={postCheckQuery.isFetching && !postCheckQuery.isLoading}
          onRecheck={() => void postCheckQuery.refetch()}
        />
      )}
    </>
  )
}
