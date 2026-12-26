import EditableRequestType from './EditableRequestType'
import EditableRequestTarget from './EditableRequestTarget'
import { Chip } from '../kit/Chip'
import { computeTypeUpdate, computeTargetUpdate, requestTargetText } from './requestEditableHelpers'
import { requestTypeLabel } from '../utils/requestTypeLabel'
import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'

export interface RequestEditableHeaderProps {
  request: BunkRequestsResponse
  year: number
  sessionId?: number | undefined
  sessionName?: string | undefined
  personMap?: Map<number, PersonsResponse> | undefined
  /** Left out for someone who can't change requests: the kind and the target are then plain text. */
  onUpdate?: ((updates: Partial<BunkRequestsResponse>) => void) | undefined
  onViewCamper?: ((personCmId: number) => void) | undefined
  isCurrent?: boolean | undefined
}

function RequestText({
  request,
  personMap,
}: Pick<RequestEditableHeaderProps, 'request' | 'personMap'>) {
  const target = requestTargetText(
    {
      requestType: request.request_type,
      requesteeId: request.requestee_id,
      requestedPersonName: request.requested_person_name,
      agePreferenceTarget: request.age_preference_target,
    },
    personMap
  )
  return (
    <>
      <span>{requestTypeLabel(request.request_type)}</span>
      {target && (
        <>
          <span className="text-muted-foreground">→</span>
          <span
            className={
              request.request_type === 'not_bunk_with'
                ? 'text-red-600 [text-shadow:0_0_8px_rgba(239,68,68,0.4)] dark:text-red-400'
                : undefined
            }
          >
            {target}
          </span>
        </>
      )}
    </>
  )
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
      {onUpdate ? (
        <>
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
        </>
      ) : (
        <RequestText request={request} personMap={personMap} />
      )}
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
