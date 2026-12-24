import { useState } from 'react'
import { History, AlertTriangle, RotateCcw } from 'lucide-react'
import type { TraceData } from '../types'
import { parsedIntentForTab } from '../parsedIntents'
import { Chip } from '../../../kit/Chip'
import type { ChipTone } from '../../../kit/chipLooks'
import { Spinner } from '../../../kit/States'
import { DialogFrame } from '../../../kit/DialogFrame'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

interface RequestContextProps {
  traceData: TraceData
  /** Currently selected intent index (from IntentTabs in Phase2/Phase3 detail panels). */
  activeIntentIndex: number
  /** Callback when user clicks "View all traces" for the requester. Receives requester CM ID. */
  onViewAllTraces?: (cmId: number) => void
  /** Callback to reprocess from source for this camper. */
  onReprocess?: () => void
  /** Whether a reprocess operation is in progress. */
  isReprocessing?: boolean
}

/** Source field display names. */
const FIELD_LABELS: Record<string, string> = {
  ai_parse: 'AI Parse',
  socialize_direct_map: 'Socialize',
  bunk_request_form: 'bunk_request_form',
  staff_not_bunk_with: 'staff_not_bunk_with',
  bunking_notes: 'bunking_notes',
  internal_notes: 'internal_notes',
}

function resultTone(status: string): ChipTone {
  switch (status.toUpperCase()) {
    case 'RESOLVED':
      return 'green-600.white.nodark'
    case 'PENDING':
      return 'amber-500.white.nodark'
    case 'DECLINED':
      return 'red-600.white.nodark'
    case 'DEDUPED':
      return 'gray-500.white.nodark'
    default:
      return 'gray-500.white.nodark'
  }
}

export function RequestContext({
  traceData,
  activeIntentIndex,
  onViewAllTraces,
  onReprocess,
  isReprocessing,
}: RequestContextProps) {
  const [showReprocessConfirm, setShowReprocessConfirm] = useState(false)
  const { requester_info, original_text, field_path } = traceData.pre_phase1
  // The tabs list what phase 2 looked at, which can be fewer than phase 1 parsed.
  const totalIntents =
    traceData.phase2_resolution.length || traceData.phase1_parse.parsed_intents.length
  const activeIntent = parsedIntentForTab(traceData, activeIntentIndex)
  const finalBRs = traceData.disposition.final_bunk_requests
  const activeBR = finalBRs[activeIntentIndex] ?? finalBRs[0]

  return (
    <div className="space-y-3">
      <p className="text-primary text-[10px] font-semibold tracking-widest uppercase">
        Request Context
      </p>

      {/* Requester */}
      <div>
        <p className="text-foreground text-sm font-semibold">{requester_info.name}</p>
        <p className="text-muted-foreground text-xs">
          Grade {requester_info.grade} · CM {requester_info.cm_id}
        </p>
      </div>

      {/* Original text */}
      <div>
        <p className="text-muted-foreground text-[10px] font-medium tracking-wide uppercase">
          Original
        </p>
        <div className="border-primary bg-muted mt-1 rounded-lg border-l-2 px-2 py-1.5">
          <p className="text-foreground text-xs leading-relaxed break-words">
            {original_text || <em className="text-muted-foreground">empty</em>}
          </p>
        </div>
      </div>

      {/* BR fragment — what P1 split out for this specific BR; left out when no parsed request is surely it */}
      {totalIntents > 0 && (
        <div>
          {activeIntent && (
            <>
              <p className="text-muted-foreground text-[10px] font-medium tracking-wide uppercase">
                This BR&apos;s Fragment
              </p>
              <div className="border-accent bg-muted mt-1 rounded-lg border-l-2 px-2 py-1.5">
                <p className="text-foreground text-xs font-medium">
                  &quot;{activeIntent.target_name}&quot;
                  {activeIntent.request_type !== 'BUNK_WITH' && (
                    <span className="text-muted-foreground ml-1">
                      ({activeIntent.request_type})
                    </span>
                  )}
                </p>
              </div>
            </>
          )}
          <p className="text-muted-foreground mt-0.5 text-[10px]">
            {totalIntents > 1 &&
              `BR ${String(activeIntentIndex + 1)} of ${String(totalIntents)} · `}
            {FIELD_LABELS[field_path] ?? field_path}
          </p>
        </div>
      )}

      {/* Final result */}
      {activeBR && (
        <div className="border-border border-t pt-2">
          <p className="text-muted-foreground text-[10px] font-medium tracking-wide uppercase">
            Result
          </p>
          <div className="mt-1 flex items-center gap-2">
            <Chip shape="md-1.5x0.5-10-sb+f" tone={resultTone(activeBR.status)}>
              {activeBR.status}
            </Chip>
            <span className="text-muted-foreground text-xs">{activeBR.confidence}</span>
          </div>
          {activeBR.requested_name && (
            <p className="text-muted-foreground mt-0.5 text-xs">
              → {activeBR.requested_name} ({activeBR.resolution_method})
            </p>
          )}
          {activeBR.disposition_reason &&
            activeBR.disposition_reason !== activeBR.resolution_method && (
              <p className="text-muted-foreground text-[10px]">{activeBR.disposition_reason}</p>
            )}
        </div>
      )}

      {/* Action buttons */}
      {(onViewAllTraces || onReprocess) && (
        <div className="border-border flex flex-col gap-1.5 border-t pt-2">
          {onViewAllTraces && (
            <button
              onClick={() => onViewAllTraces(requester_info.cm_id)}
              className={BUTTON_LOOK.primaryTextXsRequestContext}
            >
              <History className="h-3 w-3" />
              View all traces
            </button>
          )}
          {onReprocess && (
            <button
              onClick={() => setShowReprocessConfirm(true)}
              disabled={isReprocessing}
              className={BUTTON_LOOK.amberTextXsRequestContext}
            >
              {isReprocessing ? <Spinner size="3" /> : <RotateCcw className="h-3 w-3" />}
              {isReprocessing ? 'Reprocessing...' : 'Reprocess from source'}
            </button>
          )}
        </div>
      )}

      {/* Reprocess confirmation dialog */}
      {showReprocessConfirm && (
        <DialogFrame variant="reprocess">
          <div className="mb-3 flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            <h3 className="text-foreground text-sm font-semibold">Reprocess from Source</h3>
          </div>
          <p className="text-muted-foreground mb-4 text-xs">
            Re-run the full pipeline for{' '}
            <span className="text-foreground font-medium">{requester_info.name}</span>&apos;s
            original bunk request text. This will regenerate all parsed requests from the source CSV
            row and write them to production.
          </p>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setShowReprocessConfirm(false)}
              className={BUTTON_LOOK.mutedTextXsRequestContext}
            >
              Cancel
            </button>
            <button
              onClick={() => {
                setShowReprocessConfirm(false)
                onReprocess?.()
              }}
              className={BUTTON_LOOK.amberXs}
            >
              Confirm
            </button>
          </div>
        </DialogFrame>
      )}
    </div>
  )
}
