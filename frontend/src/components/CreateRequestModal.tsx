import { useId, useRef, useState, type Ref } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from '../kit/toast'
import { MessageSquarePlus, Search } from 'lucide-react'
import { pb } from '../lib/pocketbase'
import {
  BunkRequestsRequestTypeOptions,
  BunkRequestsStatusOptions,
  type BunkRequestsResponse,
} from '../types/pocketbase-types'
import { DialogHead } from '../kit/DialogHead'
import { Modal } from '../kit/Modal'
import { invalidateRequestQueries, queryKeys } from '../utils/queryKeys'
import { useStillShown } from '../hooks/useStillShown'
import { useSessionCamperPersons, type SessionCamperPerson } from '../hooks/useSessionCamperPersons'
import { matchesPersonName, nameWithNickname } from '../utils/nickname'
import { findRepeatedRequest, saveRefusedWords } from '../utils/requestRepeats'
import { RepeatedRequestDialog } from './RepeatedRequestDialog'
import { inAllGenderCabin } from './requestEditableHelpers'
import { FailedLine } from '../kit/QueryGuard'
import { ErrorPanel, LoadingBlock, Spinner } from '../kit/States'
import { Picker } from '../kit/Picker'
import { REQUEST_TYPE_OPTIONS } from '../utils/requestTypeLabel'
import { SearchResults, SearchResultsEmpty, SearchResultsRow } from '../kit/SearchPanel'
import {
  KIT_BTN,
  KIT_BTN2,
  KIT_FIELD_AREA,
  KIT_FIELD_GLYPH,
  KIT_FIELD_LABEL,
  KIT_FIELD_SEARCH,
} from '../kit/tokens'

interface CreateRequestModalProps {
  sessionId: number
  year: number
  /** Opened from a camper: their name stands there already, and the cursor is in the next field. */
  requesterCmId?: number | undefined
  onClose: () => void
  /**
   * kindred#2538 tier 2b. The dialog is ALWAYS MOUNTED so ui/Modal's 150ms
   * leave transition has something to fade; the parent drives this flag
   * instead of unmounting on the close frame.
   *
   * Optional and defaulting to TRUE, matching NewScenarioModal: an
   * unconverted call site keeps its old conditional-mount behaviour, so the
   * degradation for a missed site is "no fade" rather than "a modal appears".
   */
  isOpen?: boolean
  /**
   * Per-open nonce from kindred#2541's useRetainedDialog. Bumping it wipes
   * every field, which is what an unmount used to do for free.
   */
  nonce?: number
}

type RequestType = 'bunk_with' | 'not_bunk_with' | 'age_preference'

const AGE_PREFERENCES = [
  { value: 'older', label: 'Older kids (same grade + one above)' },
  { value: 'younger', label: 'Younger kids (same grade + one below)' },
] as const

const fullName = (camper: SessionCamperPerson) => `${camper.first_name} ${camper.last_name}`

/** A camper of the session, looked up by name. Picking one closes the names; typing over it looks again. */
function CamperField({
  label,
  typed,
  onType,
  picked,
  onPick,
  found,
  rowText,
  ref,
}: {
  readonly label: string
  readonly typed: string
  readonly onType: (typed: string) => void
  readonly picked: SessionCamperPerson | null
  readonly onPick: (camper: SessionCamperPerson) => void
  readonly found: readonly SessionCamperPerson[]
  readonly rowText: (camper: SessionCamperPerson) => string
  readonly ref?: Ref<HTMLInputElement>
}) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className={`${KIT_FIELD_LABEL} mb-2`}>
        {label}
      </label>
      <div className="relative">
        <Search className={KIT_FIELD_GLYPH} />
        <input
          id={id}
          ref={ref}
          type="text"
          autoComplete="off"
          placeholder="Search for a camper..."
          value={picked ? fullName(picked) : typed}
          onChange={(e) => onType(e.target.value)}
          className={`${KIT_FIELD_SEARCH} w-full`}
        />
      </div>
      {typed && !picked && (
        <SearchResults>
          {found.length === 0 ? (
            <SearchResultsEmpty>No campers found</SearchResultsEmpty>
          ) : (
            found.slice(0, 10).map((camper) => (
              <SearchResultsRow key={camper.id} onClick={() => onPick(camper)} picked={false}>
                {rowText(camper)}
              </SearchResultsRow>
            ))
          )}
        </SearchResults>
      )}
    </div>
  )
}

