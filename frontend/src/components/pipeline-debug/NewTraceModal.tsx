/**
 * NewTraceModal - Modal for selecting campers and running targeted pipeline traces.
 *
 * Three input tabs:
 * 1. Search by Name — type-ahead person search, loads their original requests
 * 2. Paste CM ID — enter a single CampMinder ID
 * 3. Browse Requests — filterable table of all original_bunk_requests
 *
 * Bottom controls: session dropdown, stop-after phase dropdown, and Run Trace / Cancel buttons.
 */

import { useState, useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { X, Search } from 'lucide-react'
import { Chip } from '../../kit/Chip'
import { PageTab, PAGE_TAB_BAR } from '../../kit/PageTab'
import { useSearchPersons } from '../../hooks/useSearchPersons'
import { useOriginalRequestsByCamper } from '../../hooks/useOriginalRequestsByCamper'
import { useApiWithAuth } from '../../hooks/useApiWithAuth'
import { pipelineDebugService } from '../../services/pipelineDebug'
import { queryKeys, userDataOptions } from '../../utils/queryKeys'
import { PHASE_ORDER } from './types'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { PHASE_LABELS } from './phaseDescriptions'
import type { PersonSearchItem, OriginalRequestItem } from './types'
import { LoadingBlock, Spinner, StateLine } from '../../kit/States'
import { DialogFrame } from '../../kit/DialogFrame'
import { Picker } from '../../kit/Picker'
import { ToolbarLabel } from '../../kit/Toolbar'
import { Checkbox } from '../../kit/Checkbox'
import {
  KIT_BTN,
  KIT_BTN2,
  KIT_CARD_HEADING,
  KIT_FIELD,
  KIT_GLYPH_BTN,
  KIT_NUM,
  KIT_QUIET_LINK_SM,
} from '../../kit/tokens'

const LOOK = TABLE_LOOK.grid

/** Tall enough for an open filter list. The scroll box around it still gives way, so the foot stays on a short window. */
const TAB_BODY = 'min-h-[298px] space-y-3'

interface NewTraceModalProps {
  isOpen: boolean
  onClose: () => void
  onRunTrace: (
    originalRequestIds: string[],
    sessionCmIds: number[],
    stopAtPhase: string | null
  ) => void
  isRunning: boolean
  year: number
  error?: string | null
}

export function NewTraceModal({
  isOpen,
  onClose,
  onRunTrace,
  isRunning,
  year,
  error,
}: NewTraceModalProps) {
  const [activeTab, setActiveTab] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [selectedPerson, setSelectedPerson] = useState<PersonSearchItem | null>(null)
  const [selectedPersonSessions, setSelectedPersonSessions] = useState<number[]>([])
  const [selectedRequestIds, setSelectedRequestIds] = useState<Set<string>>(new Set())
  const [stopAtPhase, setStopAtPhase] = useState<string | null>(null)
  const [pastedCmIds, setPastedCmIds] = useState('')
  const [pastedCmId, setPastedCmId] = useState<number | null>(null)

  // Browse tab filters
  const [browseSessionFilter, setBrowseSessionFilter] = useState<number | null>(null)
  const [browseFieldFilter, setBrowseFieldFilter] = useState<string>('')
  const [browseProcessedFilter, setBrowseProcessedFilter] = useState<string>('all')

  // Session dropdown for run controls
  const [selectedSession, setSelectedSession] = useState<number | null>(null)

  const { fetchWithAuth } = useApiWithAuth()

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery), 300)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Person search hook
  const {
    data: searchResults,
    isLoading: isSearching,
    isError: isSearchError,
  } = useSearchPersons(debouncedQuery, year)

  // Load requests for selected person
  const selectedCmId = activeTab === 0 ? (selectedPerson?.cm_id ?? null) : pastedCmId
  const {
    data: requestsData,
    isLoading: isLoadingRequests,
    isError: isRequestsError,
  } = useOriginalRequestsByCamper(selectedCmId, year)

  // Auto-select all requests when they load
  useEffect(() => {
    if (requestsData?.items) {
      setSelectedRequestIds(new Set(requestsData.items.map((r: OriginalRequestItem) => r.id)))
    }
  }, [requestsData])

  // Group requests by source field
  const requestsBySource = useMemo(() => {
    if (!requestsData?.items) return new Map<string, OriginalRequestItem[]>()
    const map = new Map<string, OriginalRequestItem[]>()
    for (const req of requestsData.items) {
      const group = map.get(req.source_field) ?? []
      group.push(req)
      map.set(req.source_field, group)
    }
    return map
  }, [requestsData])

  // Browse tab: fetch original requests with filters.
  // Build filter object without undefined values to satisfy exactOptionalPropertyTypes.
  const browseQueryKeyFilters = useMemo(() => {
    const f: { session_cm_id?: number; source_field?: string } = {}
    if (browseSessionFilter !== null) f.session_cm_id = browseSessionFilter
    if (browseFieldFilter) f.source_field = browseFieldFilter
    return f
  }, [browseSessionFilter, browseFieldFilter])

  const {
    data: browseData,
    isLoading: isBrowseLoading,
    isError: isBrowseError,
  } = useQuery({
    queryKey: queryKeys.browseOriginalRequests(year, browseQueryKeyFilters),
    queryFn: () =>
      pipelineDebugService.fetchOriginalRequests(
        year,
        { ...browseQueryKeyFilters, limit: 200 },
        fetchWithAuth
      ),
    enabled: activeTab === 2,
    ...userDataOptions,
  })

  // Client-side processed filter for browse results
  const filteredBrowseItems = useMemo(() => {
    if (!browseData?.items) return []
    if (browseProcessedFilter === 'all') return browseData.items
    const isProcessed = browseProcessedFilter === 'processed'
    return browseData.items.filter((item) => item.processed === isProcessed)
  }, [browseData, browseProcessedFilter])

  // Derive available sessions for the run controls session dropdown.
  // Tab 1 (Search) populates sessions from the selected person's enrollments.
  // Tab 2/3 don't carry session info, so sessions remain from the last selection.
  const availableSessions = selectedPersonSessions

  function handleSelectPerson(person: PersonSearchItem) {
    setSelectedPerson(person)
    setSelectedPersonSessions(person.sessions)
    setSelectedRequestIds(new Set())
  }

  function handleToggleRequest(id: string) {
    setSelectedRequestIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  function handleLoadPastedIds() {
    const trimmed = pastedCmIds.trim()
    if (/^\d+$/.test(trimmed)) {
      setPastedCmId(Number(trimmed))
      setSelectedRequestIds(new Set())
    }
  }

  function handleRunTrace() {
    if (selectedRequestIds.size === 0) return
    const sessions = selectedSession ? [selectedSession] : selectedPersonSessions
    onRunTrace(Array.from(selectedRequestIds), sessions, stopAtPhase)
  }

  function handleToggleBrowseSelectAll() {
    const allIds = filteredBrowseItems.map((item) => item.id)
    const allSelected = allIds.every((id) => selectedRequestIds.has(id))
    setSelectedRequestIds((prev) => {
      const next = new Set(prev)
      if (allSelected) {
        allIds.forEach((id) => next.delete(id))
      } else {
        allIds.forEach((id) => next.add(id))
      }
      return next
    })
  }

  if (!isOpen) return null

  const tabs = ['Search by Name', 'Paste CM ID', 'Browse']

  return (
    <DialogFrame variant="trace">
      {/* Header */}
      <div className="border-border flex items-center justify-between border-b px-6 py-4">
        <h2 className={KIT_CARD_HEADING}>New Trace</h2>
        <button onClick={onClose} aria-label="Close" className={KIT_GLYPH_BTN}>
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Tabs */}
      <div className={`${PAGE_TAB_BAR['rule-row']} px-6`}>
        {tabs.map((label, i) => (
          <PageTab key={label} look="pill" active={activeTab === i} onClick={() => setActiveTab(i)}>
            {label}
          </PageTab>
        ))}
      </div>

      {/* What the trace runs with. Up here and not in the foot, where an open list would be cut off. */}
      <div className="border-border flex items-center gap-3 border-b px-6 py-2">
        <ToolbarLabel text="Session">
          <Picker
            label="Session"
            value={selectedSession ?? ''}
            options={[
              { value: '', label: 'All sessions' },
              ...availableSessions.map((sid) => ({ value: sid, label: String(sid) })),
            ]}
            onChange={(v: number | '') => setSelectedSession(v || null)}
          />
        </ToolbarLabel>
        <ToolbarLabel text="Stop after">
          <Picker
            label="Stop after"
            value={stopAtPhase ?? ''}
            options={[
              { value: '', label: 'Full pipeline' },
              ...PHASE_ORDER.map((phase) => ({ value: phase, label: PHASE_LABELS[phase] })),
            ]}
            onChange={(v) => setStopAtPhase(v || null)}
          />
        </ToolbarLabel>
      </div>

      {/* Tab Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {/* Tab 1: Search by Name */}
        {activeTab === 0 && (
          <div className={TAB_BODY}>
            <div className="relative">
              <Search className="text-muted-foreground absolute top-[7px] left-2.5 h-4 w-4" />
              <input
                type="text"
                placeholder="Search camper name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`${KIT_FIELD} w-full pl-8`}
              />
            </div>

            {/* Search results */}
            {isSearching && <LoadingBlock variant="amber">Searching...</LoadingBlock>}

            {isSearchError && (
              <StateLine tone="red600SmPaired">Search failed. Please try again.</StateLine>
            )}

            {searchResults?.items && !selectedPerson && (
              <ul className="divide-border border-border divide-y rounded-lg border">
                {searchResults.items.map((person: PersonSearchItem) => (
                  <li key={person.cm_id}>
                    <button
                      onClick={() => handleSelectPerson(person)}
                      className="hover:bg-muted w-full px-3 py-2 text-left text-sm transition-colors"
                    >
                      <span className="font-medium">
                        {person.first_name} {person.last_name}
                      </span>
                      <span className="text-muted-foreground ml-2 text-xs">
                        {person.grade !== null && `grade ${person.grade}, `}
                        CM ID: {person.cm_id}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {/* Selected person and their requests */}
            {selectedPerson && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">
                    {selectedPerson.first_name} {selectedPerson.last_name}
                  </span>
                  <button
                    onClick={() => {
                      setSelectedPerson(null)
                      setSelectedRequestIds(new Set())
                      setSearchQuery('')
                    }}
                    className={KIT_QUIET_LINK_SM}
                  >
                    Change
                  </button>
                </div>
                {renderRequestsList()}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Paste CM ID */}
        {activeTab === 1 && (
          <div className={TAB_BODY}>
            <div className="flex gap-2">
              <textarea
                placeholder="Enter a CampMinder ID (e.g. 12345)"
                value={pastedCmIds}
                onChange={(e) => setPastedCmIds(e.target.value)}
                rows={2}
                className={`${KIT_FIELD.replace('h-[30px]', '')} flex-1 py-1.5`}
              />
              <button onClick={handleLoadPastedIds} className={`${KIT_BTN} self-start`}>
                Load
              </button>
            </div>
            {pastedCmId && renderRequestsList()}
          </div>
        )}

        {/* Tab 3: Browse */}
        {activeTab === 2 && (
          <div className={TAB_BODY}>
            {/* Filters */}
            <div className="flex flex-wrap gap-2">
              <input
                type="number"
                placeholder="Session CM ID"
                value={browseSessionFilter ?? ''}
                onChange={(e) =>
                  setBrowseSessionFilter(e.target.value ? Number(e.target.value) : null)
                }
                aria-label="Session filter"
                className={`${KIT_NUM.replace('text-right', '')} w-32`}
              />
              <Picker
                label="Source field filter"
                value={browseFieldFilter}
                options={[
                  { value: '', label: 'All fields' },
                  { value: 'bunk_request_form', label: 'bunk_request_form' },
                  { value: 'staff_not_bunk_with', label: 'staff_not_bunk_with' },
                  { value: 'bunking_notes', label: 'bunking_notes' },
                  { value: 'internal_notes', label: 'internal_notes' },
                  { value: 'socialize_with', label: 'socialize_with' },
                ]}
                onChange={setBrowseFieldFilter}
              />
              <Picker
                label="Processed status filter"
                value={browseProcessedFilter}
                options={[
                  { value: 'all', label: 'All statuses' },
                  { value: 'processed', label: 'Processed' },
                  { value: 'unprocessed', label: 'Unprocessed' },
                ]}
                onChange={setBrowseProcessedFilter}
              />
            </div>

            {/* Loading / Error / Empty states */}
            {isBrowseLoading && <LoadingBlock variant="amber">Loading requests...</LoadingBlock>}

            {isBrowseError && (
              <StateLine tone="red600SmPaired">
                Failed to load requests. Please try again.
              </StateLine>
            )}

            {!isBrowseLoading && !isBrowseError && filteredBrowseItems.length === 0 && (
              <StateLine tone="barkSm" className="py-4 text-center">
                No requests found matching the current filters.
              </StateLine>
            )}

            {/* Results table */}
            {filteredBrowseItems.length > 0 && (
              <div className="border-border max-h-[300px] overflow-y-auto rounded-xl border">
                <table className={LOOK.table}>
                  <thead className="sticky top-0">
                    <tr>
                      <th className={LOOK.th}>
                        <Checkbox
                          checked={
                            filteredBrowseItems.length > 0 &&
                            filteredBrowseItems.every((item) => selectedRequestIds.has(item.id))
                          }
                          onChange={handleToggleBrowseSelectAll}
                          look="amber"
                          aria-label="Select all"
                        />
                      </th>
                      <th className={LOOK.th}>Requester</th>
                      <th className={LOOK.th}>Field</th>
                      <th className={LOOK.th}>Content</th>
                      <th className={LOOK.th}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBrowseItems.map((req) => (
                      <tr key={req.id}>
                        <td className={LOOK.td}>
                          <Checkbox
                            checked={selectedRequestIds.has(req.id)}
                            onChange={() => handleToggleRequest(req.id)}
                            look="amber"
                          />
                        </td>
                        <td className={LOOK.td}>{req.requester_name}</td>
                        <td className={LOOK.tdMuted}>{req.source_field}</td>
                        <td
                          className={`${LOOK.td} w-full max-w-0`}
                          title={req.original_text || undefined}
                        >
                          {req.original_text || <em className="text-muted-foreground">empty</em>}
                        </td>
                        <td className={LOOK.td}>
                          <Chip
                            shape="full-2x0.5-xs-m+inline-block"
                            tone={
                              req.processed
                                ? 'green-100.green-700.d-green-900_30.green-400'
                                : 'amber-100.amber-700.d-amber-900_30.amber-400'
                            }
                          >
                            {req.processed ? 'Processed' : 'Unprocessed'}
                          </Chip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {browseData && (
              <p className="text-muted-foreground text-xs">
                Showing {filteredBrowseItems.length} of {browseData.total} requests
              </p>
            )}
          </div>
        )}
      </div>

      {/* Run Controls */}
      <div className="border-border flex items-center justify-end gap-3 border-t px-6 py-4">
        <div className="flex items-center gap-2">
          {error && <StateLine tone="red600SmPaired">{error}</StateLine>}
          <button onClick={onClose} className={KIT_BTN2}>
            Cancel
          </button>
          <button
            onClick={handleRunTrace}
            disabled={selectedRequestIds.size === 0 || isRunning}
            className={KIT_BTN}
          >
            {isRunning && <Spinner size="4" />}
            Run Trace
          </button>
        </div>
      </div>
    </DialogFrame>
  )

  /** Shared renderer for the requests list with checkboxes, grouped by source. */
  function renderRequestsList() {
    if (isLoadingRequests) {
      return <LoadingBlock variant="amber">Loading requests...</LoadingBlock>
    }

    if (isRequestsError) {
      return <StateLine tone="red600SmPaired">Failed to load requests. Please try again.</StateLine>
    }

    if (!requestsData?.items || requestsData.items.length === 0) {
      return (
        <StateLine tone="barkSm" className="py-2">
          No original requests found for this camper.
        </StateLine>
      )
    }

    return (
      <div className="space-y-3">
        {Array.from(requestsBySource.entries()).map(([source, requests]) => (
          <div key={source}>
            <div className="text-muted-foreground mb-1 text-xs font-semibold">{source}</div>
            <ul className="space-y-1">
              {requests.map((req: OriginalRequestItem) => (
                <li key={req.id} className="flex items-start gap-2">
                  <Checkbox
                    checked={selectedRequestIds.has(req.id)}
                    onChange={() => handleToggleRequest(req.id)}
                    look="amber"
                    className="mt-0.5"
                  />
                  <span className="text-sm">
                    {req.original_text || <em className="text-muted-foreground">empty</em>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    )
  }
}
