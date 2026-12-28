import { formatDateLook } from '../kit/dateFormats'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Scissors, AlertCircle, User, HelpCircle, Star } from 'lucide-react'
import { Modal, ModalBody } from '../kit/Modal'
import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'
import { pb } from '../lib/pocketbase'
import { useApiWithAuth } from '../hooks/useApiWithAuth'
import { invalidateRequestQueries } from '../utils/queryKeys'
import { Spinner, StateLine } from '../kit/States'
import { FailedLine } from '../kit/QueryGuard'
import { Chip } from '../kit/Chip'
import { Checkbox } from '../kit/Checkbox'
import { KIT_BTN, KIT_BTN2, KIT_NOTE_SCROLL } from '../kit/tokens'
import { unreadWords } from '../utils/failedReads'
import { formatSourceField } from '../utils/formatSourceField'
import { requestTypeLabel } from '../utils/requestTypeLabel'
import { ageWishText } from './requestEditableHelpers'

interface SourceLinkData {
  original_request_id: string
  source_field: string
  original_content?: string | undefined
  created?: string | undefined
  parse_notes?: string | undefined
  is_primary?: boolean | undefined
  // Additional fields for absorbed request display
  requested_person_name?: string | undefined
  requestee_id?: number | undefined
  request_type?: string | undefined
  age_preference_target?: string | undefined
}

interface SplitRequestModalProps {
  isOpen: boolean
  onClose: () => void
  /**
   * NOT nullable, and kindred#2538's ⛔ section is why it must stay that way.
   *
   * That section refutes widening this to `BunkRequestsResponse | null` plus
   * an `if (!request) return null` guard: the body below dereferences
   * `request` at RENDER time, before any guard line runs, and hoisting the guard above the hooks makes the hook count
   * conditional ("Rendered more hooks than during the previous render").
   *
   * The conversion sidesteps the whole problem instead of solving it. The
   * parent gates on `useRetainedDialog`'s retained SNAPSHOT
   * (`splitDialog.data !== null`), which is non-null for as long as the dialog
   * is mounted -- including throughout the exit fade. So this prop is never
   * null while mounted and none of those dereferences need guarding. Do not
   * "fix" this by making it nullable.
   */
  request: BunkRequestsResponse
  sourceLinks: SourceLinkData[]
  isLoadingSourceLinks?: boolean
  /** The merged requests could not be read, so `sourceLinks` holds only the one being split. */
  sourceLinksFailed?: boolean
  /** Their last refresh failed: one merged in since may be missing. */
  sourceLinksStale?: boolean
  /** The kept request's own source could not be read, and nothing else tells it. */
  ownSourceFailed?: boolean
  onRetrySources?: (() => void) | undefined
  onSplitComplete: () => void
  /**
   * Per-open nonce from kindred#2541's useRetainedDialog (kindred#2538). The
   * remount is what clears a failed split's error banner, which would
   * otherwise greet the next open.
   */
  nonce?: number
  /** Modal's afterLeave, so the parent can release its retained snapshot. */
  afterLeave?: () => void
}

interface SplitSourceConfig {
  original_request_id: string
}

interface SplitResponse {
  original_request_id: string
  restored_request_ids: string[]
  updated_source_fields: string[]
}

export default function SplitRequestModal({
  isOpen,
  nonce,
  onClose,
  afterLeave,
  ...body
}: SplitRequestModalProps) {
  // Thin shell owning the chrome; the state lives in the body, keyed by the
  // nonce so every open remounts it fresh. The key goes on the CONTENT and
  // never on <Modal> — remounting the chrome mid-leave would snap the fading
  // dialog away instead of fading it (kindred#2541).
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      // Spread: tsconfig sets exactOptionalPropertyTypes, so an explicit
      // `undefined` is not assignable to Modal's `afterLeave?: () => void`.
      {...(afterLeave !== undefined && { afterLeave })}
      title="Split Request"
      size="lg"
    >
      <SplitRequestForm key={nonce} onClose={onClose} {...body} />
    </Modal>
  )
}

type SplitRequestFormProps = Omit<SplitRequestModalProps, 'isOpen' | 'nonce' | 'afterLeave'>

