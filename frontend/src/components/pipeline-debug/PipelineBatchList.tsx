/**
 * PipelineBatchList - Summary table for pipeline debug batch overview.
 *
 * Receives the full row set for a run in `items` and performs all filtering,
 * sorting and searching in-memory. The search input is local-only and never
 * triggers a network round-trip. Scrolling is virtualized with
 * `useVirtualTable` so thousands of rows stay smooth.
 *
 * Columns: camper name, target name, source field, status, disposition/
 * reason, confidence, resolution method, Phase 3 triggered, AI reasoning.
 * Status / disposition / confidence are color-coded.
 */

import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react'
import type { PipelineSummaryItem, PipelineSummaryFilters } from './types'
import { formatSourceField } from '../../utils/formatSourceField'
import { sourceFieldTone } from '../../utils/sourceFieldColors'
import { dispositionTone, statusTone, confidenceTone } from '../../utils/dispositionColors'
import { useVirtualTable } from '../../hooks/useVirtualTable'
import { Chip } from '../../kit/Chip'
import { SortableColumnHeader } from '../../kit/SortableColumnHeader'
import { EmptyPanel, ErrorPanel, LoadingBlock } from '../../kit/States'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { Picker } from '../../kit/Picker'
import { Toolbar, ToolbarLabel } from '../../kit/Toolbar'
import { ToolbarSearch } from '../../kit/ToolbarSearch'
import { KIT_FLABEL, KIT_NUM } from '../../kit/tokens'

/** The kit's grid row: 5px, its 20px lines, 5px and the rule. */
const LINE_HEIGHT = 20
const ROW_REST = 11

/** About how many letters of Reasoning go on one line: a guess at a row's height until the row is drawn and measured. */
const LETTERS_A_LINE = 52
const guessRowHeight = (_index: number, item: PipelineSummaryItem) =>
  Math.max(1, Math.ceil(item.ai_reasoning_summary.length / LETTERS_A_LINE)) * LINE_HEIGHT + ROW_REST

/** The virtualized viewport's height at most: a short run's box ends at its last row. */
const VIRTUAL_VIEWPORT_HEIGHT = 696

/** Column definitions for sortable headers. */
const SORTABLE_COLUMNS: Array<{
  label: string
  field: keyof PipelineSummaryItem
}> = [
  { label: 'Camper', field: 'requester_name' },
  { label: 'Target', field: 'target_name' },
  { label: 'Source', field: 'source_field' },
  { label: 'Status', field: 'final_status' },
  { label: 'Reason', field: 'disposition_reason' },
  { label: 'Confidence', field: 'final_confidence' },
  { label: 'Method', field: 'resolution_method' },
  { label: 'P3', field: 'phase3_triggered' },
  { label: 'Reasoning', field: 'ai_reasoning_summary' },
]

const LOOK = TABLE_LOOK.grid

/** Shared CSS grid template for header + rows so columns stay aligned.
 *  Method is as wide as the longest method the pipeline writes (`ai_candidate_disambiguated`), and Reasoning as wide as
 *  40 to 60 letters. Both show all their words, on as many lines as it takes. What is left over goes to the names. */
const PIPELINE_GRID_COLS =
  'grid-cols-[minmax(160px,1fr)_minmax(160px,1fr)_150px_98px_188px_100px_204px_56px_360px]'

/** The least of every column together. In a narrower window the list scrolls sideways in its own box. */
const PIPELINE_MIN_WIDTH = 1476

/** Camper's width while the list scrolls sideways: it stays in place, over the columns that pass under it. */
const CAMPER_WIDTH = 160

/** The box keeps Camper's room free when it brings a head into view, and Camper's own head stands in that room: a click on
 *  it would throw the list to the left. So the browser is told to look for it one Camper further right. */
const CAMPER_IN_VIEW = '-scroll-ml-[160px] scroll-mr-[160px]'

/** Shift+Tab brings a row that is wholly under the head, which is 26px, out below it. */
const CLEAR_OF_HEAD = 'scroll-mt-[26px]'

/** A cell that is never cut: it takes another line instead. */
const WHOLE = `${LOOK.tdMuted} !whitespace-normal [overflow-wrap:anywhere]`

/** Local sort state: field + direction. */
type SortState = { field: keyof PipelineSummaryItem; desc: boolean } | null

