import { useCallback, useId, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../kit/toast'
import { CheckCircle, XCircle } from 'lucide-react'
import Modal from '../kit/Modal'
import { ConfirmActionPopover } from './ConfirmActionPopover'
import { RepeatedRequestDialog } from './RepeatedRequestDialog'
import { RequestEditableHeader } from './RequestEditableHeader'
import { computeApproval, needsAgeAnswer } from './requestEditableHelpers'
import { pb } from '../lib/pocketbase'
import { useAuth } from '../contexts/AuthContext'
import { usePermissions } from '../hooks/usePermissions'
import { useRepeatCheck } from '../hooks/useRepeatCheck'
import { Permission } from '../constants/permissions'
import { invalidateRequestQueries, queryKeys } from '../utils/queryKeys'
import { formatSourceField } from '../utils/formatSourceField'
import { formatReason } from '../utils/dispositionColors'
import { sentenceCase } from '../kit/words'
import { highlightSourceText } from '../utils/highlightSourceText'
import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'
import { FailedLine } from '../kit/QueryGuard'
import { EmptyPanel, ErrorPanel, LoadingBlock, StateLine } from '../kit/States'
import type { ChipTone } from '../kit/chipLooks'
import { Chip } from '../kit/Chip'
import { Card } from '../kit/CardSurface'
import { KIT_BTN, KIT_GLYPH_BTN, KIT_GLYPH_BTN_DANGER } from '../kit/tokens'
import { NOT_MERGED_AWAY } from '../utils/bunkRequestFilters'
import { unreadWords } from '../utils/failedReads'
import { saveRefusedWords } from '../utils/requestRepeats'

export interface AllCamperRequestsModalProps {
  isOpen: boolean
  onClose: () => void
  requesterCmId: number
  requesterName: string
  year: number
  currentRequestId: string | null
  /** A request was saved in here. It can come after the window was closed. */
  onSaved?: (requestId: string) => void
}

function requestStatusTone(status: string): ChipTone {
  switch (status) {
    case 'pending':
      return 'amber'
    case 'resolved':
      return 'ok'
    case 'declined':
      return 'stone'
    default:
      return 'stone'
  }
}

function RequestCard({
  request,
  isCurrent = false,
  onAction,
  onUpdate,
  personMap,
}: {
  request: BunkRequestsResponse
  isCurrent?: boolean
  onAction?:
    ((action: 'approve' | 'decline', requestId: string, anchorRect: DOMRect) => void) | undefined
  onUpdate?:
    ((request: BunkRequestsResponse, updates: Partial<BunkRequestsResponse>) => void) | undefined
  personMap?: Map<number, PersonsResponse>
}) {
  // The server leaves these fields out for anyone without bunking.manage; for staff with it they are
  // always there, if blank.
  const wordsSent = [
    request.original_text,
    request.source_detail,
    request.source_fragment,
    request.parse_notes,
    request.metadata,
  ].some((words) => words !== undefined)
  return (
    <Card as="article" surface="flat" className="overflow-hidden">
      <header className="border-border/60 from-forest-50/50 dark:from-forest-900/10 grid grid-cols-[1fr_auto] items-center gap-3 border-b bg-gradient-to-b to-transparent px-4 py-3">
        <RequestEditableHeader
          request={request}
          year={request.year}
          {...(personMap ? { personMap } : {})}
          onUpdate={onUpdate && ((updates) => onUpdate(request, updates))}
          isCurrent={isCurrent}
        />
        <div className="flex items-center gap-2">
          <Chip shape="pill" tone={requestStatusTone(request.status)}>
            {sentenceCase(request.status)}
            {request.disposition_reason ? ` · ${formatReason(request.disposition_reason)}` : ''}
          </Chip>
          {request.staff_touched && (
            <Chip
              title={
                wordsSent
                  ? "A staff user has manually edited this request — the source/notes shown reflect the pipeline's original parse, not the current state."
                  : 'A staff user has manually edited this request.'
              }
              shape="pill"
              tone="stone"
            >
              Staff edited
            </Chip>
          )}
          {onAction && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Approve"
                title="Approve"
                onClick={(e) => {
                  e.stopPropagation()
                  onAction('approve', request.id, e.currentTarget.getBoundingClientRect())
                }}
                className={KIT_GLYPH_BTN}
              >
                <CheckCircle className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Decline"
                title="Decline"
                onClick={(e) => {
                  e.stopPropagation()
                  onAction('decline', request.id, e.currentTarget.getBoundingClientRect())
                }}
                className={KIT_GLYPH_BTN_DANGER}
              >
                <XCircle className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </header>
      <div className={wordsSent ? 'grid grid-cols-1 md:grid-cols-2' : undefined}>
        <section
          className={
            wordsSent ? 'border-border/60 border-b p-4 md:border-r md:border-b-0' : 'px-4 pt-3 pb-1'
          }
        >
          <h4 className="text-muted-foreground mb-2 flex items-center gap-2 font-mono text-[10.5px] font-medium tracking-[0.14em] uppercase">
            Source
            {request.source_field && (
              <Chip shape="mark" tone="stone">
                {formatSourceField(request.source_field)}
              </Chip>
            )}
          </h4>
          {(() => {
            if (!wordsSent) return null
            const body = request.original_text || request.source_detail || request.source_fragment
            if (!body) {
              return <StateLine as="div">No source text captured.</StateLine>
            }
            return (
              <blockquote className="border-forest-400 bg-bark-50 text-bark-800 dark:bg-bark-900/30 dark:text-bark-200 rounded-r-lg border-l-[3px] p-3 text-sm leading-relaxed whitespace-pre-wrap">
                {highlightSourceText(body, request.source_fragment)}
              </blockquote>
            )
          })()}
        </section>
        {wordsSent && (
          <section className="p-4">
            <h4 className="text-muted-foreground mb-2 font-mono text-[10.5px] font-medium tracking-[0.14em] uppercase">
              Processing Notes (AI Generated)
            </h4>
            <div className="text-foreground text-sm leading-relaxed">
              {request.parse_notes || <span className="text-muted-foreground italic">None.</span>}
            </div>
          </section>
        )}
      </div>
      <footer className="bg-muted/40 border-border/60 text-muted-foreground flex items-center gap-3 border-t px-4 py-2 text-xs">
        <span className="font-mono text-[11px]">
          {((request.confidence_score ?? 0) * 100).toFixed(0)}%
        </span>
      </footer>
    </Card>
  )
}

export function AllCamperRequestsModal({
  isOpen,
  onClose,
  requesterCmId,
  requesterName,
  year,
  currentRequestId,
  onSaved,
}: AllCamperRequestsModalProps) {
  const { user, isLoading: isAuthLoading } = useAuth()
  // PocketBase refuses these writes without it, so the window offers none.
  const canManage = usePermissions().hasPermission(Permission.BUNKING_MANAGE)
  const queryClient = useQueryClient()
  const headingId = useId()

  const [confirmPopover, setConfirmPopover] = useState<{
    action: 'approve' | 'decline'
    anchorRect: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>
    requestId: string
  } | null>(null)

  const handleConfirmCancel = useCallback(() => setConfirmPopover(null), [setConfirmPopover])

  // SINGLE CHOKEPOINT for all bunk_requests writes from this modal — including
  // the ConfirmActionPopover approve/decline path, which calls
  // updateRequestMutation.mutate() rather than pb.collection().update() directly.
  // Any new GUI-originated update path in this component MUST go through this
  // mutation so the staff_touched: true stamp is applied uniformly. Issue #1458.
  const updateRequestMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<BunkRequestsResponse> }) =>
      pb.collection('bunk_requests').update(id, { ...updates, staff_touched: true }),
    onSuccess: (_saved, { id }) => {
      invalidateRequestQueries(queryClient)
      onSaved?.(id)
      toast.success('Request updated')
      setConfirmPopover(null)
    },
    onError: (error) => {
      toast.error(saveRefusedWords(error, 'Failed to update request'))
    },
  })

  function handleAction(action: 'approve' | 'decline', requestId: string, anchorRect: DOMRect) {
    setConfirmPopover({ action, anchorRect, requestId })
  }

  const { mutate: saveRequest } = updateRequestMutation
  const repeat = useRepeatCheck(saveRequest, `${isOpen}-${requesterCmId}-${year}`)

  // Staff-review exemption: this fetch intentionally does NOT filter
  // status = "resolved". The modal renders every request with
  // status-colored dots and offers approve/decline actions, functioning
  // as a per-camper staff-review surface.
  const {
    data: requests = [],
    isLoading,
    isLoadingError,
    isRefetchError,
    refetch,
  } = useQuery({
    queryKey: queryKeys.camperRequestSummary(requesterCmId, year),
    queryFn: async () =>
      pb.collection<BunkRequestsResponse>('bunk_requests').getFullList({
        filter: `requester_id = ${requesterCmId} && year = ${year} && ${NOT_MERGED_AWAY}`,
        sort: '-is_first_requested,request_type',
      }),
    enabled: isOpen && !isAuthLoading && !!user && requesterCmId > 0,
    staleTime: 30_000,
  })

  const requesteeIds = useMemo(() => {
    const ids = new Set<number>()
    requests.forEach((r) => {
      if (r.requestee_id && r.requestee_id > 0) ids.add(r.requestee_id)
    })
    return Array.from(ids).sort((a, b) => a - b)
  }, [requests])

  const {
    data: persons,
    isFetched: namesTried,
    isRefetchError: isNamesRefetchError,
    refetch: refetchNames,
  } = useQuery({
    queryKey: queryKeys.camperRequestSummaryPersons(requesteeIds, year),
    queryFn: async () => {
      if (requesteeIds.length === 0) return []
      const chunks: number[][] = []
      for (let i = 0; i < requesteeIds.length; i += 50) {
        chunks.push(requesteeIds.slice(i, i + 50))
      }
      const results = await Promise.all(
        chunks.map((chunk) =>
          pb.collection<PersonsResponse>('persons').getFullList({
            filter: `(${chunk.map((id) => `cm_id = ${id}`).join(' || ')}) && year = ${year}`,
          })
        )
      )
      return results.flat()
    },
    enabled: isOpen && !isAuthLoading && !!user && requesteeIds.length > 0,
  })

  const personMap = useMemo(() => new Map((persons ?? []).map((p) => [p.cm_id, p])), [persons])
  // As in CamperRequestSummary: it stays failed until the names are read, also while they are asked for again.
  const namesFailed = namesTried && persons === undefined

  const statusCounts = useMemo(() => {
    const counts = { resolved: 0, pending: 0, declined: 0 }
    for (const r of requests) {
      if (r.status === 'resolved') counts.resolved++
      else if (r.status === 'pending') counts.pending++
      else if (r.status === 'declined') counts.declined++
    }
    return counts
  }, [requests])

  // No `if (!isOpen) return null` here any more (spec 1c tier 1): both
  // parents keep this component mounted and every query above is already
  // `enabled: isOpen`-gated, so the guard's only effect was to unmount
  // `ui/Modal` in the same frame as close — killing the exit fade. Modal
  // itself handles `isOpen` via <Transition>.

  const nonAge = requests.filter((r) => r.request_type !== 'age_preference')
  // Usually one, but two are kept when a family's answers disagree ("older" and "younger").
  const agePrefs = requests.filter((r) => r.request_type === 'age_preference')
  const isEmpty = !isLoading && !isLoadingError && requests.length === 0

  const campMinderUrl = `https://system.campminder.com/ui/person/Record#${requesterCmId}:${year}`
  const totalRequests = requests.length
  const requestsLabel = `${totalRequests} ${totalRequests === 1 ? 'request' : 'requests'}`

  const header = (
    <div
      className="border-border/60 border-b pt-[22px] pr-16 pb-[18px] pl-7 [--header-wash:var(--color-forest-50)] dark:[--header-wash:var(--color-forest-900)]"
      style={{
        backgroundImage:
          'radial-gradient(120% 160% at 0% 0%, color-mix(in oklch, var(--header-wash) 85%, transparent) 0%, transparent 60%)',
      }}
    >
      <div className="text-forest-700 dark:text-forest-300 flex items-center gap-3 font-mono text-[10.5px] font-medium tracking-[0.16em] uppercase">
        All requests
        <a
          href={campMinderUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground tracking-normal normal-case"
          title="Open in CampMinder"
        >
          CampMinder ↗
        </a>
      </div>
      <h2 id={headingId} className="text-foreground mt-1 text-xl font-semibold">
        Requests from{' '}
        <span className="text-forest-700 dark:text-forest-300 font-semibold">{requesterName}</span>
      </h2>
      {totalRequests > 0 && (
        <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="font-mono">{year}</span>
          <span className="text-border">·</span>
          <span>{requestsLabel}</span>
          <span className="text-border">·</span>
          <span>
            <span className="text-bark-800 dark:text-bark-200">{statusCounts.resolved}</span>{' '}
            resolved
          </span>
          <span className="text-border">·</span>
          <span>
            <span className="text-bark-800 dark:text-bark-200">{statusCounts.pending}</span> pending
          </span>
          <span className="text-border">·</span>
          <span>
            <span className="text-bark-800 dark:text-bark-200">{statusCounts.declined}</span>{' '}
            declined
          </span>
        </div>
      )}
    </div>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      header={header}
      size="xl"
      scrollable
      noPadding
      ariaLabelledBy={headingId}
    >
      <div className="px-7 pt-5 pb-6">
        {isLoading && <LoadingBlock>Loading requests…</LoadingBlock>}
        {/* Not by `Busy`, which would leave it to the same line of the page behind this window. */}
        {(isRefetchError || namesFailed || isNamesRefetchError) && (
          <FailedLine
            onRetry={() => {
              if (isRefetchError) void refetch()
              if (namesFailed || isNamesRefetchError) void refetchNames()
            }}
          >
            {namesFailed
              ? unreadWords("Couldn't load the campers' names.", isRefetchError)
              : undefined}
          </FailedLine>
        )}
        {isLoadingError && (
          <ErrorPanel
            frame={false}
            title="Failed to load requests."
            action={
              <button type="button" className={KIT_BTN} onClick={() => void refetch()}>
                Try again
              </button>
            }
          />
        )}
        {isEmpty && <EmptyPanel frame={false} title="No other requests from this camper." />}
        {requests.length > 0 && (
          <div className="space-y-3">
            {nonAge.map((req) => (
              <RequestCard
                key={req.id}
                request={req}
                isCurrent={req.id === currentRequestId}
                onAction={canManage ? handleAction : undefined}
                onUpdate={canManage ? repeat.update : undefined}
                personMap={personMap}
              />
            ))}
            {agePrefs.length > 0 && nonAge.length > 0 && (
              <div className="text-muted-foreground my-5 flex items-center gap-3 font-mono text-[10.5px] tracking-[0.18em] uppercase">
                <span className="border-border/60 flex-1 border-t" />
                <span>Age preference</span>
                <span className="border-border/60 flex-1 border-t" />
              </div>
            )}
            {agePrefs.map((req) => (
              <RequestCard
                key={req.id}
                request={req}
                isCurrent={req.id === currentRequestId}
                onAction={canManage ? handleAction : undefined}
                onUpdate={canManage ? repeat.update : undefined}
                personMap={personMap}
              />
            ))}
          </div>
        )}
      </div>
      {repeat.held && (
        <RepeatedRequestDialog
          existing={repeat.held.existing}
          sourceField={repeat.held.request.source_field}
          onCancel={repeat.cancel}
          onProceed={repeat.proceed}
        />
      )}
      {confirmPopover && (
        <ConfirmActionPopover
          isOpen
          anchorRect={confirmPopover.anchorRect}
          action={confirmPopover.action}
          asksAge={requests.some((r) => r.id === confirmPopover.requestId && needsAgeAnswer(r))}
          onConfirm={(age) => {
            // Manual decline writes `status: 'declined'` only — `disposition_reason`
            // is intentionally left blank (see DECLINED_REASONS in dispositionColors.ts, #1368).
            updateRequestMutation.mutate({
              id: confirmPopover.requestId,
              updates:
                confirmPopover.action === 'approve' ? computeApproval(age) : { status: 'declined' },
            })
          }}
          onCancel={handleConfirmCancel}
        />
      )}
    </Modal>
  )
}

export default AllCamperRequestsModal