/** "Add a request": what a family told staff, typed in by hand. It counts like the family's form. */
export default function CreateRequestModal({
  sessionId,
  year,
  requesterCmId,
  onClose,
  isOpen = true,
  nonce,
}: CreateRequestModalProps) {
  const queryClient = useQueryClient()
  const [requestType, setRequestType] = useState<RequestType>('bunk_with')
  const [requesterSearch, setRequesterSearch] = useState('')
  const [targetSearch, setTargetSearch] = useState('')
  const [pickedRequester, setPickedRequester] = useState<SessionCamperPerson | null>(null)
  /** Staff typed over the camper the window was opened from. */
  const [otherRequester, setOtherRequester] = useState(false)
  const [selectedTarget, setSelectedTarget] = useState<SessionCamperPerson | null>(null)
  const [agePreferenceTarget, setAgePreferenceTarget] = useState<'older' | 'younger'>('older')
  const [notes, setNotes] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  /** The new request, held while staff decide about the one it would repeat. */
  const [held, setHeld] = useState<{
    request: Partial<BunkRequestsResponse>
    existing: BunkRequestsResponse
  } | null>(null)
  const stillShown = useStillShown(`${isOpen}-${nonce}-${sessionId}-${year}`)

  // kindred#2538's per-open reset, as a RENDER-TIME CORRECTION rather than
  // NewScenarioModal's `key={nonce}` on a split-out form body. The split does
  // not apply here and the reason is structural, not stylistic: this dialog's
  // footer is a `<Modal footer={…}>` PROP, and it reads four of the states
  // below (isSubmitting, campersLoading, selectedRequester, selectedTarget).
  // Modal renders `footer` OUTSIDE the scrollable content area, which is what
  // pins it — so moving these states into a keyed child would force the
  // buttons into `children` and leave them scrolling with the form. Keying the
  // shell instead is the one thing kindred#2541 forbids: it remounts the
  // fading <Modal> and snaps it away mid-leave.
  //
  // The correction is safe precisely where a remount would have been: all
  // the initializers below are static constants, so re-running them by hand
  // reproduces a fresh mount exactly. NewScenarioModal genuinely needed the
  // remount because its `copyFrom` default is DERIVED from a prop.
  //
  // Render-time, not an effect — React discards this render and re-renders
  // synchronously with the corrected state, so a reopen never paints the
  // abandoned draft for a frame. Same shape as `usePanelParty` and
  // `useRetainedDialog`'s `resetWhen`. Guarded on the nonce having actually
  // changed, or it loops.
  const [lastNonce, setLastNonce] = useState(nonce)
  if (nonce !== lastNonce) {
    setLastNonce(nonce)
    setRequestType('bunk_with')
    setRequesterSearch('')
    setTargetSearch('')
    setPickedRequester(null)
    setOtherRequester(false)
    setSelectedTarget(null)
    setAgePreferenceTarget('older')
    setNotes('')
    setIsSubmitting(false)
    setHeld(null)
  }

  // Fetch campers for this session.
  //
  // Gated on `isOpen` (kindred#2538): always-mounted, an ungated hook pulls
  // the FULL enrolled-attendee list on every RequestReviewPanel visit whether
  // or not this dialog is ever opened. The hook already accepts `enabled`;
  // `EditableRequestTarget` gates the same query the same way.
  const {
    data: campers = [],
    isLoading: campersLoading,
    isLoadingError: campersError,
    isRefetchError: campersStale,
    refetch: refetchCampers,
  } = useSessionCamperPersons(sessionId, year, { enabled: isOpen })

  const openedFrom = campers.find((camper) => camper.cm_id === requesterCmId)
  const selectedRequester = pickedRequester ?? (otherRequester ? null : (openedFrom ?? null))
  const requesterField = useRef<HTMLInputElement>(null)
  const targetField = useRef<HTMLInputElement>(null)
  const titleId = useId()

  // Filter campers based on search
  const filteredRequesters = campers.filter((camper) => {
    return matchesPersonName(camper, requesterSearch)
  })

  const filteredTargets = campers.filter((camper) => {
    if (!targetSearch) return true
    if (selectedRequester && camper.id === selectedRequester.id) return false // Can't request with self
    return matchesPersonName(camper, targetSearch)
  })
  const rowText = (camper: SessionCamperPerson) =>
    nameWithNickname(camper) + (inAllGenderCabin(camper, sessionId) ? ' • All-gender' : '')

  // The requester's own session: an all-gender camper's is not the page's, and the nightly sync declines a request
  // filed in a session its camper isn't in.
  const requestSessionId = selectedRequester?.session_cm_id ?? sessionId

  /** What the form asks for now, or null while somebody still has to be picked. */
  const requestAsked = (): Partial<BunkRequestsResponse> | null => {
    if (!selectedRequester) return null
    const request: Partial<BunkRequestsResponse> = {
      session_id: requestSessionId,
      year: year,
      requester_id: selectedRequester.cm_id,
      request_type: BunkRequestsRequestTypeOptions[requestType],
      status: BunkRequestsStatusOptions.resolved, // Manually created requests go directly to resolved
      confidence_score: 1.0, // Full confidence for manual entries
      source_field: 'manual', // Required field: what a family told us, typed in by hand
      original_text: notes.trim(), // the family's words; nothing when staff wrote nothing
      is_active: true, // Manually created requests are active
    }
    if (requestType === 'age_preference') {
      return {
        ...request,
        age_preference_target: agePreferenceTarget,
        metadata: { target: agePreferenceTarget },
      }
    }
    return selectedTarget && { ...request, requestee_id: selectedTarget.cm_id }
  }

  // Create request mutation
  const createRequestMutation = useMutation({
    mutationFn: (request: Partial<BunkRequestsResponse>) =>
      pb.collection<BunkRequestsResponse>('bunk_requests').create(request),
    onSuccess: () => {
      invalidateRequestQueries(queryClient)
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessionCampers(sessionId, year) })
      toast.success('Request added')
      onClose()
    },
    onError: (error) => {
      console.error('Failed to create request:', error)
      toast.error(
        saveRefusedWords(
          error,
          error instanceof Error ? error.message : 'Failed to add the request'
        )
      )
    },
  })

  const create = async (request: Partial<BunkRequestsResponse>) => {
    setHeld(null)
    setIsSubmitting(true)
    try {
      await createRequestMutation.mutateAsync(request)
    } catch {
      // Said by the mutation's own onError.
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSubmit = async () => {
    // Read once: the form and Cancel stay live while the server looks, and what it looked for is what is saved.
    const request = requestAsked()
    if (!request) return
    if (requestType !== 'age_preference' && selectedRequester) {
      setIsSubmitting(true)
      try {
        const existing = await findRepeatedRequest({
          requesterId: selectedRequester.cm_id,
          requesteeId: request.requestee_id,
          type: BunkRequestsRequestTypeOptions[requestType],
          sessionId: requestSessionId,
          year,
          sourceField: 'manual',
        })
        if (!stillShown()) return // closed since, so nothing is wanted any more
        if (existing) {
          setHeld({ request, existing })
          return
        }
      } catch (error) {
        // Not known to be the only one, so not saved.
        console.error('Failed to look for a repeated request', error)
        toast.error('Failed to add the request')
        return
      } finally {
        if (stillShown()) setIsSubmitting(false)
      }
    }
    await create(request)
  }

  const headerContent = (
    <DialogHead titleId={titleId} title="Add a request" icon={MessageSquarePlus}>
      For what a family tells you. It counts like their form.
    </DialogHead>
  )

  const footerContent = (
    <div className="border-border flex items-center justify-end gap-3 border-t p-6">
      <button onClick={onClose} className={KIT_BTN2}>
        Cancel
      </button>
      <button
        onClick={handleSubmit}
        disabled={
          isSubmitting ||
          campersLoading ||
          !selectedRequester ||
          (requestType !== 'age_preference' && !selectedTarget)
        }
        className={KIT_BTN}
      >
        {isSubmitting && <Spinner size="4" />}
        Add a request
      </button>
    </div>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      header={headerContent}
      footer={footerContent}
      size="lg"
      ariaLabelledBy={titleId}
      initialFocusRef={requesterCmId === undefined ? requesterField : targetField}
      noPadding
      scrollable
    >
      {held && (
        <RepeatedRequestDialog
          existing={held.existing}
          sourceField="manual"
          onCancel={() => setHeld(null)}
          onProceed={() => void create(held.request)}
        />
      )}
      <div className="p-6">
        {campersLoading ? (
          <LoadingBlock />
        ) : campersError ? (
          <ErrorPanel
            frame={false}
            title="Failed to load campers."
            detail="Please close and try again."
          />
        ) : (
          <div className="space-y-6">
            {campersStale && <FailedLine onRetry={() => void refetchCampers()} />}
            {/* Request Type */}
            <div>
              <div className={`${KIT_FIELD_LABEL} mb-2`}>Request Type</div>
              <Picker<RequestType>
                label="Request Type"
                size="field"
                fill
                value={requestType}
                options={REQUEST_TYPE_OPTIONS}
                onChange={(type) => {
                  // The type it already has is no change: the picked camper stays
                  if (type === requestType) return
                  setRequestType(type)
                  setSelectedTarget(null)
                  setTargetSearch('')
                }}
              />
            </div>

            <CamperField
              label="Camper"
              ref={requesterField}
              typed={requesterSearch}
              onType={(typed) => {
                setRequesterSearch(typed)
                setPickedRequester(null)
                setOtherRequester(true)
              }}
              picked={selectedRequester}
              onPick={setPickedRequester}
              found={filteredRequesters}
              rowText={rowText}
            />

            {requestType !== 'age_preference' && (
              <CamperField
                label={requestType === 'not_bunk_with' ? 'Apart from' : 'Friend'}
                ref={targetField}
                typed={targetSearch}
                onType={(typed) => {
                  setTargetSearch(typed)
                  setSelectedTarget(null)
                }}
                picked={selectedTarget}
                onPick={setSelectedTarget}
                found={filteredTargets}
                rowText={rowText}
              />
            )}

            {/* Age Preference Target */}
            {requestType === 'age_preference' && (
              <div>
                <div className={`${KIT_FIELD_LABEL} mb-2`}>Older or younger</div>
                <Picker<'older' | 'younger'>
                  label="Older or younger"
                  size="field"
                  fill
                  value={agePreferenceTarget}
                  options={AGE_PREFERENCES}
                  onChange={setAgePreferenceTarget}
                />
              </div>
            )}

            {/* Notes */}
            <div>
              <label htmlFor="create-request-notes" className={`${KIT_FIELD_LABEL} mb-2`}>
                What they said (optional)
              </label>
              <textarea
                id="create-request-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="In their words, as far as you remember"
                className={`${KIT_FIELD_AREA} w-full`}
              />
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