interface PipelineBatchListProps {
  /** ALL rows for the selected run. Filtering/sorting/search happen client-side. */
  items: PipelineSummaryItem[]
  /**
   * Server-roundtrip filters (status, source_field, session, etc.) — still
   * applied client-side but owned by the parent so state survives nav. The
   * `search` / `page` / `sort` / `per_page` fields are no longer used and are
   * tolerated for backward compatibility.
   */
  filters: PipelineSummaryFilters
  onFiltersChange: (filters: PipelineSummaryFilters) => void
  onRowClick: (traceId: string) => void
  isLoading: boolean
  error?: Error | null
}

export function PipelineBatchList({
  items,
  filters,
  onFiltersChange,
  onRowClick,
  isLoading,
  error,
}: PipelineBatchListProps) {
  // Local, never-leaves-the-component search text — no debounce, no min char.
  const [searchText, setSearchText] = useState('')

  // Local sort state — initialized from filters.sort for back-compat, but
  // all toggles stay client-side (never calls onFiltersChange).
  const [sort, setSort] = useState<SortState>(() => parseSortFilter(filters.sort))

  /** Update a single filter value and notify parent. */
  function updateFilter<K extends keyof PipelineSummaryFilters>(
    key: K,
    value: PipelineSummaryFilters[K]
  ) {
    onFiltersChange({ ...filters, [key]: value })
  }

  /** Toggle sort on a column: none → asc → desc → none. */
  function toggleSort(field: keyof PipelineSummaryItem) {
    setSort((current) => {
      if (current?.field !== field) return { field, desc: false }
      if (!current.desc) return { field, desc: true }
      return null
    })
  }

  // Apply all filters + search + sort client-side over the full in-memory list.
  const visibleItems = useMemo(() => {
    const q = searchText.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (
        q &&
        !item.requester_name.toLowerCase().includes(q) &&
        !item.target_name.toLowerCase().includes(q)
      ) {
        return false
      }
      if (filters.final_status && item.final_status !== filters.final_status) return false
      if (filters.source_field && item.source_field !== filters.source_field) return false
      if (filters.resolution_method && item.resolution_method !== filters.resolution_method) {
        return false
      }
      if (filters.session_cm_id !== undefined && item.session_cm_id !== filters.session_cm_id) {
        return false
      }
      if (
        filters.phase3_triggered !== undefined &&
        item.phase3_triggered !== filters.phase3_triggered
      ) {
        return false
      }
      if (filters.pre_p1_action && item.pre_p1_action !== filters.pre_p1_action) return false
      if (filters.min_confidence !== undefined && item.final_confidence < filters.min_confidence) {
        return false
      }
      if (filters.max_confidence !== undefined && item.final_confidence > filters.max_confidence) {
        return false
      }
      return true
    })

    if (!sort) return filtered
    const { field, desc } = sort
    return filtered.toSorted((a, b) => {
      const cmp = compareValues(a[field], b[field])
      return desc ? -cmp : cmp
    })
  }, [items, filters, searchText, sort])

  // Always instantiate the virtualizer (hooks order must be stable). It's
  // fine if the result isn't rendered because of loading/empty/error states.
  const { parentRef, rowVirtualizer } = useVirtualTable({
    data: visibleItems,
    height: VIRTUAL_VIEWPORT_HEIGHT,
    rowHeightPreset: 'dynamic',
    estimateRowSize: guessRowHeight,
    measuresRows: true,
    overscan: 15,
  })

  if (isLoading) {
    return <LoadingBlock>Loading summary data...</LoadingBlock>
  }

  if (error) {
    return <ErrorPanel title="Failed to load pipeline data" />
  }

  return (
    <div className="space-y-3">
      {/* Filter bar: one row, the kit's */}
      <Toolbar
        left={
          <>
            <ToolbarLabel text="Status" variant="field">
              <Picker
                label="Status"
                value={filters.final_status ?? ''}
                options={[
                  { value: '', label: 'All' },
                  { value: 'RESOLVED', label: 'Resolved' },
                  { value: 'PENDING', label: 'Pending' },
                  { value: 'DECLINED', label: 'Declined' },
                ]}
                onChange={(v) => updateFilter('final_status', v || undefined)}
              />
            </ToolbarLabel>
            <ToolbarLabel text="Source" variant="field" cuts>
              <Picker
                fill
                label="Source"
                value={filters.source_field ?? ''}
                options={[
                  { value: '', label: 'All' },
                  { value: 'bunk_request_form', label: formatSourceField('bunk_request_form') },
                  {
                    value: 'staff_not_bunk_with',
                    label: formatSourceField('staff_not_bunk_with'),
                  },
                  { value: 'bunking_notes', label: formatSourceField('bunking_notes') },
                  { value: 'internal_notes', label: formatSourceField('internal_notes') },
                  { value: 'socialize_with', label: formatSourceField('socialize_with') },
                ]}
                onChange={(v) => updateFilter('source_field', v || undefined)}
              />
            </ToolbarLabel>
            <ToolbarLabel text="Method" variant="field" cuts>
              <Picker
                fill
                label="Method"
                value={filters.resolution_method ?? ''}
                options={[
                  { value: '', label: 'All' },
                  { value: 'exact_match', label: 'Exact Match' },
                  { value: 'fuzzy_match', label: 'Fuzzy Match' },
                  { value: 'phonetic_match', label: 'Phonetic Match' },
                  { value: 'school_disambiguation', label: 'School' },
                  { value: 'prior_bunkmate_exact', label: 'Prior Bunkmate (exact)' },
                  { value: 'prior_bunkmate_first_name', label: 'Prior Bunkmate (first)' },
                  { value: 'ai_id_validated', label: 'AI ID Validated' },
                  { value: 'ai_candidate_disambiguated', label: 'AI Candidate' },
                  { value: 'ai_disambiguation', label: 'AI Disambiguation' },
                  { value: 'social_graph_auto', label: 'Social Graph' },
                  { value: 'age_preference', label: 'Age Preference' },
                  { value: 'staff_filtered', label: 'Staff Filtered' },
                  { value: 'placeholder', label: 'Placeholder' },
                  { value: 'unresolved', label: 'Unresolved' },
                ]}
                onChange={(v) => updateFilter('resolution_method', v || undefined)}
              />
            </ToolbarLabel>
            <ToolbarLabel text="Phase 3" variant="field">
              <Picker
                label="Phase 3"
                value={
                  filters.phase3_triggered === undefined ? '' : String(filters.phase3_triggered)
                }
                options={[
                  { value: '', label: 'All' },
                  { value: 'true', label: 'Yes' },
                  { value: 'false', label: 'No' },
                ]}
                onChange={(v) =>
                  updateFilter('phase3_triggered', v === '' ? undefined : v === 'true')
                }
              />
            </ToolbarLabel>
            <ToolbarLabel text="Confidence" variant="field">
              <input
                id="filter-min-conf"
                type="number"
                min="0"
                max="1"
                step="0.05"
                placeholder="Min"
                aria-label="Lowest confidence"
                value={filters.min_confidence ?? ''}
                onChange={(e) =>
                  updateFilter(
                    'min_confidence',
                    e.target.value === '' ? undefined : Number(e.target.value)
                  )
                }
                className={`${KIT_NUM} w-14`}
              />
              <span className={KIT_FLABEL}>-</span>
              <input
                id="filter-max-conf"
                type="number"
                min="0"
                max="1"
                step="0.05"
                placeholder="Max"
                aria-label="Highest confidence"
                value={filters.max_confidence ?? ''}
                onChange={(e) =>
                  updateFilter(
                    'max_confidence',
                    e.target.value === '' ? undefined : Number(e.target.value)
                  )
                }
                className={`${KIT_NUM} w-14`}
              />
            </ToolbarLabel>
          </>
        }
        status={`${String(visibleItems.length)} ${visibleItems.length === 1 ? 'result' : 'results'}${visibleItems.length === items.length ? '' : ` of ${String(items.length)}`}`}
        right={
          <ToolbarSearch
            variant="kitFixed"
            type="text"
            placeholder="Search names..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        }
      />

      {/* Grid-based virtualized list (not HTML table — avoids table/tbody
          display-mode foot-guns when combined with absolute-positioned rows). */}
      {visibleItems.length === 0 ? (
        <EmptyPanel icon={Search} title="No results found." detail="Try adjusting filters." />
      ) : (
        <div className={`${LOOK.frame} !overflow-hidden`}>
          <div
            ref={parentRef}
            className="group/scroll overflow-auto text-sm"
            // On the box itself, not in state: a search with no match takes the box away, and the next one starts at its left.
            onScroll={(e) => {
              e.currentTarget.dataset['scrolled'] = String(e.currentTarget.scrollLeft > 0)
            }}
            // Tab brings a head that is wholly under Camper out beside it.
            style={{
              maxHeight: `${VIRTUAL_VIEWPORT_HEIGHT}px`,
              scrollPaddingLeft: `${CAMPER_WIDTH}px`,
            }}
          >
            {/* The whole table, never narrower than its columns: the head and the rows scroll sideways as one. */}
            <div style={{ minWidth: `${PIPELINE_MIN_WIDTH}px` }}>
              {/* Sticky header row */}
              <div role="row" className={`sticky top-0 z-10 grid ${PIPELINE_GRID_COLS}`}>
                {SORTABLE_COLUMNS.map((col) => {
                  const isActive = sort?.field === col.field
                  const isDesc = isActive && sort.desc
                  return (
                    <SortableColumnHeader
                      as="div"
                      key={col.field}
                      label={col.label}
                      direction={isActive ? (isDesc ? 'descending' : 'ascending') : null}
                      onSort={() => {
                        toggleSort(col.field)
                      }}
                      indicator={
                        isActive ? (
                          isDesc ? (
                            <ArrowDown className="h-3 w-3" />
                          ) : (
                            <ArrowUp className="h-3 w-3" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3 w-3 opacity-0 group-hover:opacity-100" />
                        )
                      }
                      className={`${LOOK.th} group ${col.field === 'requester_name' ? LOOK.pin : ''}`}
                      buttonClassName={`hover:text-foreground text-left select-none ${col.field === 'requester_name' ? CAMPER_IN_VIEW : ''}`}
                    />
                  )
                })}
              </div>

              {/* Virtualized body — a relatively-positioned spacer whose height
                represents all rows; each row is absolutely positioned. */}
              <div
                role="rowgroup"
                className="relative"
                style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
              >
                {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const item = visibleItems[virtualRow.index]
                  if (!item) return null
                  return (
                    <div
                      key={item.id}
                      role="row"
                      tabIndex={0}
                      ref={rowVirtualizer.measureElement}
                      data-index={virtualRow.index}
                      onClick={() => onRowClick(item.trace_id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onRowClick(item.trace_id)
                        }
                      }}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                      className={`${LOOK.rowOpens} ${CLEAR_OF_HEAD} focus-visible:ring-forest-500 grid focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset ${PIPELINE_GRID_COLS}`}
                    >
                      <div
                        className={`${LOOK.td} ${LOOK.pin} font-medium`}
                        title={item.requester_name}
                      >
                        {item.requester_name}
                      </div>
                      <div className={LOOK.td} title={item.target_name}>
                        {item.target_name}
                      </div>
                      <div className={LOOK.td}>
                        <Chip
                          shape="mark"
                          tone={sourceFieldTone(item.source_field)}
                          title={formatSourceField(item.source_field)}
                        >
                          {formatSourceField(item.source_field)}
                        </Chip>
                      </div>
                      <div className={LOOK.td}>
                        <Chip shape="pill" tone={statusTone(item.final_status)}>
                          {item.final_status}
                        </Chip>
                      </div>
                      <div
                        className={LOOK.td}
                        title={
                          item.is_reciprocal
                            ? [item.disposition_reason, 'reciprocal'].filter(Boolean).join(', ')
                            : undefined
                        }
                      >
                        <div className="flex h-5 items-center gap-1">
                          {item.disposition_reason ? (
                            <Chip
                              shape="mark"
                              tone={dispositionTone(item.disposition_reason)}
                              title={item.disposition_reason}
                            >
                              {item.disposition_reason}
                            </Chip>
                          ) : (
                            <span className="text-muted-foreground">{'\u2014'}</span>
                          )}
                          {item.is_reciprocal && (
                            <Chip shape="mark" tone="sky">
                              Recip
                            </Chip>
                          )}
                        </div>
                      </div>
                      <div className={LOOK.td}>
                        <Chip shape="pill" tone={confidenceTone(item.final_confidence)}>
                          {item.final_confidence.toFixed(2)}
                        </Chip>
                      </div>
                      <div className={WHOLE}>{item.resolution_method || '\u2014'}</div>
                      <div className={LOOK.td}>
                        {item.phase3_triggered ? (
                          <span className="font-medium text-amber-600 dark:text-amber-400">
                            Yes
                          </span>
                        ) : (
                          <span className="text-muted-foreground">No</span>
                        )}
                      </div>
                      <div className={WHOLE}>{item.ai_reasoning_summary || '\u2014'}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Parse a PB-style sort string (e.g. "-final_confidence") into local SortState. */
function parseSortFilter(sort?: string): SortState {
  if (!sort) return null
  const desc = sort.startsWith('-')
  const field = sort.startsWith('-') || sort.startsWith('+') ? sort.slice(1) : sort
  // Best-effort narrow to a known PipelineSummaryItem key
  return { field: field as keyof PipelineSummaryItem, desc }
}

/** Compare two values of possibly heterogeneous types for sort. */
function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a == null) return 1
  if (b == null) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    if (a === b) return 0
    return a ? -1 : 1
  }
  return String(a).localeCompare(String(b))
}
