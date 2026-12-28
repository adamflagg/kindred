import { useState, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { GitMerge, AlertCircle, User, HelpCircle } from 'lucide-react'
import { formatSourceField } from '../utils/formatSourceField'
import { REQUEST_TYPE_OPTIONS, requestTypeLabel } from '../utils/requestTypeLabel'
import { Modal } from '../kit/Modal'
import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'
import { BunkRequestsRequestTypeOptions } from '../types/pocketbase-types'
import { pb } from '../lib/pocketbase'
import { useApiWithAuth } from '../hooks/useApiWithAuth'
import { invalidateRequestQueries } from '../utils/queryKeys'
import { NightlyDeclineLine } from './NightlyDeclineLine'
import { Spinner } from '../kit/States'
import { NativeSelect } from '../kit/NativeSelect'
import { Chip } from '../kit/Chip'
import { Radio } from '../kit/Checkbox'
import { KIT_BTN, KIT_BTN2, KIT_FIELD_LABEL } from '../kit/tokens'

export interface MergeOffer {
  /** The request whose camper to keep. */
  targetId: string
  type: BunkRequestsRequestTypeOptions
  /** Staff just picked that camper. A pick approves a request, so the merged one is approved. */
  approve: boolean
}

interface MergeRequestsModalProps {
  isOpen: boolean
  onClose: () => void
  requests: BunkRequestsResponse[]
  /** What an edit that led here asked for, offered first. The requests are still as they were before it. */
  offer?: MergeOffer | undefined
  onMergeComplete: () => void
  /**
   * Per-open nonce from kindred#2541's useRetainedDialog (kindred#2538).
   *
   * Load-bearing for CORRECTNESS here, not just for tidiness. Always-mounted,
   * `selectedTargetId` below is a `useState(requests[0]…)` initializer that
   * runs ONCE at mount and never re-derives -- so a second open on a different
   * pair would keep the first pair's target and Merge would POST a
   * `keep_target_from` that is no longer on screen.
   */
  nonce?: number
  /** Modal's afterLeave, so the parent can release its retained snapshot. */
  afterLeave?: () => void
}

interface MergeResponse {
  merged_request_id: string
  merged_request_ids: string[]
  source_fields: string[]
  confidence_score: number
}

export default function MergeRequestsModal({
  isOpen,
  nonce,
  onClose,
  afterLeave,
  ...body
}: MergeRequestsModalProps) {
  // Thin shell owning the chrome; every useState lives in the body below,
  // keyed by the nonce so each open remounts it fresh. The key goes on the
  // CONTENT and never on <Modal> -- remounting the chrome mid-leave would snap
  // the fading dialog away instead of fading it (kindred#2541).
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      // Spread rather than passed straight through: tsconfig sets
      // exactOptionalPropertyTypes, so an explicit `undefined` is not
      // assignable to Modal's `afterLeave?: () => void`.
      {...(afterLeave !== undefined && { afterLeave })}
      title="Merge Requests"
      size="lg"
    >
      <MergeRequestsForm key={nonce} isOpen={isOpen} onClose={onClose} {...body} />
    </Modal>
  )
}

type MergeRequestsFormProps = Omit<MergeRequestsModalProps, 'nonce' | 'afterLeave'>

