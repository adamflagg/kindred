import { ClipboardCheck } from 'lucide-react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { usePreCheck } from '../hooks/usePreCheck'
import { keepSeason } from '../utils/programUrls'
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
  const navigate = useNavigate()
  const { search } = useLocation()
  const { sessionId } = useParams() // the session as the address has it: a number or a short name
  const openPending = () => {
    close()
    void navigate(
      keepSeason(
        `/summer/session/${sessionId ?? String(sessionCmId)}/requests?status=pending`,
        search
      )
    )
  }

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
          onOpenPending={openPending}
          sessionCmId={sessionCmId}
        />
      )}
    </>
  )
}