function SplitRequestForm({
  onClose,
  request,
  sourceLinks,
  isLoadingSourceLinks = false,
  sourceLinksFailed = false,
  sourceLinksStale = false,
  ownSourceFailed = false,
  onRetrySources,
  onSplitComplete,
}: SplitRequestFormProps) {
  const queryClient = useQueryClient()
  const { fetchWithAuth } = useApiWithAuth()
  // Ticks staff removed. Every other merged-in request is ticked, so the list may arrive after the
  // window opens, or reload, without losing the default or undoing a choice.
  const [untickedSources, setUntickedSources] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)

  const selectedSources = new Set(
    sourceLinks
      .filter((link) => !link.is_primary && !untickedSources.has(link.original_request_id))
      .map((link) => link.original_request_id)
  )

  // Get current source fields from request
  // source_fields may be an array if the request was merged
  const currentSourceFields = (request as unknown as { source_fields?: string[] })
    .source_fields ?? [request.source_field]

  // Fetch person data for resolved target
  const requesteeId = request.requestee_id
  const { data: targetPerson } = useQuery({
    queryKey: ['person-for-split', requesteeId, request.year],
    queryFn: async () => {
      if (!requesteeId || requesteeId <= 0) return null
      const year = request.year
      if (!year) return null

      const filter = `cm_id = ${requesteeId} && year = ${year}`
      const results = await pb.collection<PersonsResponse>('persons').getFullList({ filter })
      return results[0] ?? null
    },
    enabled: !!requesteeId && requesteeId > 0,
  })

  // Helper to render target display
  const renderTarget = () => {
    if (request.request_type === 'age_preference') {
      return <span className="font-medium">{ageWishText(request.age_preference_target)}</span>
    }

    const requestedName = request.requested_person_name

    // Resolved: positive ID with person lookup
    if (requesteeId && requesteeId > 0) {
      if (targetPerson) {
        return (
          <span className="flex items-center gap-1.5">
            <User className="text-forest-600 dark:text-forest-400 h-3.5 w-3.5" />
            <span className="text-forest-700 dark:text-forest-300 font-medium">
              {targetPerson.first_name} {targetPerson.last_name}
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

  // Toggle source selection
  const toggleSource = (originalRequestId: string) => {
    const newUnticked = new Set(untickedSources)
    if (newUnticked.has(originalRequestId)) {
      newUnticked.delete(originalRequestId)
    } else {
      newUnticked.add(originalRequestId)
    }
    setUntickedSources(newUnticked)
  }

  // Split mutation
  const splitMutation = useMutation({
    mutationFn: async () => {
      const splitSources: SplitSourceConfig[] = Array.from(selectedSources).map((origId) => ({
        original_request_id: origId,
      }))

      const response = await fetchWithAuth('/api/requests/split', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          request_id: request.id,
          split_sources: splitSources,
        }),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.detail ?? 'Split failed')
      }

      return response.json() as Promise<SplitResponse>
    },
    onSuccess: () => {
      // Split rewrites source linkages between rows — invalidate aux keys too.
      invalidateRequestQueries(queryClient, { includeSourceLinks: true })
      onSplitComplete()
      onClose()
    },
    onError: (err: Error) => {
      setError(err.message)
      // It may be refused because someone else split or merged since this list was read.
      invalidateRequestQueries(queryClient, { includeSourceLinks: true })
    },
  })

  const handleSplit = () => {
    setError(null)
    splitMutation.mutate()
  }

  const canSplit = selectedSources.size > 0 && !splitMutation.isPending

  // The old `if (!isOpen) return null` was DEAD code — RequestReviewPanel
  // gates this component's mount, so when mounted, isOpen is always true.
  // Deleted (spec 1c tier 1); see MergeRequestsModal for why keeping it
  // would defeat kindred#2529's parent conversion.

  return (
    <>
      <ModalBody look="sections" errorBelow={!!error}>
        {/* Current request info */}
        <div className="bg-muted/30 rounded-lg p-4">
          <h3 className="mb-2 text-sm font-medium">Current Request</h3>
          <div className="mb-1 text-sm">
            <span className="text-foreground font-medium">Target:</span> {renderTarget()}
          </div>
          <div className="text-muted-foreground text-sm">
            <span className="text-foreground font-medium">Type:</span>{' '}
            {requestTypeLabel(request.request_type)}
          </div>
          <div className="text-muted-foreground text-sm">
            <span className="text-foreground font-medium">Source Fields:</span>{' '}
            {Array.isArray(currentSourceFields)
              ? currentSourceFields.map(formatSourceField).join(', ')
              : formatSourceField(currentSourceFields)}
          </div>
          {request.original_text && (
            <div className={`text-muted-foreground mt-1 text-sm ${KIT_NOTE_SCROLL}`}>
              <span className="text-foreground font-medium">Original:</span>{' '}
              <span className="text-xs italic">"{request.original_text}"</span>
            </div>
          )}
        </div>

        {/* Source selection */}
        <div>
          <h3 className="mb-3 text-sm font-medium">Select sources to split off:</h3>
          <div className="space-y-3">
            {sourceLinks.map((link) => {
              const isSelected = selectedSources.has(link.original_request_id)
              const isPrimary = link.is_primary === true
              return (
                <div
                  key={link.original_request_id}
                  className={`rounded-lg border p-4 transition-colors ${
                    isPrimary
                      ? 'border-border bg-muted/20 opacity-60'
                      : isSelected
                        ? 'border-primary bg-primary/5'
                        : 'border-border'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id={`source-${link.original_request_id}`}
                      checked={isSelected}
                      onChange={() => toggleSource(link.original_request_id)}
                      disabled={isPrimary}
                      look={isPrimary ? 'roundedLocked' : 'rounded'}
                      className="mt-1"
                    />
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor={`source-${link.original_request_id}`}
                          className={`text-sm font-medium ${isPrimary ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                        >
                          {link.request_type === 'age_preference' ? (
                            <>
                              {ageWishText(link.age_preference_target)}{' '}
                              <span className="text-muted-foreground text-xs">
                                ({formatSourceField(link.source_field)})
                              </span>
                            </>
                          ) : link.requested_person_name ? (
                            <span className="flex items-center gap-1.5">
                              <User className="text-forest-600 dark:text-forest-400 h-3.5 w-3.5" />
                              {link.requested_person_name}
                              <span className="text-muted-foreground text-xs">
                                ({formatSourceField(link.source_field)})
                              </span>
                            </span>
                          ) : (
                            formatSourceField(link.source_field)
                          )}
                        </label>
                        {isPrimary && (
                          <Chip shape="pill" tone="amber">
                            <Star className="h-3 w-3" />
                            Primary (cannot split)
                          </Chip>
                        )}
                      </div>
                      {link.original_content && (
                        <p
                          className={`text-muted-foreground mt-1 text-sm italic ${KIT_NOTE_SCROLL}`}
                        >
                          &quot;{link.original_content}&quot;
                        </p>
                      )}
                      {link.parse_notes && (
                        <p
                          className={`text-muted-foreground bg-muted/50 mt-1 rounded px-2 py-1 text-xs ${KIT_NOTE_SCROLL}`}
                        >
                          <span className="font-medium">AI Notes:</span> {link.parse_notes}
                        </p>
                      )}
                      {link.created && (
                        <span className="text-muted-foreground mt-1 block text-xs">
                          Added: {formatDateLook(new Date(link.created), 'usMonthDayYear')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {isLoadingSourceLinks && (
            <StateLine loading as="div">
              Loading source links...
            </StateLine>
          )}

          {(sourceLinksFailed || ownSourceFailed || sourceLinksStale) && (
            <FailedLine onRetry={onRetrySources} className="mt-2">
              {sourceLinksFailed
                ? "Couldn't load the merged requests."
                : ownSourceFailed
                  ? unreadWords("Couldn't load this request's own source.", sourceLinksStale)
                  : undefined}
            </FailedLine>
          )}

          {!isLoadingSourceLinks && !sourceLinksFailed && sourceLinks.length === 0 && (
            <StateLine>No sources available to split.</StateLine>
          )}
        </div>

        {/* Preview */}
        {selectedSources.size > 0 && (
          <div className="bg-muted/30 rounded-lg p-4">
            <h3 className="mb-2 text-sm font-medium">Split Preview</h3>
            <p className="text-muted-foreground text-sm">
              {selectedSources.size} source(s) will be restored to their original requests.
            </p>
            {/* Always, because the type from before the merge is stored nowhere to compare with. */}
            <p className="text-muted-foreground mt-1 text-sm">
              The current request stays {requestTypeLabel(request.request_type)}, even if it was
              another type before the merge.
            </p>
            <p className="text-muted-foreground mt-1 text-sm">
              Remaining sources:{' '}
              {sourceLinks
                .filter((l) => !selectedSources.has(l.original_request_id))
                .map((l) => formatSourceField(l.source_field))
                .join(', ') || 'None'}
            </p>
          </div>
        )}
      </ModalBody>

      {/* In view however long the notes are, and a refusal with them. */}
      {error && (
        <div className="bg-destructive/10 border-destructive/20 text-destructive mb-4 flex items-center gap-2 rounded-lg border p-3">
          <AlertCircle className="h-4 w-4" />
          <span className="text-sm">Error: {error}</span>
        </div>
      )}
      <div className="border-border flex justify-end gap-3 border-t pt-4">
        <button type="button" onClick={onClose} className={KIT_BTN2}>
          Cancel
        </button>
        <button type="button" onClick={handleSplit} disabled={!canSplit} className={KIT_BTN}>
          {splitMutation.isPending ? (
            <>
              <Spinner size="4" />
              Splitting...
            </>
          ) : (
            <>
              <Scissors className="h-4 w-4" />
              Split Request
            </>
          )}
        </button>
      </div>
    </>
  )
}