function MergeRequestsForm({
  isOpen,
  onClose,
  requests,
  offer,
  onMergeComplete,
}: MergeRequestsFormProps) {
  const queryClient = useQueryClient()
  const { fetchWithAuth } = useApiWithAuth()
  const [selectedTargetId, setSelectedTargetId] = useState<string>(
    offer?.targetId ?? requests[0]?.id ?? ''
  )
  // The type of the request being kept, until staff pick one. The merge saves it, so it must not stay on the
  // first request's type when they keep the other.
  const [pickedType, setPickedType] = useState<BunkRequestsRequestTypeOptions | null>(
    offer?.type ?? null
  )
  const finalType =
    pickedType ??
    requests.find((r) => r.id === selectedTargetId)?.request_type ??
    BunkRequestsRequestTypeOptions.bunk_with
  // The approval is for the camper just picked, so it goes if staff keep the other request's camper instead.
  const approves = offer?.approve === true && selectedTargetId === offer.targetId
  const selected = requests.find((r) => r.id === selectedTargetId)
  const selectedStatus = selected?.status
  const [error, setError] = useState<string | null>(null)

  // Compute combined source fields preview
  const combinedSourceFields = [...new Set(requests.map((r) => r.source_field).filter(Boolean))]

  // Get unique requestee IDs that are positive (resolved) for person lookup
  const requesteeIds = useMemo(() => {
    return [
      ...new Set(
        requests
          .map((r) => r.requestee_id)
          .filter((id): id is number => typeof id === 'number' && id > 0)
      ),
    ]
  }, [requests])

  // Fetch person data for resolved targets
  const { data: persons = [] } = useQuery({
    queryKey: ['persons-for-merge', requesteeIds, requests[0]?.year],
    queryFn: async () => {
      if (requesteeIds.length === 0) return []
      const year = requests[0]?.year
      if (!year) return []

      const filter = `(${requesteeIds.map((id) => `cm_id = ${id}`).join(' || ')}) && year = ${year}`
      return pb.collection<PersonsResponse>('persons').getFullList({ filter })
    },
    // Gated on `isOpen` too (kindred#2538), as defence in depth rather than
    // as the primary guard. The primary guard is structural: <Modal
    // isOpen={false}> renders no children, so this body is not mounted while
    // the dialog is closed and the query cannot run. What `isOpen` adds is the
    // EXIT-FADE window -- the body stays mounted for the leave with isOpen
    // already false, and this stops a `requests` change landing in that window
    // from starting a lookup for a dialog on its way out.
    enabled: isOpen && requesteeIds.length > 0,
  })

  const personMap = useMemo(() => {
    return new Map(persons.map((p) => [p.cm_id, p]))
  }, [persons])

  // Helper to render target display
  const renderTarget = (request: BunkRequestsResponse) => {
    const requesteeId = request.requestee_id
    const requestedName = request.requested_person_name

    // Resolved: positive ID with person lookup
    if (requesteeId && requesteeId > 0) {
      const person = personMap.get(requesteeId)
      if (person) {
        return (
          <span className="flex items-center gap-1.5">
            <User className="text-forest-600 dark:text-forest-400 h-3.5 w-3.5" />
            <span className="text-forest-700 dark:text-forest-300 font-medium">
              {person.first_name} {person.last_name}
            </span>
          </span>
        )
      }
      // Person not found in lookup, show ID
      return (
        <span className="text-muted-foreground flex items-center gap-1.5">
          <User className="h-3.5 w-3.5" />
          Person #{requesteeId}
        </span>
      )
    }

    // Placeholder: negative ID (AI-generated placeholder)
    if (requesteeId && requesteeId < 0) {
      return (
        <span className="flex items-center gap-1.5">
          <HelpCircle className="h-3.5 w-3.5 text-amber-500" />
          <span className="text-amber-700 italic dark:text-amber-300">
            {requestedName || 'Unknown'}{' '}
            <span className="text-muted-foreground text-xs">(unresolved)</span>
          </span>
        </span>
      )
    }

    // Unresolved: no ID, just the parsed name
    if (requestedName) {
      return (
        <span className="flex items-center gap-1.5">
          <HelpCircle className="h-3.5 w-3.5 text-amber-500" />
          <span className="text-amber-700 italic dark:text-amber-300">
            {requestedName} <span className="text-muted-foreground text-xs">(unresolved)</span>
          </span>
        </span>
      )
    }

    // No target at all
    return <span className="text-muted-foreground italic">No target</span>
  }

  // Merge mutation
  const mergeMutation = useMutation({
    mutationFn: async () => {
      const response = await fetchWithAuth('/api/requests/merge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          request_ids: requests.map((r) => r.id),
          keep_target_from: selectedTargetId,
          final_type: finalType,
          ...(approves && { status: 'resolved' }),
        }),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.detail ?? 'Merge failed')
      }

      return response.json() as Promise<MergeResponse>
    },
    onSuccess: () => {
      // Merge rewrites source linkages between rows — invalidate aux keys too.
      invalidateRequestQueries(queryClient, { includeSourceLinks: true })
      onMergeComplete()
      onClose()
    },
    onError: (err: Error) => {
      setError(err.message)
    },
  })

  const handleMerge = () => {
    setError(null)
    mergeMutation.mutate()
  }

  // The old `if (!isOpen) return null` was DEAD code — RequestReviewPanel
  // gates this component's mount, so when mounted, isOpen is always true.
  // Deleted (spec 1c tier 1) because it would silently defeat kindred#2529's
  // parent conversion: a parent that keeps this mounted to let the exit
  // fade play would find the guard unmounting Modal anyway.

  return (
    <>
      <div className="space-y-6">
        {/* Error display */}
        {error && (
          <div className="bg-destructive/10 border-destructive/20 text-destructive flex items-center gap-2 rounded-lg border p-3">
            <AlertCircle className="h-4 w-4" />
            <span className="text-sm">Error: {error}</span>
          </div>
        )}

        {/* Side-by-side comparison */}
        <div>
          <h3 className="mb-3 text-sm font-medium">Select which request's target to keep:</h3>
          <div className="grid gap-4 md:grid-cols-2">
            {requests.map((request, index) => (
              <label
                key={request.id}
                className={`relative cursor-pointer rounded-lg border p-4 transition-colors ${
                  selectedTargetId === request.id
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                }`}
              >
                {/* KEPT (kindred#2379): a real native radio, not AT
                    scaffolding — `sr-only` hides its default browser
                    rendering while the card `<label>` stays the visible,
                    clickable control. Deleting the class puts a raw radio
                    button next to the card. */}
                <Radio
                  name="targetRequest"
                  value={request.id}
                  checked={selectedTargetId === request.id}
                  onChange={(e) => setSelectedTargetId(e.target.value)}
                  look="hidden"
                />
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground text-xs font-semibold">
                      Request {index + 1}
                    </span>
                    {selectedTargetId === request.id && (
                      <Chip shape="pill" tone="solid">
                        Selected
                      </Chip>
                    )}
                  </div>
                  <div className="text-sm">
                    <span className="font-medium">Target:</span> {renderTarget(request)}
                  </div>
                  <div className="text-sm">
                    <span className="font-medium">Type:</span>{' '}
                    <span className="text-muted-foreground">
                      {requestTypeLabel(request.request_type)}
                    </span>
                  </div>
                  <div className="text-sm">
                    <span className="font-medium">Source:</span>{' '}
                    <span className="text-muted-foreground">
                      {formatSourceField(request.source_field)}
                    </span>
                  </div>
                  <div className="text-sm">
                    <span className="font-medium">Confidence:</span>{' '}
                    <span className="text-muted-foreground">
                      {(request.confidence_score * 100).toFixed(0)}%
                    </span>
                  </div>
                  {request.original_text && (
                    <div className="text-sm">
                      <span className="font-medium">Original:</span>{' '}
                      <span className="text-muted-foreground text-xs italic">
                        "{request.original_text}"
                      </span>
                    </div>
                  )}
                </div>
              </label>
            ))}
          </div>
        </div>

        {/* Final type selection */}
        <div>
          <label htmlFor="final-type" className={`${KIT_FIELD_LABEL} mb-2`}>
            Final Request Type:
          </label>
          <NativeSelect
            look="field"
            id="final-type"
            aria-label="Final request type"
            value={finalType}
            onChange={(e) => setPickedType(e.target.value as BunkRequestsRequestTypeOptions)}
            className="w-full"
          >
            {REQUEST_TYPE_OPTIONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
          <NightlyDeclineLine
            requestType={finalType}
            requesterId={selected?.requester_id}
            requesteeId={selected?.requestee_id}
            sessionId={selected?.session_id}
            year={selected?.year}
            className="mt-2"
          />
        </div>

        {/* Combined source fields preview */}
        <div>
          <h3 className="mb-2 text-sm font-medium">Combined Source Fields:</h3>
          <div className="bg-muted/50 rounded-lg p-3">
            {combinedSourceFields.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {combinedSourceFields.map((field) => (
                  <Chip key={field} shape="pill" tone="ok">
                    {formatSourceField(field)}
                  </Chip>
                ))}
              </div>
            ) : (
              <span className="text-muted-foreground text-sm">No source fields</span>
            )}
          </div>
        </div>

        {/* Only after a camper pick: any other merge keeps the selected request's status, as it always has. */}
        {offer?.approve && (
          <p className="text-sm">
            {approves
              ? 'The merged request will be approved, because you just picked this camper.'
              : `The merged request will be ${selectedStatus === 'resolved' ? 'approved' : selectedStatus}, as the request you selected is now.`}
          </p>
        )}

        {/* Actions */}
        <div className="border-border flex justify-end gap-3 border-t pt-4">
          <button type="button" onClick={onClose} className={KIT_BTN2}>
            Cancel
          </button>
          <button
            type="button"
            onClick={handleMerge}
            disabled={mergeMutation.isPending}
            className={KIT_BTN}
          >
            {mergeMutation.isPending ? (
              <>
                <Spinner size="4" />
                Merging...
              </>
            ) : (
              <>
                <GitMerge className="h-4 w-4" />
                Merge Requests
              </>
            )}
          </button>
        </div>
      </div>
    </>
  )
}
