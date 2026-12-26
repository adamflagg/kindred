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
import { Checkbox } from '../kit/Checkbox'
import { BUTTON_LOOK } from '../kit/buttonLooks'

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
  if (score >= CONFIDENCE_RESOLVED) return 'ok'
  if (score >= 0.5) return 'amber'
  return 'stone'
}

function getConfidenceIndicator(score: number) {
  if (score >= CONFIDENCE_AUTO_ACCEPT) return <CheckCheck />
  if (score >= CONFIDENCE_RESOLVED) return <CheckCircle />
  return null
}

function getStatusBadge(status: string) {
  switch (status) {
    case 'pending':
      return (
        <Chip shape="pill" tone="amber">
          Pending
        </Chip>
      )
    case 'resolved':
      return (
        <Chip shape="pill" tone="ok">
          Resolved
        </Chip>
      )
    case 'declined':
      return (
        <Chip shape="pill" tone="stone">
          Declined
        </Chip>
      )
    default:
      return (
        <Chip shape="pill" tone="stone">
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
        <Checkbox checked={isSelected} onChange={handleToggleSelection} look="rounded" />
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
          className={BUTTON_LOOK.mutedIconXxs}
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
          className={BUTTON_LOOK.nameLinkCut}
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
          <Chip shape="pill" tone="ok">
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
        <Chip shape="pill" tone={confidenceChipTone(request.confidence_score)}>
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
              className={BUTTON_LOOK.amberIconSm}
              title="Split merged request"
            >
              <Scissors className="h-4 w-4" />
            </button>
          )}
          <button
            onClick={handleApprove}
            className={BUTTON_LOOK.forestIconSmRequestRowDesktop}
            title="Approve"
          >
            <CheckCircle className="h-4 w-4" />
          </button>
          <button
            onClick={handleDecline}
            className={BUTTON_LOOK.dangerIconSmRequestRowDesktop}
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
