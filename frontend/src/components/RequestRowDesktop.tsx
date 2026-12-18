import { memo, useCallback } from 'react'
import { CheckCircle, CheckCheck, ChevronDown, ChevronRight, XCircle, Scissors } from 'lucide-react'
import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'
import EditableRequestType from './EditableRequestType'
import EditableRequestTarget from './EditableRequestTarget'
import { computeTypeUpdate, computeTargetUpdate } from './requestEditableHelpers'
import {
  formatReason,
  shouldShowReasonInStatus,
  CONFIDENCE_AUTO_ACCEPT,
  CONFIDENCE_RESOLVED,
} from '../utils/dispositionColors'
import { Chip } from '../kit/Chip'
import type { ChipTone } from '../kit/chipLooks'
import { TABLE_LOOK } from '../kit/tableLooks'
import { formatGradeOrdinal } from '../utils/gradeUtils'

const LOOK = TABLE_LOOK.requestGrid

export interface RequestRowDesktopProps {
  request: BunkRequestsResponse
  requester: PersonsResponse | undefined
  requestee: PersonsResponse | undefined
  isSelected: boolean
  isExpanded: boolean
  sessionId: number
  year: number
  sessionName?: string | undefined
  personMap: Map<number, PersonsResponse>
  hasMultipleSources: boolean
  onToggleSelection: (id: string) => void
  onSelectCamper: (cmId: string) => void
  onValidatedUpdate: (request: BunkRequestsResponse, updates: Partial<BunkRequestsResponse>) => void
  onSplit: (request: BunkRequestsResponse) => void
  onConfirmAction: (
    e: React.MouseEvent<HTMLButtonElement>,
    action: 'approve' | 'decline',
    id: string
  ) => void
  onExpandRow: (id: string) => void
}

function confidenceChipTone(score: number): ChipTone {
  if (score >= CONFIDENCE_AUTO_ACCEPT) return 'forest-50.forest-700.d-forest-900_30.forest-300'
  if (score >= CONFIDENCE_RESOLVED) return 'forest-50_70.forest-600.d-forest-900_20.forest-400'
  if (score >= 0.5) return 'amber-50.amber-700.d-amber-900_30.amber-300'
  return 'bark-50.bark-700.d-bark-900_30.bark-300'
}

function getConfidenceIndicator(score: number) {
  if (score >= CONFIDENCE_AUTO_ACCEPT) return <CheckCheck className="mr-1 inline h-3 w-3" />
  if (score >= CONFIDENCE_RESOLVED) return <CheckCircle className="mr-1 inline h-3 w-3" />
  return null
}

function getStatusBadge(status: string) {
  switch (status) {
    case 'pending':
      return (
        <Chip shape="full-2.5x1-xs-m" tone="amber-100.amber-800.d-amber-900_40.amber-200">
          Pending
        </Chip>
      )
    case 'resolved':
      return (
        <Chip shape="full-2.5x1-xs-m" tone="forest-100.forest-800.d-forest-900_40.forest-200">
          Resolved
        </Chip>
      )
    case 'declined':
      return (
        <Chip shape="full-2.5x1-xs-m" tone="bark-100.bark-800.d-bark-900_40.bark-200">
          Declined
        </Chip>
      )
    default:
      return (
        <Chip shape="full-2.5x1-xs-m" tone="muted.muted-foreground.nodark">
          {status}
        </Chip>
      )
  }
}

