import EditableRequestType from './EditableRequestType'
import EditableRequestTarget from './EditableRequestTarget'
import { Chip } from '../kit/Chip'
import { computeTypeUpdate, computeTargetUpdate } from './requestEditableHelpers'
import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'

export interface RequestEditableHeaderProps {
  request: BunkRequestsResponse
  year: number
  sessionId?: number | undefined
  sessionName?: string | undefined
  personMap?: Map<number, PersonsResponse> | undefined
  onUpdate: (updates: Partial<BunkRequestsResponse>) => void
  onViewCamper?: ((personCmId: number) => void) | undefined
  isCurrent?: boolean | undefined
}

export function RequestEditableHeader({
  request,
  year,
  sessionId,
  sessionName,
  personMap,
  onUpdate,
  onViewCamper,
  isCurrent,
}: RequestEditableHeaderProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <div>
        <EditableRequestType
          value={request.request_type}
          onChange={(newType) =>
            onUpdate(computeTypeUpdate(newType as BunkRequestsResponse['request_type']))
          }
        />
      </div>
      <span className="text-muted-foreground">→</span>
      <div>
        <EditableRequestTarget
          requestType={request.request_type}
          currentPersonId={request.requestee_id}
          agePreferenceTarget={request.age_preference_target}
          sessionId={sessionId ?? request.session_id}
          year={year}
          requesterCmId={request.requester_id}
          requestedPersonName={request.requested_person_name}
          personMap={personMap}
          sessionName={sessionName}
          onChange={(updates) => onUpdate(computeTargetUpdate(updates))}
          onViewCamper={onViewCamper}
        />
      </div>
      {request.is_reciprocal && (
        <Chip
          shape="full-1.5x0.5-10-m"
          tone="forest-100.forest-700.d-forest-900_50.forest-300"
          className="flex-shrink-0"
        >
          mutual
        </Chip>
      )}
      {isCurrent && (
        <Chip shape="full-1.5x0.5-10-m" tone="primary_15.primary.nodark">
          Viewing
        </Chip>
      )}
    </div>
  )
}

export default RequestEditableHeader
