import { useMemo } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { usePreCheck } from '../hooks/usePreCheck'
import { useSessionList } from '../hooks/useSessionList'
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

export default function PreValidateRequestsButton({
  sessionCmId,
  year,
  scenarioId = null,
  lockedBunkCmIds = [],
  onFailed,
}: PreValidateRequestsButtonProps) {
  const { isChecking, results, check, close, actions } = usePreCheck({
    sessionCmId,
    year,
    scenarioId,
    lockedBunkCmIds,
    onFailed,
  })
  const sessionsQuery = useSessionList()
  const sessionLookup = useMemo(() => {
    const map = new Map<number, string>()
    for (const s of sessionsQuery.data ?? []) {
      map.set(s.cm_id, s.name)
    }
    return (cm_id: number): string | undefined => map.get(cm_id)
  }, [sessionsQuery.data])

  return (
    <>
      <Step tone="gold" busy={isChecking}>
        <StepButton
          onClick={() => void check()}
          disabled={isChecking}
          title="Pre-check requests for issues before running the solver"
          icon={<ClipboardCheck className="h-[15px] w-[15px]" />}
        >
          {isChecking ? 'Checking...' : 'Pre-Check'}
        </StepButton>
      </Step>

      {results && (
        <PreValidationResultsModal
          isOpen
          onClose={close}
          results={results}
          actions={actions}
          sessionCmId={sessionCmId}
          sessionLookup={sessionLookup}
        />
      )}
    </>
  )
}
