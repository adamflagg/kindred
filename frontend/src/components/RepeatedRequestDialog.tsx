import { AlertCircle, GitMerge } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useOverlayEscape } from '../hooks/useOverlayEscape'
import { DialogFrame } from '../kit/DialogFrame'
import { KIT_BTN, KIT_BTN2 } from '../kit/tokens'
import { sentenceCase } from '../kit/words'
import type { BunkRequestsResponse } from '../types/pocketbase-types'
import { formatSourceField } from '../utils/formatSourceField'
import { requestTypeLabel } from '../utils/requestTypeLabel'

export interface RepeatedRequestDialogProps {
  /** The request that already asks for the same person. */
  existing: BunkRequestsResponse
  /** Where the request being saved comes from. The database keeps one per source, so the same one can't stand beside it. */
  sourceField: string
  onCancel: () => void
  /** Left out where there is nothing to merge yet, or no merge window. */
  onMerge?: () => void
  onProceed: () => void
}

/** Asks before a save that would make a camper ask for the same person twice. */
export function RepeatedRequestDialog({
  existing,
  sourceField,
  onCancel,
  onMerge,
  onProceed,
}: RepeatedRequestDialogProps) {
  useOverlayEscape(true, onCancel)
  const sameSource = existing.source_field === sourceField
  // On the body, so it also stands over a window it is opened from.
  return createPortal(
    <DialogFrame variant="conflict">
      <div className="mb-4 flex items-center gap-3">
        <AlertCircle className="h-6 w-6 text-amber-500" />
        <h3 className="text-lg font-semibold">Conflict Detected</h3>
      </div>
      <p className="text-muted-foreground mb-4 text-sm">
        This change would create a duplicate request. A request for the same person already exists:
      </p>
      <div className="bg-muted mb-4 rounded-lg p-3">
        <div className="text-sm">
          <span className="font-medium">Type:</span> {requestTypeLabel(existing.request_type)}
        </div>
        <div className="text-sm">
          <span className="font-medium">Source:</span> {formatSourceField(existing.source_field)}
        </div>
        <div className="text-sm">
          <span className="font-medium">Status:</span>{' '}
          {existing.status === 'resolved' ? 'Approved' : sentenceCase(existing.status)}
        </div>
      </div>
      {sameSource && (
        <p className="text-muted-foreground mb-4 text-sm">
          Both come from the same source, so they can&apos;t be kept side by side.
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button onClick={onCancel} className={KIT_BTN2}>
          Cancel
        </button>
        {onMerge && (
          <button onClick={onMerge} className={KIT_BTN}>
            <GitMerge className="h-4 w-4" />
            Merge Requests
          </button>
        )}
        {!sameSource && (
          <button onClick={onProceed} className={KIT_BTN2}>
            Create Anyway
          </button>
        )}
      </div>
    </DialogFrame>,
    document.body
  )
}
