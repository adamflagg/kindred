import { useMemo, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useApiWithAuth } from '../hooks/useApiWithAuth'
import { useSessionList } from '../hooks/useSessionList'
import { solverService } from '../services/solver'
import type { ImpossibilityReport, PreCheckCacheValue } from '../services/solver'
import { checkFailureWords } from '../utils/checkFailure'
import { queryKeys } from '../utils/queryKeys'
import PreValidationResultsModal from './PreValidationResultsModal'
import { Step, StepButton } from '../kit/StepStrip'

interface PreValidateRequestsButtonProps {
  sessionCmId: number
  year: number
  /** The board on screen, as Optimize would get it. */
  scenarioId?: string | null
  lockedBunkCmIds?: number[]
  /** Why the last check failed, in words for staff; null when a new one starts. */
  onFailed: (words: string | null) => void
}

interface ValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
  statistics: {
    total_campers: number
    total_bunks: number
    total_capacity: number
    total_requests: number
    campers_with_requests: number
    campers_without_requests: number
  }
  impossibility_report: ImpossibilityReport
}

export default function PreValidateRequestsButton({
  sessionCmId,
  year,
  scenarioId = null,
  lockedBunkCmIds = [],
  onFailed,
}: PreValidateRequestsButtonProps) {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  const [isValidating, setIsValidating] = useState(false)
  const [showResults, setShowResults] = useState(false)
  const [validationResults, setValidationResults] = useState<ValidationResult | null>(null)
  const sessionsQuery = useSessionList()
  const sessionLookup = useMemo(() => {
    const map = new Map<number, string>()
    for (const s of sessionsQuery.data ?? []) {
      map.set(s.cm_id, s.name)
    }
    return (cm_id: number): string | undefined => map.get(cm_id)
  }, [sessionsQuery.data])

  const handlePreValidate = async () => {
    setIsValidating(true)
    onFailed(null)

    try {
      const results = await solverService.preValidateRequests(sessionCmId, year, fetchWithAuth, {
        scenarioId,
        lockedBunkCmIds,
      })
      setValidationResults(results)
      setShowResults(true)
      // Publish to the shared React Query cache so the post-check modal and
      // SolverDebugPage serve from the same source — see #1441 / #1442 part 2.
      queryClient.setQueryData<PreCheckCacheValue>(queryKeys.preCheck(sessionCmId, year), results)
    } catch (err) {
      console.error('Pre-validation failed:', err)
      onFailed(checkFailureWords('Pre-Check', year, err))
    } finally {
      setIsValidating(false)
    }
  }

  return (
    <>
      <Step tone="gold" busy={isValidating}>
        <StepButton
          onClick={handlePreValidate}
          disabled={isValidating}
          title="Pre-check requests for issues before running the solver"
          icon={<ClipboardCheck className="h-[15px] w-[15px]" />}
        >
          {isValidating ? 'Checking...' : 'Pre-Check'}
        </StepButton>
      </Step>

      {showResults && validationResults && (
        <PreValidationResultsModal
          isOpen={showResults}
          onClose={() => setShowResults(false)}
          results={validationResults}
          sessionCmId={sessionCmId}
          sessionLookup={sessionLookup}
        />
      )}
    </>
  )
}
