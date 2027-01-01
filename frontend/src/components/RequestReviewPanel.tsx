import { formatDateLook } from '../kit/dateFormats'
import { useState, useMemo, useCallback, useRef, useEffect } from 'react'
import { formatSourceField } from '../utils/formatSourceField'
import { ownSourceField } from '../utils/ownSourceField'
import { unreadWords } from '../utils/failedReads'
import { safeSourceFromField } from '../utils/sourceFromField'
import { invalidateRequestQueries, queryKeys } from '../utils/queryKeys'
import { liveRequestsFilter } from '../hooks/session/pendingRequests'
import { highlightSourceText } from '../utils/highlightSourceText'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from '../kit/toast'
import {
  CheckCircle,
  CheckCheck,
  XCircle,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Plus,
  GitMerge,
  Users,
  Star,
  Undo2,
} from 'lucide-react'
import { useSearchParams } from 'react-router'
import { useAuth } from '../contexts/AuthContext'
import { pb } from '../lib/pocketbase'
import { useUndoStack } from '../hooks/useUndoStack'
// Virtual scrolling removed for better dropdown compatibility
import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'
import clsx from 'clsx'
import { dispositionTone, formatDispositionReason } from '../utils/dispositionColors'
import { matchesPersonName } from '../utils/nickname'
import { requestTypeLabel } from '../utils/requestTypeLabel'
import RequestRowDesktop from './RequestRowDesktop'
import CreateRequestModal from './CreateRequestModal'
import { useRepeatCheck } from '../hooks/useRepeatCheck'
import { useStillShown } from '../hooks/useStillShown'
import { useRetainedDialog } from '../hooks/useRetainedDialog'
import CamperDetailsPanel from './CamperDetailsPanel'
import { CamperRequestSummary } from './CamperRequestSummary'
import MergeRequestsModal, { type MergeOffer } from './MergeRequestsModal'
import SplitRequestModal from './SplitRequestModal'
import { computeApproval, needsAgeAnswer, type AgeAnswer } from './requestEditableHelpers'
import { ConfirmActionPopover } from './ConfirmActionPopover'
import { RepeatedRequestDialog } from './RepeatedRequestDialog'
import { saveRefusedWords } from '../utils/requestRepeats'
import { useOverlayEscape } from '../hooks/useOverlayEscape'
import { KIT_BTN, KIT_BTN2, KIT_BTN_DANGER } from '../kit/tokens'

const LOOK = TABLE_LOOK.list
/** A sort button over its whole heading cell (`relative`), padding and all. */
const HEAD_BTN = 'hover:text-foreground after:absolute after:inset-0'

interface RequestReviewPanelProps {
  sessionId: number
  relatedSessionIds?: number[] // Additional session IDs to include (sub-sessions, AG sessions)
  year: number
  sessionName?: string | undefined // Session display name (e.g., "TOC2") — passed to EditableRequestTarget
  // #1310 — when the parent already holds the in-session campers, pass them in
  // so rows show real names on first paint and the secondary persons fetch can
  // be skipped (or scoped down to only IDs the seed doesn't cover, e.g. a
  // cross-session requestee). Each entry needs at minimum cm_id + first_name +
  // last_name to drive the displayed label; grade is used for the ordinal.
  seedPersons?: PersonsResponse[]
}

interface FilterState {
  requestTypes: string[]
  statuses: string[]
  searchQuery: string
}

const DEFAULT_FILTERS: FilterState = { requestTypes: [], statuses: ['pending'], searchQuery: '' }

/** The filters staff last used here, or the ones the list opens with. */
function storedFilters(storageKey: string): FilterState {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as {
      filters?: Partial<FilterState>
    } | null
    return { ...DEFAULT_FILTERS, ...parsed?.filters }
  } catch {
    return DEFAULT_FILTERS // unreadable: as if nothing was kept
  }
}

import {
  sortRequests,
  orderByTablePosition,
  DEFAULT_SORT_BY,
  DEFAULT_SORT_ORDER,
} from './requestSort'
import type { SortColumn } from './requestSort'
import { SortableColumnHeader, type SortDirection } from '../kit/SortableColumnHeader'
import { DialogFrame } from '../kit/DialogFrame'
import { Chip } from '../kit/Chip'
import { EmptyPanel, LoadingBlock, StateLine } from '../kit/States'
import { Busy, FailedLine, LoadError } from '../kit/QueryGuard'
import { ToolbarRow, ToolbarText } from '../kit/ToolbarParts'
import { ToolbarSearch } from '../kit/ToolbarSearch'
import { SwitchButton } from '../kit/SwitchButton'
import { TABLE_LOOK } from '../kit/tableLooks'
import { Card } from '../kit/CardSurface'
import { Checkbox } from '../kit/Checkbox'

/** Stands where the Split window names a source, when the read that tells it failed. */
const SOURCE_UNREAD = "source couldn't be read"

/** How many requesters a partly failed bulk action names before "and N more". */
const MAX_FAILED_NAMES = 5

/**
 * The note on a request the nightly job declined because its camper changed session; it comes back
 * by itself if they return. A staff save takes the note off, so the request stays as staff left it.
 * `SessionMoveKey` in `pocketbase/bunk_requests/hooks.go`.
 */
const SESSION_MOVE_KEY = 'before_session_move'

function sessionMoveNote(request: BunkRequestsResponse): unknown {
  return (request.metadata as Record<string, unknown> | null | undefined)?.[SESSION_MOVE_KEY]
}

/**
 * Puts a request back to how it was before staff approved or rejected it. `staff_touched` marks the
 * undo as a staff edit too (Issue #1458).
 */
async function undoStatus(before: BunkRequestsResponse, ageAsked = false): Promise<void> {
  const requests = pb.collection('bunk_requests')
  const note = sessionMoveNote(before)
  // The older or younger picked at Approve goes with the approval.
  const age = ageAsked ? { age_preference_target: before.age_preference_target } : {}
  if (!note) {
    await requests.update(before.id, { status: before.status, ...age, staff_touched: true })
    return
  }
  // The job's again, as the job left it: staff_touched would stop it from coming back.
  const now = await requests.getOne<BunkRequestsResponse>(before.id)
  await requests.update(before.id, {
    status: before.status,
    ...age,
    disposition_reason: before.disposition_reason,
    staff_touched: before.staff_touched,
    metadata: { ...(now.metadata as Record<string, unknown> | null), [SESSION_MOVE_KEY]: note },
  })
}

/** Save each request on its own, letting the rest finish when one fails. */
async function saveEachRequest<T extends { id: string }>(
  requests: T[],
  save: (request: T) => Promise<unknown>
): Promise<{ saved: string[]; failed: string[] }> {
  const saved: string[] = []
  const failed: string[] = []
  await Promise.all(
    requests.map(async (request) => {
      const { id } = request
      try {
        await save(request)
        saved.push(id)
      } catch (error) {
        console.error('Failed to update request', id, error)
        failed.push(id)
      }
    })
  )
  return { saved, failed }
}