function RequestRowDesktop({
  request,
  requester,
  requestee,
  isSelected,
  isExpanded,
  sessionId,
  year,
  sessionName,
  personMap,
  hasMultipleSources,
  onToggleSelection,
  onSelectCamper,
  onValidatedUpdate,
  onSplit,
  onConfirmAction,
  onExpandRow,
}: RequestRowDesktopProps) {
  // Stable per-row callbacks so the memoized editable children skip re-renders
  // when the row's identity is unchanged.
  const handleToggleSelection = useCallback(() => {
    onToggleSelection(request.id)
  }, [onToggleSelection, request.id])

  const handleExpandRow = useCallback(() => {
    onExpandRow(request.id)
  }, [onExpandRow, request.id])

  const handleSelectRequester = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      onSelectCamper(String(request.requester_id))
    },
    [onSelectCamper, request.requester_id]
  )

  const handleTypeChange = useCallback(
    (newType: string) => {
      onValidatedUpdate(request, computeTypeUpdate(newType as BunkRequestsResponse['request_type']))
    },
    [onValidatedUpdate, request]
  )

  const handleTargetChange = useCallback(
    (updates: Parameters<typeof computeTargetUpdate>[0]) => {
      onValidatedUpdate(request, computeTargetUpdate(updates))
    },
    [onValidatedUpdate, request]
  )

  const handleViewCamper = useCallback(
    (personCmId: number) => {
      onSelectCamper(String(personCmId))
    },
    [onSelectCamper]
  )

  const handleSplit = useCallback(() => {
    onSplit(request)
  }, [onSplit, request])

  const handleApprove = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      onConfirmAction(e, 'approve', request.id)
    },
    [onConfirmAction, request.id]
  )

  const handleDecline = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      onConfirmAction(e, 'decline', request.id)
    },
    [onConfirmAction, request.id]
  )

  return (
    <div className={LOOK.columns}>
      <div className={LOOK.cell}>
        <input
          type="checkbox"
          checked={isSelected}
          onChange={handleToggleSelection}
          className="rounded"
        />
        {/* The row's own click-to-expand affordance (a real, native button — see
            kindred#2094/#2095 house style) rather than a click handler on the
            surrounding row div. Living in the "checkbox+expand" column matches
            this grid's own column comment in index.css. */}
        <button
          type="button"
          data-testid="request-row-expand-button"
          onClick={handleExpandRow}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? 'Collapse request details' : 'Expand request details'}
          className="text-muted-foreground hover:text-foreground hover:bg-muted rounded p-0.5 transition-colors"
        >
          {isExpanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
      <div className={LOOK.cellName}>
        <button
          onClick={handleSelectRequester}
          className="hover:text-primary cursor-pointer truncate text-left font-medium transition-colors hover:underline"
          title="View camper details"
        >
          {requester
            ? `${requester.first_name || ''} ${requester.last_name || ''}`
            : `Person ${request.requester_id}`}
          {requester?.grade != null && requester.grade > 0 && (
            <span className="text-muted-foreground ml-1 text-xs font-normal">
              ({formatGradeOrdinal(requester.grade)})
            </span>
          )}
        </button>
        {request.is_reciprocal && (
          <Chip
            shape="full-1.5x0.5-10-m"
            tone="forest-100.forest-700.d-forest-900_50.forest-300"
            className="flex-shrink-0"
          >
            mutual
          </Chip>
        )}
      </div>
      <div className={LOOK.cellPlain}>
        <EditableRequestTarget
          requestType={request.request_type}
          currentPersonId={request.requestee_id}
          agePreferenceTarget={request.age_preference_target}
          sessionId={sessionId}
          year={year}
          requesterCmId={request.requester_id}
          onChange={handleTargetChange}
          originalText={request.original_text}
          requestedPersonName={request.requested_person_name}
          parseNotes={request.parse_notes}
          onViewCamper={handleViewCamper}
          personMap={personMap}
          sessionName={sessionName}
        />
        {requestee?.grade != null && requestee.grade > 0 && (
          <span className="text-muted-foreground ml-1 text-xs">
            ({formatGradeOrdinal(requestee.grade)})
          </span>
        )}
      </div>
      <div className={LOOK.cellPlain}>
        <EditableRequestType value={request.request_type} onChange={handleTypeChange} />
      </div>
      <div className={LOOK.cellMid}>
        <Chip shape="full-2x1-xs-m+flex" tone={confidenceChipTone(request.confidence_score)}>
          {getConfidenceIndicator(request.confidence_score)}
          {(request.confidence_score * 100).toFixed(0)}%
        </Chip>
      </div>
      <div className={LOOK.cellStack}>
        {getStatusBadge(request.status)}
        {shouldShowReasonInStatus(request.status, request.disposition_reason) && (
          <span
            data-testid="status-reason-line"
            className="text-muted-foreground max-w-full truncate text-[11px]"
          >
            {formatReason(request.disposition_reason)}
          </span>
        )}
      </div>
      <div className={LOOK.cellEnd}>
        <div className="flex min-w-[100px] items-center justify-end gap-1">
          {hasMultipleSources && (
            <button
              onClick={handleSplit}
              className="rounded-lg p-1.5 text-amber-600 opacity-80 transition-colors hover:bg-amber-100 hover:opacity-100 dark:text-amber-400 dark:hover:bg-amber-900/30"
              title="Split merged request"
            >
              <Scissors className="h-4 w-4" />
            </button>
          )}
          <button
            onClick={handleApprove}
            className="hover:bg-forest-100 dark:hover:bg-forest-900/30 text-forest-600 dark:text-forest-400 rounded-lg p-1.5 opacity-80 transition-colors hover:opacity-100"
            title="Approve"
          >
            <CheckCircle className="h-4 w-4" />
          </button>
          <button
            onClick={handleDecline}
            className="hover:bg-destructive/10 text-destructive rounded-lg p-1.5 opacity-80 transition-colors hover:opacity-100"
            title="Reject"
          >
            <XCircle className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  )
}

export default memo(RequestRowDesktop)
