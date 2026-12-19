/**
 * ActionButtons - Shared phase-replay buttons for detail panels.
 *
 * Both buttons are dry-run-only developer/staff iteration tools. Production
 * writes are exclusively handled by "Reprocess from source" (run-full-trace).
 *
 * - "Rerun this phase": isolated single-phase execution (uses stop_at_phase
 *   on the backend). Downstream phases are unchanged. Useful for prompt
 *   engineering or A/B testing a single phase's logic.
 * - "Run From Here": cascade from this phase through the end of the pipeline.
 *   Useful for vetting how a logic change ripples through downstream phases.
 */

import { Play, FastForward } from 'lucide-react'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

export interface ActionButtonsProps {
  onRerunPhase: () => void
  onRunFromHere: () => void
  isRunning?: boolean | undefined
}

export function ActionButtons({
  onRerunPhase,
  onRunFromHere,
  isRunning = false,
}: ActionButtonsProps) {
  return (
    <div className="border-border flex flex-wrap items-center gap-3 border-t pt-4">
      <button
        onClick={onRerunPhase}
        disabled={isRunning}
        className={BUTTON_LOOK.blueFillSm}
        aria-label="Rerun this phase"
      >
        <Play className="h-3.5 w-3.5" />
        Rerun this phase
      </button>

      <button
        onClick={onRunFromHere}
        disabled={isRunning}
        className={BUTTON_LOOK.amberFillSm}
        aria-label="Run From Here"
      >
        <FastForward className="h-3.5 w-3.5" />
        Run From Here
      </button>
    </div>
  )
}