export default function RequestReviewPanel({
  sessionId,
  relatedSessionIds = [],
  year,
  sessionName,
  seedPersons,
}: RequestReviewPanelProps) {
  const queryClient = useQueryClient()
  const { user, isLoading: isAuthLoading } = useAuth()
  const undoStack = useUndoStack()
  // By season too: CampMinder uses a session's number again every season.
  const storageKey = `kindred-requests-filters-${sessionId}-${year}`
  // Sort is not persisted across refreshes — staff asked (April 2026) for
  // the grade-grouped view to return on page load even if they clicked a
  // column header during the session.
  const [selectedRequests, setSelectedRequests] = useState<Set<string>>(new Set())
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set())
  const [sortBy, setSortBy] = useState<SortColumn>(DEFAULT_SORT_BY)
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(DEFAULT_SORT_ORDER)
  // kindred#2538: always-mounted so ui/Modal's 150ms leave can play. <true>
  // rather than <void>: this dialog retains no snapshot -- its gate was a
  // plain boolean, not the data itself -- but eslint's
  // @typescript-eslint/no-invalid-void-type bans a void type argument, so the
  // literal is inert and only isOpen and nonce are read. Same gap
  // NewScenarioModal hit; kindred#2549's review predicted it.
  const createDialog = useRetainedDialog<true>()
  // kindred#2538: always-mounted, and this one genuinely needs the retained
  // SNAPSHOT rather than just an open flag. The old gate was
  // `showMergeModal && mergeEligibility.canMerge`, and `canMerge` is derived
  // from `selectedRequests` -- so the success path unticking the merged
  // requests flipped the gate false and yanked the dialog out mid-fade. The
  // snapshot holds the pair being merged through the close.
  const mergeDialog = useRetainedDialog<{
    requests: BunkRequestsResponse[]
    offer?: MergeOffer | undefined
  }>()
  // kindred#2538: always-mounted, on the retained SNAPSHOT.
  //
  // This is the dialog whose obvious conversion was refuted (#2538's ⛔
  // section): widening SplitRequestModal's `request` to nullable crashes two
  // different ways, because its effect dep array dereferences the prop at
  // render time and hoisting a guard above the hooks makes the hook count
  // conditional. The snapshot removes the premise instead of working around
  // it -- `splitDialog.data` is non-null for as long as the dialog is mounted,
  // the exit fade included, so `request` is never null and nothing downstream
  // needs guarding. The old `setRequestToSplit(null)` on close is exactly what
  // #2538 warns re-creates the crash; the hook drops the snapshot in
  // `afterLeave`, once the fade has actually finished.
  const splitDialog = useRetainedDialog<BunkRequestsResponse>()
  const requestToSplit = splitDialog.data
  const [selectedCamperId, setSelectedCamperId] = useState<string | null>(null)
  const [confirmPopover, setConfirmPopover] = useState<{
    action: 'approve' | 'decline'
    anchorRect: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>
    requestId: string
  } | null>(null)
  const [bulkConfirm, setBulkConfirm] = useState<{
    action: 'approve' | 'decline'
    /** What it saves: the requests selected when it was asked. */
    ids: string[]
    /** Age requests an Approve leaves out: they say neither older nor younger. */
    leftOut: string[]
  } | null>(null)
  const bulkConfirmRef = useRef<HTMLDivElement>(null)
  const bulkConfirmPreviousFocusRef = useRef<HTMLElement | null>(null)

  // NEEDS AN OVERLAY TOKEN (kindred#2237). This panel renders five other
  // independently-stated overlays — CreateRequestModal, CamperDetailsPanel,
  // MergeRequestsModal, SplitRequestModal and ConfirmActionPopover — with
  // nothing making them mutually exclusive with this dialog. Neither
  // `ui/Modal` nor `ConfirmActionPopover` calls `stopPropagation()`; both only
  // gate on `isTopOverlay`. So this dialog's ungated bubble-phase listener
  // fired alongside whichever of them was genuinely on top, and one Escape
  // closed two overlays.
  useOverlayEscape(!!bulkConfirm, () => setBulkConfirm(null))

  useEffect(() => {
    if (bulkConfirm) {
      bulkConfirmPreviousFocusRef.current = document.activeElement as HTMLElement | null
      const buttons = bulkConfirmRef.current?.querySelectorAll<HTMLElement>('button')
      buttons?.[buttons.length - 1]?.focus()

      // Tab focus trap only — Escape belongs to `useOverlayEscape` below
      // (kindred#2237). A document-level listener rather than an inline
      // onKeyDown on the role="dialog" element, matching ui/Modal.tsx's own
      // pattern: jsx-a11y/no-noninteractive-element-interactions flags an
      // onKeyDown JSX prop on a non-interactive role like "dialog", and an
      // imperative listener sidesteps that while keeping identical behavior
      // (keydown bubbles from any focused button inside the dialog either way).
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Tab') {
          const dialogButtons = Array.from(
            bulkConfirmRef.current?.querySelectorAll<HTMLElement>('button') ?? []
          )
          if (dialogButtons.length === 0) return
          e.preventDefault()
          const idx = dialogButtons.indexOf(document.activeElement as HTMLElement)
          if (e.shiftKey) {
            dialogButtons[idx <= 0 ? dialogButtons.length - 1 : idx - 1]?.focus()
          } else {
            dialogButtons[idx >= dialogButtons.length - 1 ? 0 : idx + 1]?.focus()
          }
        }
      }
      document.addEventListener('keydown', handleKeyDown)
      return () => document.removeEventListener('keydown', handleKeyDown)
    }
    bulkConfirmPreviousFocusRef.current?.focus()
    bulkConfirmPreviousFocusRef.current = null
    return undefined
  }, [bulkConfirm])

  const openConfirmPopover = useCallback(
    (
      e: React.MouseEvent<HTMLButtonElement>,
      action: 'approve' | 'decline',
      requestId: string
    ): void => {
      e.stopPropagation()
      setConfirmPopover({ action, anchorRect: e.currentTarget.getBoundingClientRect(), requestId })
    },
    []
  )
  // The Sessions page's "N review" number links here with ?status=pending. The list opens on Pending alone,
  // whatever it was last filtered to, so it holds the requests the number counted.
  const [searchParams, setSearchParams] = useSearchParams()
  const openOnPending = searchParams.get('status') === 'pending'
  const [filters, setFilters] = useState<FilterState>(() =>
    openOnPending ? DEFAULT_FILTERS : storedFilters(storageKey)
  )

  // The tab stays mounted (Activity) while the session or season under it changes. A render-time correction, not
  // an effect: the save below would otherwise write the last session's filters under this one's key first. Sort is
  // always reset to the grade-grouped default; it is not persisted per the staff-feedback feature.
  const [filtersKey, setFiltersKey] = useState(storageKey)
  if (storageKey !== filtersKey) {
    setFiltersKey(storageKey)
    setFilters(storedFilters(storageKey))
    setSortBy(DEFAULT_SORT_BY)
    setSortOrder(DEFAULT_SORT_ORDER)
    setSelectedRequests(new Set())
    setExpandedRows(new Set())
    setBulkConfirm(null)
  }
  const stillThisSession = useStillShown(storageKey)

  // Persist filters to localStorage on changes. Sort state is intentionally
  // excluded so the grade-grouped default is restored on every page load.
  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          filters: {
            requestTypes: filters.requestTypes,
            statuses: filters.statuses,
            searchQuery: filters.searchQuery,
          },
        })
      )
    } catch {
      // Ignore quota errors
    }
  }, [storageKey, filters])

  // Once opened, the filters are remembered as any others are, so the address lets go of the request.
  useEffect(() => {
    if (!openOnPending) return
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('status')
        return next
      },
      { replace: true }
    )
  }, [openOnPending, setSearchParams])

  // Query key only includes server-side filters (sent to PocketBase).
  // Client-side filters (search) are applied in filteredRequests memo.
  const queryKeyFilters = useMemo(
    () => ({
      requestTypes: filters.requestTypes,
      statuses: filters.statuses,
    }),
    [filters.requestTypes, filters.statuses]
  )

  // Staff-review exemption: this fetch intentionally does NOT hard-pin
  // status = "resolved". RequestReviewPanel exists to surface pending
  // and declined rows for staff approval; the status filter is dynamic,
  // driven by `filters.statuses` below.
  const {
    data: requests = [],
    isLoading,
    error: requestsError,
    isLoadingError: requestsFailed,
    isRefetchError: requestsStale,
    refetch: refetchRequests,
  } = useQuery({
    queryKey: ['bunk-requests', sessionId, relatedSessionIds, year, queryKeyFilters],
    queryFn: async () => {
      let filterStr = liveRequestsFilter([sessionId, ...relatedSessionIds], year)

      // Add status filter
      if (filters.statuses.length > 0) {
        const statusFilter = filters.statuses.map((s) => `status = '${s}'`).join(' || ')
        filterStr += ` && (${statusFilter})`
      }

      // Add request type filter
      if (filters.requestTypes.length > 0) {
        const typeFilter = filters.requestTypes.map((t) => `request_type = '${t}'`).join(' || ')
        filterStr += ` && (${typeFilter})`
      }

      return await pb.collection<BunkRequestsResponse>('bunk_requests').getFullList({
        filter: filterStr,
        sort: '-confidence_score',
      })
    },
    staleTime: 30000,
    enabled: !isAuthLoading && !!user,
  })

  // #1310 — seed map keyed on cm_id from parent-supplied campers. Stable
  // identity across renders unless seedPersons itself changes.
  const seedMap = useMemo(() => {
    const m = new Map<number, PersonsResponse>()
    if (seedPersons) {
      for (const p of seedPersons) m.set(p.cm_id, p)
    }
    return m
  }, [seedPersons])

  // Fetch person data for display - use string-based key for stability.
  // Only IDs NOT in the seed need a network round-trip.
  const personIds = useMemo(() => {
    const ids = new Set<number>()
    requests.forEach((r: BunkRequestsResponse) => {
      if (!seedMap.has(r.requester_id)) ids.add(r.requester_id)
      if (r.requestee_id && !seedMap.has(r.requestee_id)) ids.add(r.requestee_id)
    })
    return Array.from(ids).sort((a, b) => a - b)
  }, [requests, seedMap])

  // Stable string key prevents unnecessary refetches when array reference changes
  const personIdsKey = useMemo(() => personIds.join(','), [personIds])

  const {
    data: persons,
    isFetched: namesTried,
    isRefetchError: namesStale,
    refetch: refetchNames,
  } = useQuery({
    queryKey: ['persons-for-requests', personIdsKey, year],
    queryFn: async () => {
      if (personIds.length === 0) return []

      // Batch fetch in chunks
      const chunks: number[][] = []
      for (let i = 0; i < personIds.length; i += 50) {
        chunks.push(personIds.slice(i, i + 50))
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
    enabled: !isAuthLoading && !!user && personIds.length > 0,
  })

  // Merge seed (for instant in-session names) with fetched (for cross-session
  // requestees). Fetched entries win on conflict so a stale seed doesn't mask
  // a fresher record.
  const personMap = useMemo(() => {
    const m = new Map<number, PersonsResponse>(seedMap)
    for (const p of persons ?? []) m.set(p.cm_id, p)
    return m
  }, [seedMap, persons])
  // As in CamperRequestSummary: it stays failed until the names are read, also while they are asked for again.
  const namesFailed = namesTried && persons === undefined

  // Staff-review exemption: absorbed-request lookup for the split modal.
  // Merged-away rows scoped by merged_into, used by staff to undo a merge.
  // These never feed satisfaction views, alerts, badges, or dots.
  const {
    data: absorbedRequestsData = [],
    isLoading: isLoadingAbsorbedRequests,
    isLoadingError: absorbedRequestsFailed,
    isRefetchError: absorbedRequestsStale,
    refetch: refetchAbsorbedRequests,
  } = useQuery({
    queryKey: queryKeys.absorbedRequests(requestToSplit?.id),
    queryFn: async () => {
      if (!requestToSplit) return []
      // Fetch requests where merged_into points to the selected request
      return pb.collection('bunk_requests').getFullList({
        filter: `merged_into = "${requestToSplit.id}"`,
        sort: 'created',
      })
    },
    enabled: !isAuthLoading && !!user && !!requestToSplit,
  })

  // Which source was the kept request's own: the merge wrote over it with the strongest one.
  const {
    data: ownSourceLinks,
    isLoading: isLoadingOwnSourceLink,
    isLoadingError: ownSourceLinkFailed,
    refetch: refetchOwnSourceLink,
  } = useQuery({
    queryKey: queryKeys.ownSourceLink(requestToSplit?.id),
    queryFn: async () => {
      if (!requestToSplit) return []
      return pb.collection('bunk_request_sources').getFullList<{ source_field: string }>({
        filter: `bunk_request = "${requestToSplit.id}" && is_primary = true`,
      })
    },
    enabled: !isAuthLoading && !!user && !!requestToSplit,
  })

  // Its merged-in requests usually tell (`ownSourceField`), else its own link does. With neither, it is not known: the
  // strongest source is likely another request's.
  const splitOwnSource = useMemo(() => {
    if (!requestToSplit) return undefined
    const linked = ownSourceLinks?.[0]?.source_field
    const link = !linked && (ownSourceLinkFailed || absorbedRequestsFailed) ? SOURCE_UNREAD : linked
    // An unread list explains nothing, so nothing may be read off it.
    const mergedIn = absorbedRequestsFailed ? [requestToSplit] : absorbedRequestsData
    return ownSourceField(requestToSplit, mergedIn, link) || 'Unknown'
  }, [
    requestToSplit,
    absorbedRequestsData,
    absorbedRequestsFailed,
    ownSourceLinks,
    ownSourceLinkFailed,
  ])

  // Transform absorbed requests + kept request into source links format for SplitRequestModal
  // The "primary" entry is the kept request itself, absorbed requests are non-primary
  const sourceLinks = useMemo(() => {
    interface SourceLinkEntry {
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
    const links: SourceLinkEntry[] = []

    // Add the kept request as primary (cannot be split off)
    if (requestToSplit) {
      const metadata = requestToSplit.metadata as Record<string, unknown> | null
      links.push({
        original_request_id: requestToSplit.id,
        source_field: splitOwnSource ?? 'Unknown',
        original_content: metadata?.['original_text'] as string | undefined,
        created: requestToSplit.created,
        parse_notes: metadata?.['parse_notes'] as string | undefined,
        is_primary: true,
        requested_person_name: requestToSplit.requested_person_name || undefined,
        requestee_id: requestToSplit.requestee_id,
        request_type: requestToSplit.request_type,
        age_preference_target: requestToSplit.age_preference_target,
      })
    }

    // Add absorbed requests as non-primary (can be split off)
    for (const absorbed of absorbedRequestsData as BunkRequestsResponse[]) {
      const metadata = absorbed.metadata as Record<string, unknown> | null
      links.push({
        original_request_id: absorbed.id,
        source_field: absorbed.source_field || 'Unknown',
        original_content: metadata?.['original_text'] as string | undefined,
        created: absorbed.created,
        parse_notes: metadata?.['parse_notes'] as string | undefined,
        is_primary: false,
        requested_person_name: absorbed.requested_person_name || undefined,
        requestee_id: absorbed.requestee_id,
        request_type: absorbed.request_type,
        age_preference_target: absorbed.age_preference_target,
      })
    }

    return links
  }, [requestToSplit, absorbedRequestsData, splitOwnSource])

  // Loading state includes both the request itself and absorbed requests
  const isLoadingSourceLinks = isLoadingAbsorbedRequests || isLoadingOwnSourceLink

  // Track which merged request rows need source links loaded (lazy loading)
  const [expandedMergedRequestId, setExpandedMergedRequestId] = useState<string | null>(null)

  // Lazy load source links for expanded merged request dropdown
  const {
    data: expandedSourceLinksData = [],
    isLoading: isLoadingExpandedSourceLinks,
    isLoadingError: expandedSourceLinksFailed,
    isRefetchError: expandedSourceLinksStale,
    refetch: refetchExpandedSourceLinks,
  } = useQuery({
    queryKey: ['expanded-source-links', expandedMergedRequestId],
    queryFn: async () => {
      if (!expandedMergedRequestId) return []
      return pb.collection('bunk_request_sources').getFullList({
        filter: `bunk_request = "${expandedMergedRequestId}"`,
        sort: '-is_primary,created',
        expand: 'original_request',
      })
    },
    enabled: !isAuthLoading && !!user && !!expandedMergedRequestId,
    staleTime: 60000, // Cache for 1 minute
  })

  // Transform expanded source links data for dropdown display
  const expandedSourceLinks = useMemo(() => {
    interface ExpandedOriginalRequest {
      content?: string
      created?: string
    }
    interface SourceLinkRecord {
      original_request: string
      source_field: string
      parse_notes?: string
      is_primary?: boolean
      expand?: {
        original_request?: ExpandedOriginalRequest
      }
    }
    return (expandedSourceLinksData as unknown as SourceLinkRecord[]).map((sl) => ({
      original_request_id: sl.original_request,
      source_field: sl.source_field,
      original_content: sl.expand?.original_request?.content,
      created: sl.expand?.original_request?.created,
      parse_notes: sl.parse_notes,
      is_primary: sl.is_primary ?? false,
    }))
  }, [expandedSourceLinksData])

  // Count of requests needing review (all pending requests need attention)
  const reviewCount = useMemo(() => {
    return requests.filter((r: BunkRequestsResponse) => r.status === 'pending').length
  }, [requests])

  // Client-side filtering (confidence, review, resolved confidence, search)
  const sortedRequests = useMemo(() => {
    let filtered = [...requests]

    // Search filtering using already-fetched personMap
    if (filters.searchQuery && personMap.size > 0) {
      const found = (cmId: number) => matchesPersonName(personMap.get(cmId), filters.searchQuery)
      filtered = filtered.filter((r) => found(r.requester_id) || found(r.requestee_id))
    }

    return sortRequests(filtered, personMap, sortBy, sortOrder)
  }, [requests, sortBy, sortOrder, personMap, filters.searchQuery])

  // Check if merge is possible: 2+ requests selected with same requester and session
  const mergeEligibility = useMemo(() => {
    if (selectedRequests.size < 2) {
      return {
        canMerge: false,
        reason: 'Select at least 2 requests to merge',
        requests: [],
      }
    }

    const selectedReqs = sortedRequests.filter((r) => selectedRequests.has(r.id))
    if (selectedReqs.length < 2) {
      return {
        canMerge: false,
        reason: 'Selected requests not found',
        requests: [],
      }
    }

    // Check all selected requests have the same requester_id
    const firstRequesterId = selectedReqs[0]?.requester_id
    const allSameRequester = selectedReqs.every((r) => r.requester_id === firstRequesterId)
    if (!allSameRequester) {
      return {
        canMerge: false,
        reason: 'All requests must have the same requester',
        requests: [],
      }
    }

    // Check all selected requests have the same session_id
    const firstSessionId = selectedReqs[0]?.session_id
    const allSameSession = selectedReqs.every((r) => r.session_id === firstSessionId)
    if (!allSameSession) {
      return {
        canMerge: false,
        reason: 'All requests must be from the same session',
        requests: [],
      }
    }

    return { canMerge: true, reason: '', requests: selectedReqs }
  }, [selectedRequests, sortedRequests])

  // Helper to check if a request is a merged request (has multiple sources)
  // Check either: multiple source_fields OR merged_from metadata exists
  const hasMultipleSources = useCallback((request: BunkRequestsResponse) => {
    // Multiple unique source fields
    if (Array.isArray(request.source_fields) && request.source_fields.length > 1) {
      return true
    }
    // Check metadata for merged_from (when merging requests from same source field)
    const metadata = request.metadata as Record<string, unknown> | undefined
    const mergedFrom = metadata?.['merged_from']
    if (mergedFrom && Array.isArray(mergedFrom) && mergedFrom.length > 0) {
      return true
    }
    return false
  }, [])

  /** The heads stand outside the box the rows scroll in, so they are moved along with it. */
  const headRef = useRef<HTMLDivElement>(null)

  const requesterNameOf = useCallback(
    (requesterId: number) => {
      const person = personMap.get(requesterId)
      return person
        ? `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim()
        : `#${requesterId}`
    },
    [personMap]
  )

  // Mutations
  interface UpdateRequestVars {
    id: string
    updates: Partial<BunkRequestsResponse>
    suppressToast?: boolean
  }

  const updateRequestMutation = useMutation<BunkRequestsResponse, Error, UpdateRequestVars>({
    mutationFn: async ({ id, updates }: UpdateRequestVars) => {
      // GUI-originated write → flip staff_touched true so the audit signal
      // sticks for any subsequent reader. One-way flag, idempotent re-set.
      // Issue #1458.
      return pb.collection('bunk_requests').update(id, { ...updates, staff_touched: true })
    },
    onSuccess: (_data, variables) => {
      invalidateRequestQueries(queryClient)
      if (!variables.suppressToast) {
        toast.success('Request updated')
      }
    },
    onError: (error) => {
      toast.error(saveRefusedWords(error, 'Failed to update request'))
    },
  })

  const untick = (done: ReadonlySet<string>) =>
    setSelectedRequests((ticked) => new Set([...ticked].filter((id) => !done.has(id))))

  const bulkUpdateMutation = useMutation({
    mutationFn: async ({
      ids,
      updates,
      requests,
    }: {
      ids: string[]
      updates: Partial<BunkRequestsResponse>
      /** As listed at the click, with their names: staff can open another session before the save runs or ends. */
      requests: BunkRequestsResponse[]
      nameOf: (requesterId: number) => string
    }) => {
      // A→A skip: bulk actions select rows en masse, and the selection may
      // include rows already in the target state (e.g. bulk-approve over a
      // mix of pending and already-resolved). For those, the PATCH would be
      // a no-op — skip entirely so staff_touched stays honest (audit signal
      // = "a human actually changed this row," not "a human clicked while
      // this row was in the selection"). Issue #1458.
      const updateKeys = Object.keys(updates) as Array<keyof BunkRequestsResponse>
      return saveEachRequest(
        ids
          .filter((id) => {
            const current = requests.find((r: BunkRequestsResponse) => r.id === id)
            if (!current) return true // unknown row — let server decide
            // Set aside, not rejected: a Reject changes no field here, but takes the note off.
            // An older merge may have copied the note onto a live request: skipped like any other.
            if (current.status === 'declined' && sessionMoveNote(current)) return true
            return updateKeys.some((k) => current[k] !== updates[k])
          })
          .map((id) => ({ id })),
        ({ id }) => pb.collection('bunk_requests').update(id, { ...updates, staff_touched: true })
      )
    },
    onSuccess: ({ saved, failed }, { ids, requests, nameOf }) => {
      // Refresh even when some failed: the others are saved.
      invalidateRequestQueries(queryClient)
      // Only what is done is unticked, so what failed or was left out stays, and another session's ticks are not touched.
      const done = new Set(ids.filter((id) => !failed.includes(id)))
      untick(done)
      if (failed.length === 0) {
        toast.success('Requests updated')
        return
      }
      const names = failed.map((id) => {
        const requesterId = requests.find((r: BunkRequestsResponse) => r.id === id)?.requester_id
        return requesterId === undefined ? 'a request' : nameOf(requesterId)
      })
      const shown = names.slice(0, MAX_FAILED_NAMES).join(', ')
      const more = names.length - MAX_FAILED_NAMES
      toast.error(
        `${failed.length} of ${saved.length + failed.length} requests not updated: ` +
          `${shown}${more > 0 ? ` and ${more} more` : ''}.` +
          (failed.every((id) => selectedRequests.has(id))
            ? ' Still selected, so you can try again.'
            : '')
      )
    },
  })

  const handleConfirmCancel = useCallback(() => setConfirmPopover(null), [setConfirmPopover])

  const handleAction = useCallback(
    ({
      id,
      updates,
      labelVerb,
    }: {
      id: string
      updates: Partial<BunkRequestsResponse>
      labelVerb: string
    }) => {
      const req = requests.find((r: BunkRequestsResponse) => r.id === id)
      if (!req) return

      const requesterName = requesterNameOf(req.requester_id)

      updateRequestMutation.mutate(
        { id, updates, suppressToast: true },
        {
          onSuccess: () => {
            undoStack.push({
              id,
              label: `Reverted ${labelVerb} of ${requesterName}`,
              inverse: async () => {
                await undoStatus(req, updates.age_preference_target !== undefined)
                invalidateRequestQueries(queryClient)
              },
            })
          },
        }
      )
    },
    [requests, requesterNameOf, undoStack, updateRequestMutation, queryClient]
  )

  const handleApprove = (id: string, age?: AgeAnswer) =>
    handleAction({
      id,
      updates: computeApproval(age),
      labelVerb: 'approval',
    })

  // Manual decline writes `status: 'declined'` only — `disposition_reason` is
  // intentionally left blank. See DECLINED_REASONS in dispositionColors.ts for
  // the full rationale (#1368).
  const handleReject = (id: string) =>
    handleAction({
      id,
      updates: { status: 'declined' },
      labelVerb: 'decline',
    })

  const handleBulkConfirm = useCallback(
    (action: 'approve' | 'decline', ids: string[]) => {
      if (ids.length === 0) return
      const priors = requests.filter((r: BunkRequestsResponse) => ids.includes(r.id))
      // Bulk decline writes `status: 'declined'` only — `disposition_reason`
      // is intentionally left blank (see DECLINED_REASONS in dispositionColors.ts, #1368).
      const updates: Partial<BunkRequestsResponse> =
        action === 'approve' ? { status: 'resolved' } : { status: 'declined' }
      const labelVerb = action === 'approve' ? 'approval' : 'decline'
      // `mutateAsync`, not `mutate`'s callbacks: those run only for the latest press, and an earlier one is undone too.
      bulkUpdateMutation.mutateAsync({ ids, updates, requests, nameOf: requesterNameOf }).then(
        ({ saved }) => {
          // Only what this action changed. A row that failed, or already had the status, has nothing to undo.
          const undo = priors.filter((r) => saved.includes(r.id))
          if (undo.length === 0) return
          undoStack.push({
            id: `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            label: `Reverted ${labelVerb} of ${undo.length} request${undo.length === 1 ? '' : 's'}`,
            inverse: async () => {
              const { failed } = await saveEachRequest(undo, undoStatus)
              invalidateRequestQueries(queryClient)
              if (failed.length > 0) throw new Error(`${failed.length} requests not reverted`)
            },
          })
        },
        () => undefined // Said by the app's own handler for a failed save.
      )
    },
    [requests, requesterNameOf, bulkUpdateMutation, undoStack, queryClient]
  )

  // Handlers
  // Collapse a row by id (mirrors the delete branch of toggleRowExpansion).
  // Used by toggleRowExpansion and by the approve/decline confirm handler
  // (feedback #11: after processing a row the expanded state must be cleared
  // so the expandedRows Set doesn't bloat across successive actions).
  const collapseRow = useCallback((id: string) => {
    setExpandedRows((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    setExpandedMergedRequestId((currentId) => (currentId === id ? null : currentId))
  }, [])

  const toggleRowExpansion = useCallback(
    (id: string, request?: BunkRequestsResponse) => {
      setExpandedRows((prev) => {
        if (prev.has(id)) {
          // Delegate to the collapse helper (handled below via collapseRow's
          // own setState path). Returning prev here and calling collapseRow
          // would double-dispatch; inline the delete to keep behavior stable.
          const next = new Set(prev)
          next.delete(id)
          setExpandedMergedRequestId((currentId) => (currentId === id ? null : currentId))
          return next
        }
        const next = new Set(prev)
        next.add(id)
        // Trigger lazy loading for merged requests
        if (request && hasMultipleSources(request)) {
          setExpandedMergedRequestId(id)
        }
        return next
      })
    },
    [hasMultipleSources]
  )

  const toggleRequestSelection = useCallback((id: string) => {
    setSelectedRequests((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }, [])

  const toggleAllSelection = useCallback(() => {
    if (selectedRequests.size === sortedRequests.length) {
      setSelectedRequests(new Set())
    } else {
      setSelectedRequests(new Set(sortedRequests.map((r) => r.id)))
    }
  }, [selectedRequests, sortedRequests])

  const handleSort = (column: SortColumn) => {
    if (sortBy === column) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')
    } else {
      setSortBy(column)
      setSortOrder('asc')
    }
  }

  const sortDirectionFor = (column: SortColumn): SortDirection | null =>
    sortBy === column ? (sortOrder === 'desc' ? 'descending' : 'ascending') : null

  // A bulk Approve can't ask older or younger, so it leaves out each age request that says neither.
  const handleBulkApprove = async () => {
    if (selectedRequests.size === 0) return
    const ids = Array.from(selectedRequests)
    const unclear = new Set(requests.filter(needsAgeAnswer).map((r) => r.id))
    const listed = new Set(requests.map((r) => r.id))
    // One ticked before a filter hid it is still selected, and only the server knows what it says.
    if (ids.some((id) => !listed.has(id))) {
      try {
        const stored = await pb.collection<BunkRequestsResponse>('bunk_requests').getFullList({
          filter:
            liveRequestsFilter([sessionId, ...relatedSessionIds], year) +
            ' && request_type = "age_preference" && age_preference_target != "older" && age_preference_target != "younger"',
        })
        stored.forEach((r) => unclear.add(r.id))
      } catch (error) {
        console.error('Failed to read the selected requests a filter hides', error)
        toast.error("Couldn't check the requests your filters hide. Nothing was saved.")
        return
      }
      if (!stillThisSession()) return
    }
    setBulkConfirm({
      action: 'approve',
      ids: ids.filter((id) => !unclear.has(id)),
      leftOut: ids.filter((id) => unclear.has(id)),
    })
  }

  const handleBulkReject = () => {
    if (selectedRequests.size === 0) return
    setBulkConfirm({ action: 'decline', ids: Array.from(selectedRequests), leftOut: [] })
  }

  // Checks for conflicts before saving an edit
  const { mutate: saveRequest } = updateRequestMutation
  const repeat = useRepeatCheck(saveRequest, storageKey)
  const { held: heldEdit, cancel: dropHeldEdit } = repeat

  // The ONE way the merge dialog is opened (kindred#2538 scan, finding 1).
  //
  // Both openers route through here so they cannot disagree about the order of
  // the pair -- and the order matters, because MergeRequestsForm seeds
  // `selectedTargetId` from `requests[0]` and that is POSTed as
  // `keep_target_from`. The conflict path previously built its pair from raw
  // `requests` while the toolbar used `mergeEligibility.requests` (built from
  // `sortedRequests`), so under a confidence/status/request sort the two
  // disagreed about which request survives a merge by default.
  //
  // Handed the requests themselves, only ordered by `sortedRequests`: looking
  // them up in the list would let a search or a filter hide a legitimate
  // member and open a one-item dialog.
  const openMergeFor = useCallback(
    (pair: BunkRequestsResponse[], offer?: MergeOffer) => {
      mergeDialog.open({ requests: orderByTablePosition(pair, sortedRequests), offer })
    },
    [sortedRequests, mergeDialog]
  )

  // Handle conflict resolution - merge instead
  const handleMergeConflict = useCallback(() => {
    if (heldEdit) {
      // Open merge modal with the two conflicting requests
      // Only rows in the list are selected: the bar's Approve and Reject must not reach one a filter hides.
      const { request, updates, existing } = heldEdit
      const pair = [request, existing]
      const listed = new Set(requests.map((r) => r.id))
      setSelectedRequests(new Set(pair.map((r) => r.id).filter((id) => listed.has(id))))
      // The edit was never saved, so the window is told what it asked for: the camper just picked is on the
      // other request; a type just picked goes on the edited one. The merge keeps that one's status, so a declined
      // one gives way to the other: it names the same camper, and a live request must not end up hidden behind it.
      const keepEdited = updates.requestee_id === undefined && request.status !== 'declined'
      openMergeFor(pair, {
        targetId: keepEdited ? request.id : existing.id,
        type: updates.request_type ?? request.request_type,
        approve: updates.status === 'resolved', // what a camper pick would have saved
      })
      dropHeldEdit()
    }
  }, [heldEdit, requests, dropHeldEdit, openMergeFor])

  const requestTypes = ['bunk_with', 'not_bunk_with', 'age_preference']

  // Get preview of selected request names for bulk action bar
  const getSelectedNamesPreview = useCallback(
    (maxDisplay: number = 2) => {
      const selectedReqs = sortedRequests.filter((r) => selectedRequests.has(r.id))
      const names = selectedReqs.map((r) => {
        const person = personMap.get(r.requester_id)
        if (person) {
          const firstName = person.first_name || ''
          const lastName = person.last_name || ''
          return `${firstName} ${lastName.charAt(0)}.`.trim()
        }
        return `#${r.requester_id}`
      })

      if (names.length === 0) return ''
      if (names.length <= maxDisplay) return names.join(', ')
      const displayed = names.slice(0, maxDisplay).join(', ')
      const remaining = names.length - maxDisplay
      return `${displayed} +${remaining}`
    },
    [sortedRequests, selectedRequests, personMap]
  )

  // #1310 — stable callbacks for memoized row children. Each closes over the
  // row's id rather than the row object, so identity is stable across renders.
  const handleSelectCamperId = useCallback((cmId: string) => {
    setSelectedCamperId(cmId)
  }, [])

  const handleSplitRow = useCallback(
    (request: BunkRequestsResponse) => {
      splitDialog.open(request)
    },
    [splitDialog]
  )

  const page = (
    // The box for ticked rows sits over the list, so a tick buys the last rows room to scroll clear of it.
    <div className={selectedRequests.size > 0 ? 'pb-20' : undefined}>
      <Card className="overflow-hidden">
        {/* One row: the name and the filters, then how many, the search and the buttons */}
        <ToolbarRow
          variant="listCard"
          rightMin={300}
          right={
            <>
              {/* Undo comes and goes, so it stands first. The group ends at the row's right end: after Undo, Create and
                  the end of the search are still where they were. */}
              {undoStack.canUndo && (
                <button
                  onClick={() => {
                    const entry = undoStack.pop()
                    if (!entry) return
                    entry.inverse().then(
                      () => {
                        toast.success(entry.label)
                      },
                      () => {
                        // On failure, push it back so user can retry
                        undoStack.push(entry)
                        toast.error('Undo failed — try again')
                      }
                    )
                  }}
                  disabled={updateRequestMutation.isPending}
                  className={KIT_BTN2}
                  title={undoStack.peek()?.label ?? 'Undo last action'}
                  aria-label={`Undo (${undoStack.stackSize})`}
                >
                  <Undo2 className="h-4 w-4" />
                  <span>Undo ({undoStack.stackSize})</span>
                </button>
              )}

              {/* Total count: none until the list is read, never "0 total" */}
              {!isLoading && !requestsFailed && (
                <ToolbarText variant="listCount">{sortedRequests.length} total</ToolbarText>
              )}

              <ToolbarSearch
                width={undoStack.canUndo ? 120 : 170}
                minWidth={40}
                type="text"
                placeholder="Search..."
                value={filters.searchQuery}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    searchQuery: e.target.value,
                  }))
                }
              />

              <button onClick={() => createDialog.open(true)} className={KIT_BTN}>
                <Plus className="h-4 w-4" />
                <span className="hidden sm:inline">Create</span>
              </button>
            </>
          }
        >
          <ToolbarText variant="listTitle">Requests</ToolbarText>
          {reviewCount > 0 && (
            <Chip shape="pill" tone="amber">
              {reviewCount}
            </Chip>
          )}

          <div className="flex items-center gap-2">
            <ToolbarText variant="flabel">Status:</ToolbarText>
            {['pending', 'declined', 'resolved'].map((status) => {
              const isSelected = filters.statuses.includes(status)
              return (
                <SwitchButton
                  key={status}
                  look="check-caps"
                  on={isSelected}
                  onClick={() => {
                    setFilters((prev) => ({
                      ...prev,
                      statuses: isSelected
                        ? prev.statuses.filter((s) => s !== status)
                        : [...prev.statuses, status],
                    }))
                  }}
                  aria-pressed={isSelected}
                >
                  {status}
                </SwitchButton>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            <ToolbarText variant="flabel">Type:</ToolbarText>
            {requestTypes.map((type) => {
              const isSelected = filters.requestTypes.includes(type)
              return (
                <SwitchButton
                  key={type}
                  look="check"
                  on={isSelected}
                  onClick={() => {
                    setFilters((prev) => ({
                      ...prev,
                      requestTypes: isSelected
                        ? prev.requestTypes.filter((t) => t !== type)
                        : [...prev.requestTypes, type],
                    }))
                  }}
                  aria-pressed={isSelected}
                >
                  {requestTypeLabel(type)}
                </SwitchButton>
              )
            })}
          </div>
        </ToolbarRow>

        {/* Request List */}
        <div className="overflow-hidden">
          {/* Table Header - Desktop only */}
          <div ref={headRef} className="request-table-grid sticky top-0 z-10">
            <div className={`${LOOK.th} flex items-center`}>
              <Checkbox
                checked={
                  selectedRequests.size === sortedRequests.length && sortedRequests.length > 0
                }
                onChange={toggleAllSelection}
              />
            </div>
            <SortableColumnHeader
              as="div"
              label="Requester"
              direction={sortDirectionFor('requester')}
              onSort={() => handleSort('requester')}
              className={`${LOOK.th} relative`}
              buttonClassName={HEAD_BTN}
              indicator={
                sortBy === 'requester' ? (
                  sortOrder === 'asc' ? (
                    <ChevronUp className="text-primary h-3 w-3" />
                  ) : (
                    <ChevronDown className="text-primary h-3 w-3" />
                  )
                ) : null
              }
            />
            <SortableColumnHeader
              as="div"
              label="Request"
              direction={sortDirectionFor('request')}
              onSort={() => handleSort('request')}
              className={`${LOOK.th} relative`}
              buttonClassName={HEAD_BTN}
              indicator={
                sortBy === 'request' ? (
                  sortOrder === 'asc' ? (
                    <ChevronUp className="text-primary h-3 w-3" />
                  ) : (
                    <ChevronDown className="text-primary h-3 w-3" />
                  )
                ) : null
              }
            />
            <div className={LOOK.th}>Type</div>
            <SortableColumnHeader
              as="div"
              label="Confidence"
              direction={sortDirectionFor('confidence')}
              onSort={() => handleSort('confidence')}
              className={`${LOOK.thMid} relative`}
              buttonClassName={`${HEAD_BTN} justify-center`}
              indicator={
                sortBy === 'confidence' ? (
                  sortOrder === 'asc' ? (
                    <ChevronUp className="text-primary h-3 w-3" />
                  ) : (
                    <ChevronDown className="text-primary h-3 w-3" />
                  )
                ) : null
              }
            />
            <SortableColumnHeader
              as="div"
              label="Status"
              direction={sortDirectionFor('status')}
              onSort={() => handleSort('status')}
              className={`${LOOK.thMid} relative`}
              buttonClassName={`${HEAD_BTN} justify-center`}
              indicator={
                sortBy === 'status' ? (
                  sortOrder === 'asc' ? (
                    <ChevronUp className="text-primary h-3 w-3" />
                  ) : (
                    <ChevronDown className="text-primary h-3 w-3" />
                  )
                ) : null
              }
            />
            <div className={LOOK.thNum}>Actions</div>
            <div className={LOOK.th} />
          </div>

          {/* Table Body */}
          <div
            className="relative overflow-auto"
            onScroll={(e) => {
              if (headRef.current)
                headRef.current.style.transform = `translateX(${String(-e.currentTarget.scrollLeft)}px)`
            }}
            style={{
              height: '600px',
              overscrollBehaviorY: 'contain',
            }}
          >
            {isLoading ? (
              <LoadingBlock>Loading requests...</LoadingBlock>
            ) : requestsFailed ? (
              <LoadError
                label="request"
                error={requestsError}
                onRetry={() => void refetchRequests()}
                frame={false}
              />
            ) : sortedRequests.length === 0 ? (
              <EmptyPanel frame={false} title="No requests match the current filters" />
            ) : (
              <>
                {/* Desktop Table Layout */}
                <div className="min-w-[1148px] pb-[200px]">
                  {sortedRequests.map((request) => {
                    const requester = personMap.get(request.requester_id)
                    const requestee =
                      request.requestee_id > 0 ? personMap.get(request.requestee_id) : undefined
                    const isExpanded = expandedRows.has(request.id)
                    const rowHasMultipleSources = hasMultipleSources(request)
                    // After a split the links stay on this request, so its source list says which still count.
                    const contributingSources = expandedSourceLinks.filter(
                      (link) =>
                        !Array.isArray(request.source_fields) ||
                        request.source_fields.includes(link.source_field)
                    )

                    return (
                      <div key={request.id} data-request-row-id={request.id}>
                        <RequestRowDesktop
                          request={request}
                          requester={requester}
                          requestee={requestee}
                          isSelected={selectedRequests.has(request.id)}
                          isExpanded={isExpanded}
                          sessionId={sessionId}
                          year={year}
                          sessionName={sessionName}
                          personMap={personMap}
                          hasMultipleSources={rowHasMultipleSources}
                          onToggleSelection={toggleRequestSelection}
                          onSelectCamper={handleSelectCamperId}
                          onValidatedUpdate={repeat.update}
                          onSplit={handleSplitRow}
                          onConfirmAction={openConfirmPopover}
                          onExpandRow={() => toggleRowExpansion(request.id, request)}
                        />
                        {isExpanded && (
                          <div
                            className="bg-parchment-50/50 dark:bg-forest-950/20 border-border border-b px-4 py-4"
                            data-testid="request-row-expanded-content"
                          >
                            {/* Round both columns: the camper's other requests join its line, and it joins the page's. */}
                            <Busy
                              busy={false}
                              what={undefined}
                              refreshFailed={
                                expandedSourceLinksStale && expandedMergedRequestId === request.id
                              }
                              onRetry={() => void refetchExpandedSourceLinks()}
                            >
                              <div className="ml-10 grid max-w-6xl grid-cols-1 gap-6 lg:grid-cols-2">
                                <div className="max-w-3xl space-y-3">
                                  {/* Merged Request: Show individual sources */}
                                  {hasMultipleSources(request) &&
                                  expandedMergedRequestId === request.id ? (
                                    <>
                                      <div>
                                        <h4 className="text-foreground mb-2 text-sm font-semibold">
                                          Contributing Sources
                                        </h4>
                                        {isLoadingExpandedSourceLinks ? (
                                          <StateLine loading as="div">
                                            Loading source details...
                                          </StateLine>
                                        ) : expandedSourceLinksFailed ? (
                                          <FailedLine
                                            onRetry={() => void refetchExpandedSourceLinks()}
                                          >
                                            Couldn&apos;t load the source details.
                                          </FailedLine>
                                        ) : contributingSources.length > 0 ? (
                                          <div className="space-y-3">
                                            {contributingSources.map((source, idx) => {
                                              return (
                                                <div
                                                  key={source.original_request_id || idx}
                                                  className={clsx(
                                                    'rounded-lg border p-3',
                                                    source.is_primary
                                                      ? 'border-primary/30 bg-primary/5'
                                                      : 'border-border bg-muted/20'
                                                  )}
                                                >
                                                  <div className="mb-1 flex items-center gap-2">
                                                    <span className="text-sm font-medium">
                                                      {formatSourceField(source.source_field)}
                                                    </span>
                                                    {source.is_primary && (
                                                      <Chip shape="pill" tone="ok">
                                                        <Star className="h-3 w-3" />
                                                        Primary
                                                      </Chip>
                                                    )}
                                                  </div>
                                                  <p className="text-muted-foreground text-sm">
                                                    {source.original_content?.trim() ? (
                                                      source.original_content
                                                    ) : (
                                                      <span className="italic">
                                                        No original text
                                                      </span>
                                                    )}
                                                  </p>
                                                  <p className="text-muted-foreground bg-muted/50 mt-1.5 rounded px-2 py-1 text-xs">
                                                    <span className="font-medium">
                                                      Processing Notes (AI Generated):
                                                    </span>{' '}
                                                    {source.parse_notes?.trim() ? (
                                                      source.parse_notes
                                                    ) : (
                                                      <span className="italic">
                                                        No AI intent notes
                                                      </span>
                                                    )}
                                                  </p>
                                                </div>
                                              )
                                            })}
                                          </div>
                                        ) : (
                                          // Fallback to request-level data if no source links found
                                          <p className="text-muted-foreground text-sm italic">
                                            Source details not available
                                          </p>
                                        )}
                                      </div>
                                    </>
                                  ) : (
                                    <>
                                      {/* Single Source Request: Original display */}
                                      <div>
                                        <h4 className="text-foreground mb-1 text-sm font-semibold">
                                          Bunking Related Notes
                                        </h4>
                                        {(() => {
                                          // Get field name(s) with proper fallback chain:
                                          // 1. source_fields (for merged requests - array)
                                          // 2. source_field (single field)
                                          // 3. ai_p1_reasoning.csv_source_field (AI processing)
                                          interface AiReasoningWithField {
                                            csv_source_field?: string
                                          }

                                          const sourceFields = request.source_fields
                                          const singleField = request.source_field
                                          const aiField =
                                            request.ai_p1_reasoning &&
                                            typeof request.ai_p1_reasoning === 'object' &&
                                            'csv_source_field' in request.ai_p1_reasoning
                                              ? ((request.ai_p1_reasoning as AiReasoningWithField)
                                                  .csv_source_field ?? '')
                                              : ''

                                          // Determine display field name
                                          let fieldName: string
                                          if (
                                            Array.isArray(sourceFields) &&
                                            sourceFields.length > 1
                                          ) {
                                            // Merged request: show all source fields combined
                                            fieldName = sourceFields
                                              .map((f) => formatSourceField(f))
                                              .join(' + ')
                                          } else {
                                            // Single source: use first available field
                                            const firstSourceField = Array.isArray(sourceFields)
                                              ? sourceFields[0]
                                              : undefined
                                            const field =
                                              (firstSourceField ?? singleField) || aiField || ''
                                            fieldName = field
                                              ? formatSourceField(field)
                                              : 'Unknown Field'
                                          }

                                          return (
                                            <p className="text-sm">
                                              <span className="font-medium">{fieldName}:</span>{' '}
                                              <span className="text-muted-foreground">
                                                {highlightSourceText(
                                                  request.original_text,
                                                  request.source_fragment
                                                ) || (
                                                  <span className="italic">No original text</span>
                                                )}
                                              </span>
                                            </p>
                                          )
                                        })()}
                                      </div>

                                      {/* Processing Notes - always show for single source */}
                                      <div>
                                        <h4 className="text-foreground mb-1 text-sm font-semibold">
                                          Processing Notes (AI Generated)
                                        </h4>
                                        <p className="text-muted-foreground text-sm">
                                          {request.parse_notes || (
                                            <span className="italic">No AI intent notes</span>
                                          )}
                                        </p>
                                      </div>
                                    </>
                                  )}

                                  {/* Metadata */}
                                  <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
                                    <span>
                                      Source:{' '}
                                      {safeSourceFromField(request.source_field) ?? 'unknown'}
                                    </span>
                                    {request.resolution_method && (
                                      <span>
                                        via{' '}
                                        <span className="font-medium">
                                          {request.resolution_method.replace(/_/g, ' ')}
                                        </span>
                                      </span>
                                    )}
                                    <span>
                                      Created:{' '}
                                      {formatDateLook(new Date(request.created), 'usMonthDayYear')}
                                    </span>
                                  </div>
                                </div>
                                <div className="max-w-xl">
                                  <CamperRequestSummary
                                    requesterCmId={request.requester_id}
                                    year={year}
                                    currentRequestId={request.id}
                                    requesterName={
                                      requester
                                        ? `${requester.first_name} ${requester.last_name}`.trim()
                                        : undefined
                                    }
                                  />
                                </div>
                              </div>
                            </Busy>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Help Text - Hidden on mobile to save space, shown on larger screens */}
        <div className="bg-forest-50/50 dark:bg-forest-900/50 border-border hidden border-t p-4 sm:block sm:p-6">
          <div className="flex gap-3">
            <AlertCircle className="text-forest-600 dark:text-forest-400 mt-0.5 h-5 w-5 flex-shrink-0" />
            <div className="text-forest-800 dark:text-forest-200 space-y-3 text-sm">
              <div>
                <p className="mb-1.5 font-medium">Confidence:</p>
                <div className="flex flex-wrap gap-2">
                  <Chip shape="pill" tone="ok">
                    <CheckCheck /> 95%+ Auto-resolved
                  </Chip>
                  <Chip shape="pill" tone="ok">
                    <CheckCircle /> 85-94% Spot-check
                  </Chip>
                  <Chip shape="pill" tone="amber">
                    &lt;85% Review needed
                  </Chip>
                </div>
              </div>
              <div>
                <p className="mb-1.5 font-medium">Disposition Reasons:</p>
                <div className="flex flex-wrap gap-2">
                  {(['exact_match', 'needs_review', 'target_not_attending', 'other'] as const).map(
                    (reason) => (
                      <Chip key={reason} shape="mark" tone={dispositionTone(reason)}>
                        {formatDispositionReason(reason)}
                      </Chip>
                    )
                  )}
                  <Chip shape="pill" tone="ok">
                    mutual
                  </Chip>
                </div>
              </div>
              <div>
                <p className="mb-1 font-medium">Review Guidelines:</p>
                <ul className="text-forest-700 dark:text-forest-300 ml-2 list-inside list-disc space-y-1">
                  <li>Focus on pending requests first — these need attention</li>
                  <li>Filter by status to review resolved or declined requests</li>
                  <li>Check AI intent notes for ambiguous requests that need clarification</li>
                  <li>Use bulk actions to quickly process similar requests</li>
                </ul>
              </div>
              <div>
                <p className="mb-1 font-medium">Action Meanings:</p>
                <ul className="text-forest-700 dark:text-forest-300 ml-2 list-inside list-disc space-y-1">
                  <li>
                    <strong>Approve (✓):</strong> Confirms the match. An upload or the nightly sync
                    can still decline or replace it, if the answer changes or either camper cancels
                    or switches session
                  </li>
                  <li>
                    <strong>Reject (✗):</strong> Marks as invalid (wrong match, not attending, etc.)
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        {/* Create Request Modal — always mounted (kindred#2538), so the close
            has something to fade. `nonce` is what wipes the eight form fields
            an unmount used to clear for free. */}
        <CreateRequestModal
          sessionId={sessionId}
          year={year}
          isOpen={createDialog.isOpen}
          nonce={createDialog.nonce}
          onClose={() => createDialog.close()}
        />

        {/* Camper Details Panel */}
        {selectedCamperId && (
          <CamperDetailsPanel
            camperId={selectedCamperId}
            onClose={() => setSelectedCamperId(null)}
            openedFromSessionCmId={sessionId}
          />
        )}

        {/* Merge Requests Modal — gated on the SNAPSHOT, not on `canMerge`
            (kindred#2538). An explicit null check, per useRetainedDialog: the
            hook's payload can be falsy, and `{data && …}` would be a truthiness
            test on it. Clearing the selection on success no longer empties the card
            grid mid-fade, because the dialog is reading the snapshot. */}
        {mergeDialog.data !== null && (
          <MergeRequestsModal
            isOpen={mergeDialog.isOpen}
            nonce={mergeDialog.nonce}
            afterLeave={mergeDialog.afterLeave}
            onClose={() => mergeDialog.close()}
            requests={mergeDialog.data.requests}
            offer={mergeDialog.data.offer}
            onMergeComplete={() => {
              mergeDialog.close()
              // Only the merged ones: staff may have opened another session since.
              untick(new Set(mergeDialog.data?.requests.map((r) => r.id)))
              toast.success('Requests merged successfully')
            }}
          />
        )}

        {/* Split Request Modal — gated on the SNAPSHOT (explicit null check,
            per useRetainedDialog), and neither close path nulls it. Nulling
            the request at close is what #2538's ⛔ section says re-creates the
            crash mid-exit-fade; `afterLeave` releases it once the fade is
            actually done. */}
        {splitDialog.data !== null && (
          <SplitRequestModal
            isOpen={splitDialog.isOpen}
            nonce={splitDialog.nonce}
            afterLeave={splitDialog.afterLeave}
            onClose={() => splitDialog.close()}
            request={splitDialog.data}
            sourceLinks={sourceLinks}
            isLoadingSourceLinks={isLoadingSourceLinks}
            sourceLinksFailed={absorbedRequestsFailed}
            sourceLinksStale={absorbedRequestsStale}
            ownSourceFailed={ownSourceLinkFailed && splitOwnSource === SOURCE_UNREAD}
            onRetrySources={() => {
              if (absorbedRequestsFailed || absorbedRequestsStale) void refetchAbsorbedRequests()
              if (ownSourceLinkFailed) void refetchOwnSourceLink()
            }}
            onSplitComplete={() => {
              splitDialog.close()
              toast.success('Request split successfully')
            }}
          />
        )}

        {/* Conflict Resolution Dialog */}
        {heldEdit && (
          <RepeatedRequestDialog
            existing={heldEdit.existing}
            sourceField={heldEdit.request.source_field}
            onCancel={dropHeldEdit}
            onMerge={handleMergeConflict}
            onProceed={repeat.proceed}
          />
        )}
      </Card>

      {/* What to do with the ticked rows: only while there are any */}
      {selectedRequests.size > 0 && (
        <ToolbarRow
          variant="picked"
          role="toolbar"
          aria-label={`Bulk actions for ${selectedRequests.size} selected requests`}
        >
          {/* Selection info */}
          <div className="flex min-w-0 items-center gap-3">
            <ToolbarText variant="picked">
              <Users className="text-primary h-4 w-4 flex-shrink-0" />
              <span>{selectedRequests.size} selected</span>
            </ToolbarText>
            <ToolbarText variant="bulkPreview">• {getSelectedNamesPreview()}</ToolbarText>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2">
            <button onClick={() => void handleBulkApprove()} className={KIT_BTN}>
              <CheckCircle className="h-4 w-4" />
              <span className="hidden sm:inline">Approve</span>
            </button>
            {mergeEligibility.canMerge && (
              <button
                onClick={() => openMergeFor(requests.filter((r) => selectedRequests.has(r.id)))}
                className={KIT_BTN}
                title="Merge these two requests into one"
              >
                <GitMerge className="h-4 w-4" />
                <span className="hidden sm:inline">Merge</span>
              </button>
            )}
            <button onClick={handleBulkReject} className={KIT_BTN_DANGER}>
              <XCircle className="h-4 w-4" />
              <span className="hidden sm:inline">Reject</span>
            </button>
          </div>
        </ToolbarRow>
      )}

      <ConfirmActionPopover
        isOpen={!!confirmPopover}
        anchorRect={confirmPopover?.anchorRect ?? { top: 0, left: 0, width: 0, height: 0 }}
        action={confirmPopover?.action ?? 'approve'}
        asksAge={requests.some((r) => r.id === confirmPopover?.requestId && needsAgeAnswer(r))}
        onConfirm={(age) => {
          if (!confirmPopover) return
          const { action, requestId } = confirmPopover
          if (action === 'approve') {
            handleApprove(requestId, age)
          } else {
            handleReject(requestId)
          }
          collapseRow(requestId)
          setConfirmPopover(null)
        }}
        onCancel={handleConfirmCancel}
      />

      {bulkConfirm && (
        <DialogFrame
          variant="bulk"
          onScrimClick={() => setBulkConfirm(null)}
          cardRef={bulkConfirmRef}
          role="dialog"
          aria-modal
          aria-labelledby="bulk-confirm-label"
        >
          {bulkConfirm.ids.length > 0 && (
            <p
              id="bulk-confirm-label"
              className={clsx(
                'text-foreground text-base font-medium',
                bulkConfirm.leftOut.length > 0 ? 'mb-2' : 'mb-5'
              )}
            >
              {bulkConfirm.action === 'approve'
                ? `Confirm approving ${bulkConfirm.ids.length} request${bulkConfirm.ids.length === 1 ? '' : 's'}?`
                : `Confirm declining ${bulkConfirm.ids.length} request${bulkConfirm.ids.length === 1 ? '' : 's'}?`}
            </p>
          )}
          {bulkConfirm.leftOut.length > 0 && (
            <p
              id={bulkConfirm.ids.length > 0 ? undefined : 'bulk-confirm-label'}
              className="text-muted-foreground mb-5 text-sm"
            >
              {bulkConfirm.leftOut.length === 1
                ? "1 age request doesn't say older or younger, so it stays as it is. Approve it on its own row."
                : `${bulkConfirm.leftOut.length} age requests don't say older or younger, so they stay as they are. Approve each on its own row.`}
            </p>
          )}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setBulkConfirm(null)} className={KIT_BTN2}>
              {bulkConfirm.ids.length > 0 ? 'Cancel' : 'Close'}
            </button>
            {bulkConfirm.ids.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  handleBulkConfirm(bulkConfirm.action, bulkConfirm.ids)
                  setBulkConfirm(null)
                }}
                className={bulkConfirm.action === 'approve' ? KIT_BTN : KIT_BTN_DANGER}
              >
                {bulkConfirm.action === 'approve' ? 'Approve' : 'Decline'}
              </button>
            )}
          </div>
        </DialogFrame>
      )}
    </div>
  )

  return (
    <Busy
      busy={false}
      what={undefined}
      refreshFailed={requestsStale || namesFailed || namesStale}
      failedWords={
        namesFailed ? unreadWords("Couldn't load the campers' names.", requestsStale) : undefined
      }
      onRetry={() => {
        if (requestsStale) void refetchRequests()
        if (namesFailed || namesStale) void refetchNames()
      }}
    >
      {page}
    </Busy>
  )
}
